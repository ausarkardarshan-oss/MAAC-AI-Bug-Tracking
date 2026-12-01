const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const http = require('http');
const app = require('./app');
const { initSocket } = require('./sockets/socketService');
const logger = require('./utils/logger');
const { runSlaMonitor } = require('./jobs/slaMonitor');

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);

// Initialize Socket.IO
initSocket(server);

server.listen(PORT, '0.0.0.0', () => {
  logger.info(`
╔═══════════════════════════════════════════════╗
║   MAAC AI Bug Tracking SaaS — Server          ║
║   Mode:    ${process.env.NODE_ENV || 'development'}                         ║
║   Port:    ${PORT}                                 ║
║   API:     http://localhost:${PORT}/api/v1        ║
║   Health:  http://localhost:${PORT}/health        ║
╚═══════════════════════════════════════════════╝
  `);

  startLabWorker();

  // Start background SLA monitoring cron (every 30 minutes)
  const SLA_INTERVAL_MS = parseInt(process.env.SLA_CHECK_INTERVAL_MS) || 30 * 60 * 1000;
  setInterval(runSlaMonitor, SLA_INTERVAL_MS);
  // Run once after a short delay to let DB connections stabilise
  setTimeout(runSlaMonitor, 15000);
  logger.info(`SLA monitor scheduled every ${SLA_INTERVAL_MS / 60000} minutes`);
});

/**
 * Testing Lab worker: browser tests and sandboxes never run in the API process.
 * LAB_WORKER_MODE=fork (default) forks workers/labWorker.js and relays its events to Socket.IO;
 * "external" expects `npm run worker` to be run separately; "off" disables execution.
 */
let labWorker = null;
let labWorkerRestarts = 0;
function startLabWorker() {
  const mode = (process.env.LAB_WORKER_MODE || 'fork').toLowerCase();
  if (mode !== 'fork') {
    logger.info(`Testing Lab worker mode: ${mode}${mode === 'external' ? ' (run `npm run worker`)' : ''}`);
    return;
  }
  const { fork } = require('child_process');
  const { emitToOrg, emitToUser } = require('./sockets/socketService');
  labWorker = fork(path.join(__dirname, 'workers', 'labWorker.js'), [], { stdio: 'inherit' });
  app.locals.kickLabWorker = () => { try { labWorker && labWorker.connected && labWorker.send({ type: 'kick' }); } catch { /* ignore */ } };
  labWorker.on('message', (m) => {
    if (!m || m.type !== 'emit') return;
    const { event, data } = m;
    if (event === 'user:notification') return emitToUser(data.userId, 'notification:new', data);
    if (data && data.orgId) emitToOrg(data.orgId, event, data);
  });
  labWorker.on('exit', (code) => {
    labWorker = null;
    if (shuttingDown) return;
    const delay = Math.min(30000, 1000 * 2 ** labWorkerRestarts++);
    logger.warn(`Testing Lab worker exited (code ${code}); restarting in ${delay}ms`);
    setTimeout(startLabWorker, delay);
  });
  labWorker.on('spawn', () => setTimeout(() => { labWorkerRestarts = 0; }, 60000));
}
let shuttingDown = false;

server.on('unhandledRejection', (err) => {
  logger.error(`Unhandled rejection: ${err.message}`, { stack: err.stack });
  server.close(() => process.exit(1));
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down gracefully...');
  shuttingDown = true;
  if (labWorker) labWorker.kill('SIGTERM');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

module.exports = server;

