import { createLogger } from '../lib/logger.js';

const log = createLogger('db');

/**
 * Forward-only migrations. Each entry runs once; `user_version` tracks
 * where we are, so upgrading an existing install is just restarting it.
 */
const MIGRATIONS = [
  {
    name: '001-core',
    up: (db) => db.exec(`
      CREATE TABLE users (
        id            TEXT PRIMARY KEY,
        email         TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'user',      -- user | admin
        status        TEXT NOT NULL DEFAULT 'active',    -- active | suspended
        avatar_emoji  TEXT NOT NULL DEFAULT '🧑‍💻',
        phone         TEXT,
        created_at    INTEGER NOT NULL,
        last_login_at INTEGER
      );

      CREATE TABLE subscriptions (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        plan_id     TEXT NOT NULL,
        cycle       TEXT NOT NULL,                       -- monthly | biannual | yearly
        status      TEXT NOT NULL,                       -- pending | active | expired | cancelled
        started_at  INTEGER,
        expires_at  INTEGER,
        auto_renew  INTEGER NOT NULL DEFAULT 1,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX idx_subs_user ON subscriptions(user_id, status);

      CREATE TABLE invoices (
        id            TEXT PRIMARY KEY,
        user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
        plan_id       TEXT NOT NULL,
        cycle         TEXT NOT NULL,
        amount        INTEGER NOT NULL,                  -- pesewas
        currency      TEXT NOT NULL DEFAULT 'GHS',
        status        TEXT NOT NULL,                     -- pending | paid | failed | refunded
        provider      TEXT NOT NULL,                     -- paystack | mock | manual
        provider_ref  TEXT,
        checkout_url  TEXT,
        paid_at       INTEGER,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX idx_invoices_user ON invoices(user_id, created_at DESC);
      CREATE UNIQUE INDEX idx_invoices_ref ON invoices(provider_ref) WHERE provider_ref IS NOT NULL;

      CREATE TABLE bots (
        id             TEXT PRIMARY KEY,
        user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name           TEXT NOT NULL,
        emoji          TEXT NOT NULL DEFAULT '🤖',
        platform       TEXT NOT NULL DEFAULT 'discord',  -- discord | whatsapp | telegram | slack | other
        stack          TEXT NOT NULL DEFAULT 'node',     -- node | python
        repo_url       TEXT,
        branch         TEXT NOT NULL DEFAULT 'main',
        install_cmd    TEXT,
        start_cmd      TEXT,
        status         TEXT NOT NULL DEFAULT 'created',  -- created|deploying|running|stopped|crashed|failed
        desired_state  TEXT NOT NULL DEFAULT 'stopped',  -- running | stopped
        auto_restart   INTEGER NOT NULL DEFAULT 1,
        restart_count  INTEGER NOT NULL DEFAULT 0,
        last_exit_code INTEGER,
        last_error     TEXT,
        last_started_at INTEGER,
        total_uptime_ms INTEGER NOT NULL DEFAULT 0,
        created_at     INTEGER NOT NULL,
        updated_at     INTEGER NOT NULL
      );
      CREATE INDEX idx_bots_user ON bots(user_id);

      CREATE TABLE bot_env (
        id        TEXT PRIMARY KEY,
        bot_id    TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        key       TEXT NOT NULL,
        value_enc TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX idx_env_unique ON bot_env(bot_id, key);

      CREATE TABLE bot_events (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id     TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        type       TEXT NOT NULL,                        -- deploy|start|stop|crash|restart|info
        icon       TEXT NOT NULL DEFAULT 'ℹ️',
        message    TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_events_bot ON bot_events(bot_id, id DESC);

      CREATE TABLE metrics (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id  TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        cpu     REAL NOT NULL DEFAULT 0,
        mem_mb  REAL NOT NULL DEFAULT 0,
        ts      INTEGER NOT NULL
      );
      CREATE INDEX idx_metrics_bot ON metrics(bot_id, ts DESC);

      CREATE TABLE notifications (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        icon       TEXT NOT NULL DEFAULT '🔔',
        title      TEXT NOT NULL,
        body       TEXT,
        read       INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_notif_user ON notifications(user_id, created_at DESC);

      CREATE TABLE audit_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id    TEXT,
        action     TEXT NOT NULL,
        target     TEXT,
        meta       TEXT,
        ip         TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX idx_audit_time ON audit_log(created_at DESC);
    `),
  },
  {
    // Emoji were replaced by a proper icon set, so these columns now hold
    // Lucide icon names. Renaming them keeps the schema honest.
    name: '002-icons',
    up: (db) => db.exec(`
      ALTER TABLE users RENAME COLUMN avatar_emoji TO avatar_icon;
      ALTER TABLE bots  RENAME COLUMN emoji        TO icon;
      UPDATE users SET avatar_icon = 'user';
      UPDATE bots  SET icon        = 'bot';
      UPDATE notifications SET icon = 'bell';
      UPDATE bot_events    SET icon = 'info';
    `),
  },
  {
    // Bots and accounts now wear artwork rather than a line-icon name, so the
    // columns hold avatar ids from src/avatars.js. The old Lucide names carry
    // no meaning in the new catalogue — everyone starts on the default mark,
    // and can pick again from the dashboard.
    name: '003-avatars',
    up: (db) => db.exec(`
      UPDATE bots  SET icon        = 'default';
      UPDATE users SET avatar_icon = 'profile';
    `),
  },
  {
    /**
     * Uploading an archive becomes the way code gets here; Git becomes an
     * optional subscription to a repository that redeploys when someone
     * pushes. `source` records which one a bot is using, and `webhook_secret`
     * is what signs the push callback.
     *
     * Platforms narrow to the three we actually support, so the two retired
     * ids fall back to Discord rather than leaving rows the enum rejects.
     */
    name: '004-upload-source',
    up: (db) => db.exec(`
      ALTER TABLE bots ADD COLUMN source        TEXT NOT NULL DEFAULT 'upload'; -- upload | git
      ALTER TABLE bots ADD COLUMN archive_name  TEXT;
      ALTER TABLE bots ADD COLUMN archive_size  INTEGER;
      ALTER TABLE bots ADD COLUMN deployed_at   INTEGER;
      ALTER TABLE bots ADD COLUMN webhook_secret TEXT;
      ALTER TABLE bots ADD COLUMN auto_deploy   INTEGER NOT NULL DEFAULT 1;

      UPDATE bots SET source = 'git' WHERE repo_url IS NOT NULL AND repo_url <> '';
      UPDATE bots SET platform = 'discord' WHERE platform NOT IN ('discord', 'whatsapp', 'telegram');
    `),
  },
  {
    /**
     * Billing moves from one plan per account to one subscription per bot, so
     * three bots means three subscriptions and each can sit on the plan that
     * bot actually needs.
     *
     * Existing account-level subscriptions are inherited by that account's
     * oldest bot — the one most likely to be the real workload. Any further
     * bots become unpaid and wait for their own plan; nothing is deleted, and
     * their files and environment survive untouched.
     */
    name: '005-per-bot-billing',
    up: (db) => {
      db.exec(`
        ALTER TABLE subscriptions ADD COLUMN bot_id TEXT REFERENCES bots(id) ON DELETE CASCADE;
        ALTER TABLE invoices      ADD COLUMN bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL;
        CREATE INDEX idx_subs_bot     ON subscriptions(bot_id, status);
        CREATE INDEX idx_invoices_bot ON invoices(bot_id);
      `);

      const claim = db.prepare(
        `UPDATE subscriptions SET bot_id = ? WHERE id = ?`,
      );
      const claimInvoices = db.prepare(
        `UPDATE invoices SET bot_id = ? WHERE subscription_id = ?`,
      );
      const oldestBot = db.prepare(
        `SELECT id FROM bots WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`,
      );

      for (const sub of db.prepare(`SELECT id, user_id FROM subscriptions ORDER BY created_at ASC`).all()) {
        const bot = oldestBot.get(sub.user_id);
        if (!bot) continue;
        claim.run(bot.id, sub.id);
        claimInvoices.run(bot.id, sub.id);
      }

      // A subscription with no bot to attach to can never apply to anything.
      db.exec(`UPDATE subscriptions SET status = 'cancelled' WHERE bot_id IS NULL AND status = 'active';`);
    },
  },
  {
    /**
     * Startup, packages and network.
     *
     * `stack` held a runtime id already; it gains a version, an entry file and
     * an editable start command written in terms of ${STARTUP_FILE}, so the
     * customer can shape how their bot is launched without us guessing.
     *
     * `port` is the one address each bot is given, handed to the process as
     * SERVER_PORT. It is allocated on demand and kept for the life of the bot
     * so a restart never moves somebody's address.
     */
    name: '006-startup-network',
    up: (db) => {
      db.exec(`
        ALTER TABLE bots ADD COLUMN runtime_version TEXT;
        ALTER TABLE bots ADD COLUMN entry_file      TEXT;
        ALTER TABLE bots ADD COLUMN start_template  TEXT;
        ALTER TABLE bots ADD COLUMN port            INTEGER;
        CREATE UNIQUE INDEX idx_bots_port ON bots(port) WHERE port IS NOT NULL;
      `);

      // Existing bots keep behaving exactly as they did: whatever start
      // command was detected becomes their template, verbatim.
      db.exec(`
        UPDATE bots SET entry_file = CASE stack WHEN 'python' THEN 'main.py' ELSE 'index.js' END
         WHERE entry_file IS NULL;
        UPDATE bots SET start_template = start_cmd WHERE start_cmd IS NOT NULL AND start_cmd <> '';
      `);
    },
  },
];

export function migrate(db) {
  const current = db.pragma('user_version', { simple: true });
  const pending = MIGRATIONS.slice(current);
  if (!pending.length) return;

  for (const [i, m] of pending.entries()) {
    db.transaction(() => {
      m.up(db);
      db.pragma(`user_version = ${current + i + 1}`);
    })();
    log.info(`migrated ${m.name}`);
  }
}
