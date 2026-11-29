import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const bool = (v, d = false) => (v == null ? d : /^(1|true|yes|on)$/i.test(String(v)));
const int = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

export const config = {
  root,
  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  privateMode: bool(process.env.PRIVATE_MODE, true),
  port: int(process.env.PORT, 3000),
  publicUrl: process.env.PUBLIC_URL || `http://localhost:${int(process.env.PORT, 3000)}`,

  jwtSecret: process.env.JWT_SECRET || 'dev-only-change-me-0000000000000000000000000000000000',
  jwtTtl: '7d',
  encryptionKey: process.env.ENCRYPTION_KEY || 'dev-only-change-me-1111111111111111111111111111111111',

  admin: {
    email: process.env.ADMIN_EMAIL || 'admin@timtech.gh',
    password: process.env.ADMIN_PASSWORD || 'ChangeMe123!',
    name: process.env.ADMIN_NAME || 'TimTech Admin',
  },

  db: { file: path.join(root, 'data', 'timtech.db') },

  runtime: {
    driver: (process.env.RUNTIME || 'local').toLowerCase(),
    botDir: path.resolve(root, process.env.BOT_DATA_DIR || './data/bots'),
    // crash-loop protection
    maxRestartsPerWindow: int(process.env.MAX_RESTARTS, 8),
    restartWindowMs: 5 * 60 * 1000,
    backoffBaseMs: 1500,
    backoffMaxMs: 60_000,
    // Sampled often enough to look live in the dashboard...
    metricsIntervalMs: int(process.env.METRICS_INTERVAL_MS, 2000),
    // ...but only every Nth sample is written to the database, so a day of
    // history stays small. The graph is live; the archive is every 10s.
    metricsPersistEvery: int(process.env.METRICS_PERSIST_EVERY, 5),
    logBufferLines: 500,
    installTimeoutMs: 6 * 60 * 1000,

    // Each bot is given one port from this range, for the life of the bot.
    portRangeStart: int(process.env.PORT_RANGE_START, 26000),
    portRangeEnd: int(process.env.PORT_RANGE_END, 26999),
    // The hostname customers are told to connect to. On a single VPS this is
    // the machine's public name; locally it is just localhost.
    publicHost: process.env.PUBLIC_HOST || new URL(process.env.PUBLIC_URL || 'http://localhost:3000').hostname,
  },

  paystack: {
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
    publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    get enabled() { return Boolean(process.env.PAYSTACK_SECRET_KEY); },
    api: 'https://api.paystack.co',
  },

  support: {
    whatsapp: process.env.SUPPORT_WHATSAPP || '+233000000000',
    email: process.env.SUPPORT_EMAIL || 'support@timtech.io',
    telegram: process.env.SUPPORT_TELEGRAM || '',
  },

  // Settlement currency is GHS; this is only what the site shows first.
  defaultCurrency: process.env.DEFAULT_CURRENCY || 'GHS',

  seedDemoData: bool(process.env.SEED_DEMO, false),
};

export default config;
