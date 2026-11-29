import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import config from './config.js';
import { createLogger } from './lib/logger.js';
import { securityHeaders } from './middleware/security.js';
import { notFoundHandler, errorHandler } from './middleware/error.js';
import { rateLimit } from './middleware/rateLimit.js';
import api from './routes/index.js';
import { attachGateway } from './ws/gateway.js';
import supervisor from './runtime/supervisor.js';
import { sweepExpired } from './services/billing.service.js';
import { sweepOrphanedWorkspaces } from './services/deploy.service.js';
import { all } from './db/index.js';

const log = createLogger('server');
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(securityHeaders);
// Archive uploads stream straight to disk in the route, so the body parser
// must not touch them — buffering a 200 MB upload into memory to hand it
// back as a string would defeat the point.
const isUpload = (req) => /^\/api\/bots\/[^/]+\/upload$/.test(req.path);

app.use((req, res, next) => (isUpload(req) ? next() : express.json({
  limit: '1mb',
  // Paystack and Git sign the raw bytes, so keep a copy before we parse.
  verify: (r, _res, buf) => {
    if (r.originalUrl.endsWith('/billing/webhook') || r.originalUrl.includes('/api/hooks/')) {
      r.rawBody = buf.toString('utf8');
    }
  },
})(req, res, next)));

app.use('/api', rateLimit({ windowMs: 60_000, max: 300 }), api);

app.get('/', (_req, res, next) => {
  if (config.privateMode) return res.redirect('/login');
  next();
});
app.get('/index.html', (_req, res, next) => {
  if (config.privateMode) return res.redirect('/login');
  next();
});

app.use(express.static(path.join(config.root, 'public'), {
  maxAge: config.isProd ? '1h' : 0,
  extensions: ['html'],
}));

// Friendly URLs for the two entry points.
app.get('/app', (_req, res) => res.sendFile(path.join(config.root, 'public', 'app.html')));
app.get(['/login', '/register'], (req, res) => {
  if (config.privateMode && req.path === '/register') return res.redirect('/login');
  res.sendFile(path.join(config.root, 'public', 'auth.html'));
});

app.use(notFoundHandler);
app.use((req, res) => res.sendFile(path.join(config.root, 'public', 'index.html')));
app.use(errorHandler);

const server = http.createServer(app);
attachGateway(server);

/** Hourly: expire finished plans and stop the bots they were paying for. */
function startBillingSweep() {
  const tick = async () => {
    try {
      // sweepExpired returns the bots whose own plans lapsed — only those stop.
      for (const botId of sweepExpired()) {
        await supervisor.stop(botId, { reason: 'plan expired' }).catch(() => {});
      }
    } catch (err) {
      log.error(`billing sweep: ${err.message}`);
    }
  };
  tick();
  const timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref?.();
}

async function main() {
  fs.mkdirSync(config.runtime.botDir, { recursive: true });

  // Reclaim anything a previous delete could not finish.
  await sweepOrphanedWorkspaces(new Set(all(`SELECT id FROM bots`).map((b) => b.id)))
    .catch((err) => log.warn(`workspace sweep: ${err.message}`));

  await supervisor.boot();
  if (!config.privateMode) startBillingSweep();

  server.listen(config.port, () => {
    log.info(`TimTech 🚀 ${config.publicUrl}`);
    log.info(`   dashboard  ${config.publicUrl}/app`);
    if (config.privateMode) {
      log.info('   mode       private single-admin');
    } else {
      log.info(`   payments   ${config.paystack.enabled ? 'Paystack (live)' : 'mock gateway — set PAYSTACK_SECRET_KEY for real payments'}`);
    }
  });
}

/** Stop taking traffic, then put every bot down cleanly. */
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info(`${signal} — shutting down`);
  server.close();
  await supervisor.shutdown();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => log.error(`unhandled rejection: ${err?.message || err}`));

main().catch((err) => {
  log.error(`failed to start: ${err.stack || err.message}`);
  process.exit(1);
});
