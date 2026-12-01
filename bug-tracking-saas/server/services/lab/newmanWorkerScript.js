/**
 * Controlled internal Node subprocess runner for Newman (`local_npm` mode).
 * Reads `{ collection, environment, timeoutRequest, outPath }` from stdin so
 * sensitive Postman environment variables never touch CLI arguments or disk.
 */
const fs = require('fs');
const newman = require('newman');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    process.stderr.write(`Invalid input payload: ${e.message}\n`);
    process.exit(2);
    return;
  }

  newman.run(
    {
      collection: payload.collection,
      ...(payload.environment ? { environment: payload.environment } : {}),
      timeoutRequest: payload.timeoutRequest || 15000,
      reporters: ['json'],
      reporter: { json: { export: payload.outPath } },
      insecure: false,
      color: 'off',
    },
    (err, summary) => {
      if (err) {
        process.stderr.write(`${err.message || err}\n`);
        process.exit(1);
        return;
      }
      if (!fs.existsSync(payload.outPath) && summary) {
        fs.writeFileSync(payload.outPath, JSON.stringify({ run: summary.run }));
      }
      process.exit(0);
    }
  );
});
