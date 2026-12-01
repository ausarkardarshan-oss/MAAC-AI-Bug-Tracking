/**
 * Browser-test a ZIP project's sandbox-built frontend (dist/ build/ out/).
 *
 * The built files are served as STATIC files from an ephemeral server bound to 127.0.0.1 on a random
 * port — nothing from the project runs in Node. The project's JavaScript only runs inside headless
 * Chromium, exactly like testing any website, and all of its outbound requests still go through the
 * SSRF guard (only this one static origin is exempt).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain', '.map': 'application/json' };

const startStaticServer = (root) => new Promise((resolve) => {
  const rootAbs = path.resolve(root);
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
    let file = path.resolve(rootAbs, `.${p}`);
    if (!file.startsWith(rootAbs + path.sep) && file !== rootAbs) { res.writeHead(403); return res.end(); }
    if (path.basename(file).startsWith('.')) { res.writeHead(404); return res.end(); }
    try {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink()) { res.writeHead(403); return res.end(); }
      if (st.isDirectory()) file = path.join(file, 'index.html');
    } catch {
      if (!path.extname(p)) file = path.join(rootAbs, 'index.html'); // SPA fallback
    }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const testBuiltFrontend = async ({ job, ctx, outDir }) => {
  const server = await startStaticServer(outDir);
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  await ctx.log('info', `Serving built frontend (${path.basename(outDir)}/) on ${url} for browser testing`);
  try {
    const { runWebsiteJob } = require('./websiteEngine');
    const synthetic = {
      _id: job._id, organization: job.organization, project: job.project, createdBy: job.createdBy, linkedTestRun: job.linkedTestRun,
      targetUrl: url, browser: 'chromium', targetEnvironment: 'sandbox', testCredentials: {},
      config: { maxPages: 8, maxDepth: 2, viewports: ['desktop', 'mobile'], scope: ['page', 'elements', 'forms', 'responsive', 'accessibility', 'ai_scenarios'], aiPageLimit: 2, mode: 'crawl' },
    };
    return await runWebsiteJob(synthetic, ctx, { allowHostPorts: [`127.0.0.1:${port}`] });
  } finally {
    server.close();
  }
};

module.exports = { testBuiltFrontend, startStaticServer };
