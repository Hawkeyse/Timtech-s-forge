import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import config from '../config.js';
import { db, one, all, run } from '../db/index.js';
import { decrypt } from '../lib/crypto.js';
import { createLogger } from '../lib/logger.js';
import { id as newId } from '../lib/ids.js';
import { getPlan } from '../plans.js';
import { getRuntime, expandCommand } from '../runtimes.js';
import { allocatePort } from '../services/runtime.service.js';
import logStore from './logStore.js';
import { pidStats, forgetPid } from './pidStats.js';
import localRuntime from './localRuntime.js';
import dockerRuntime from './dockerRuntime.js';

const log = createLogger('supervisor');

const DRIVERS = { local: localRuntime, docker: dockerRuntime };



const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The supervisor is the platform's promise to the customer: "your bot stays up".
 * It owns every running process — starting, watching, restarting with backoff,
 * refusing to restart a bot stuck in a crash loop, and sampling resource use.
 *
 * State lives in three maps:
 *   procs    — botId -> live process entry
 *   pending  — botId -> restart timer waiting to fire
 *   restarts — botId -> timestamps of recent crashes (the circuit breaker)
 */
class Supervisor extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.procs = new Map();
    this.pending = new Map();
    this.restarts = new Map();
    this.driver = DRIVERS[config.runtime.driver] || localRuntime;
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  async boot() {
    if (!(await this.driver.available())) {
      log.warn(`runtime "${this.driver.id}" unavailable — falling back to local processes`);
      this.driver = localRuntime;
    }
    log.info(`runtime driver: ${this.driver.label}`);

    // Anything the database believes should be running, but isn't (we restarted).
    const resumable = all(`SELECT id FROM bots WHERE desired_state = 'running'`);
    for (const bot of resumable) {
      this.start(bot.id, { reason: 'platform restart' }).catch((e) =>
        log.error(`resume ${bot.id} failed: ${e.message}`),
      );
    }
    if (resumable.length) log.info(`resuming ${resumable.length} bot(s)`);

    this.metricsTimer = setInterval(() => this.sampleAll(), config.runtime.metricsIntervalMs);
    this.metricsTimer.unref?.();
  }

  async shutdown() {
    clearInterval(this.metricsTimer);
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    // desired_state is deliberately left alone, so a restart brings everything back.
    await Promise.all([...this.procs.keys()].map((botId) => this.terminate(botId, 'platform shutting down')));
  }

  // ── commands ─────────────────────────────────────────────────────────────

  async start(botId, { reason = 'manual' } = {}) {
    if (this.procs.has(botId)) return { already: true, ...this.info(botId) };

    this.cancelPending(botId);

    const ctx = this.context(botId);
    if (!ctx) throw new Error('Bot not found');
    const { bot, cwd, env, command } = ctx;

    // A bot nobody is paying for must not consume a process slot.
    const paid = one(
      `SELECT 1 AS x FROM subscriptions
        WHERE bot_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)`,
      botId, Date.now(),
    );
    if (!paid) throw new Error(`${bot.name} has no active plan. Choose one to bring it online.`);

    if (!fs.existsSync(cwd) || !fs.readdirSync(cwd).length) {
      throw new Error('No code here yet — upload your bot files first.');
    }

    run(`UPDATE bots SET desired_state = 'running', updated_at = ? WHERE id = ?`, Date.now(), botId);
    logStore.system(botId, `Starting (${reason}) — ${command}`);

    let child;
    try {
      child = this.driver.spawn({ bot, cwd, env, command });
    } catch (err) {
      this.setStatus(botId, 'failed', { last_error: err.message });
      this.event(botId, 'crash', 'alert', `Failed to start: ${err.message}`);
      throw err;
    }

    this.procs.set(botId, { child, startedAt: Date.now(), stopping: false });

    child.stdout?.on('data', (d) => logStore.append(botId, 'stdout', d.toString()));
    child.stderr?.on('data', (d) => logStore.append(botId, 'stderr', d.toString()));
    child.on('error', (err) => logStore.system(botId, `Error: ${err.message}`));
    child.once('exit', (code, signal) => this.onExit(botId, code, signal));

    this.setStatus(botId, 'running', { last_started_at: Date.now(), last_error: null });
    this.event(botId, 'start', 'play', `Started (${reason})`);
    return { pid: child.pid };
  }

  async stop(botId, { reason = 'manual' } = {}) {
    run(`UPDATE bots SET desired_state = 'stopped', updated_at = ? WHERE id = ?`, Date.now(), botId);
    this.cancelPending(botId);
    this.restarts.delete(botId);

    if (!this.procs.has(botId)) {
      this.setStatus(botId, 'stopped');
      return { already: true };
    }
    await this.terminate(botId, reason);
    return { stopped: true };
  }

  async restart(botId) {
    await this.stop(botId, { reason: 'restart' });
    await wait(800);
    return this.start(botId, { reason: 'restart' });
  }

  /**
   * Stop now, without waiting for the process to tidy up. `stop` asks politely
   * and gives the bot ten seconds; this is for the bot that has stopped
   * listening — one SIGTERM for the sake of form, then SIGKILL.
   */
  async kill(botId, { reason = 'killed from the dashboard' } = {}) {
    run(`UPDATE bots SET desired_state = 'stopped', updated_at = ? WHERE id = ?`, Date.now(), botId);
    this.cancelPending(botId);
    this.restarts.delete(botId);

    const entry = this.procs.get(botId);
    if (!entry) {
      this.setStatus(botId, 'stopped');
      return { already: true };
    }

    entry.stopping = true;
    logStore.system(botId, `Killing (${reason})`);

    const bot = one(`SELECT id, stack FROM bots WHERE id = ?`, botId) || { id: botId, stack: 'node' };
    try {
      await this.driver.kill(entry.child, 'SIGTERM', bot);
    } catch { /* it is going down either way */ }

    await wait(1500);
    if (this.procs.has(botId)) {
      try { await this.driver.kill(entry.child, 'SIGKILL', bot); } catch { /* already gone */ }
      entry.child?.kill?.('SIGKILL');
      this.procs.delete(botId);
      this.setStatus(botId, 'stopped');
    }
    this.event(botId, 'stop', 'stop', `Killed (${reason})`);
    return { killed: true };
  }

  isRunning(botId) {
    return this.procs.has(botId);
  }

  info(botId) {
    const entry = this.procs.get(botId);
    if (!entry) {
      return { running: false, pid: null, uptimeMs: 0, restartPending: this.pending.has(botId) };
    }
    return { running: true, pid: entry.child?.pid ?? null, uptimeMs: Date.now() - entry.startedAt, restartPending: false };
  }

  /**
   * The bot's status as the dashboard names it. A live process always wins
   * over the stored value, which is the same rule `present()` uses — anything
   * pushing a status to a client must send this, never a bare `info()`, or
   * the client ends up with `status: undefined`.
   */
  statusOf(botId) {
    if (this.procs.has(botId)) return 'running';
    return one(`SELECT status FROM bots WHERE id = ?`, botId)?.status || 'stopped';
  }

  /** The full status payload, in the shape every `status` message uses. */
  statusPayload(botId) {
    return { botId, status: this.statusOf(botId), ...this.info(botId) };
  }

  // ── context ──────────────────────────────────────────────────────────────

  /** Everything needed to run a bot: row, plan limits, decrypted env, command. */
  context(botId) {
    const bot = one(`SELECT * FROM bots WHERE id = ?`, botId);
    if (!bot) return null;

    // Resources come from this bot's own subscription, not the account's.
    const sub = one(
      `SELECT plan_id FROM subscriptions
        WHERE bot_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY expires_at DESC LIMIT 1`,
      bot.id,
      Date.now(),
    );
    const plan = getPlan(sub?.plan_id);
    bot.limits = plan?.limits || { ramMb: 512, cpu: 1 };

    const cwd = path.join(config.runtime.botDir, bot.id, 'app');
    const runtime = getRuntime(bot.stack);

    // One port per bot, allocated on first use and kept afterwards, so a
    // customer's address does not move when their bot restarts.
    const port = allocatePort(bot.id);

    // The customer's own variables win: if they set PORT themselves, that is
    // the value they meant, and we should not quietly overwrite it.
    const env = {
      ...baseEnv(),
      SERVER_PORT: String(port),
      PORT: String(port),
      STARTUP_FILE: bot.entry_file || runtime.entryDefaults[0],
      RUNTIME_VERSION: bot.runtime_version || '',
      ...this.envOf(botId),
    };

    // The start command is a template the customer can edit, written in terms
    // of ${STARTUP_FILE} and ${RUNTIME_VERSION} — the same names the field's
    // help text promises.
    const template = bot.start_template?.trim() || bot.start_cmd?.trim() || runtime.start;
    const command = expandCommand(template, {
      entryFile: env.STARTUP_FILE,
      version: env.RUNTIME_VERSION,
    });

    return { bot, plan, runtime, port, cwd, env, command };
  }

  envOf(botId) {
    const rows = all(`SELECT key, value_enc FROM bot_env WHERE bot_id = ?`, botId);
    return Object.fromEntries(rows.map((r) => [r.key, decrypt(r.value_enc)]));
  }

  // ── internals ────────────────────────────────────────────────────────────

  async terminate(botId, reason) {
    const entry = this.procs.get(botId);
    if (!entry) return;
    entry.stopping = true;
    logStore.system(botId, `Stopping (${reason})`);

    const bot = one(`SELECT id, stack FROM bots WHERE id = ?`, botId) || { id: botId, stack: 'node' };
    try {
      await this.driver.kill(entry.child, 'SIGTERM', bot);
    } catch (err) {
      log.warn(`kill ${botId}: ${err.message}`);
    }

    // Give it a moment to exit cleanly, then insist.
    for (let i = 0; i < 20 && this.procs.has(botId); i++) await wait(500);
    if (this.procs.has(botId)) {
      entry.child?.kill?.('SIGKILL');
      this.procs.delete(botId);
      this.setStatus(botId, 'stopped');
    }
  }

  onExit(botId, code, signal) {
    const entry = this.procs.get(botId);
    this.procs.delete(botId);
    if (entry?.child?.pid) forgetPid(entry.child.pid);

    if (entry?.startedAt) {
      run(`UPDATE bots SET total_uptime_ms = total_uptime_ms + ? WHERE id = ?`, Date.now() - entry.startedAt, botId);
    }

    const bot = one(`SELECT * FROM bots WHERE id = ?`, botId);
    if (!bot) return;

    const exit = code ?? signal;
    const clean = code === 0 || entry?.stopping;
    logStore.system(botId, clean ? `Exited (code ${exit})` : `Crashed (code ${exit})`);
    run(`UPDATE bots SET last_exit_code = ? WHERE id = ?`, Number.isInteger(code) ? code : -1, botId);

    if (entry?.stopping || bot.desired_state !== 'running') {
      this.setStatus(botId, 'stopped');
      this.event(botId, 'stop', 'stop', `Stopped (exit ${exit})`);
      return;
    }

    if (!bot.auto_restart) {
      this.setStatus(botId, 'crashed', { last_error: `Exited with code ${exit}` });
      this.event(botId, 'crash', 'alert', `Crashed (exit ${exit}) — auto-restart is off`);
      return;
    }

    this.scheduleRestart(botId, exit);
  }

  /** Exponential backoff, with a crash-loop circuit breaker. */
  scheduleRestart(botId, exit) {
    const history = (this.restarts.get(botId) || []).filter((t) => Date.now() - t < config.runtime.restartWindowMs);
    history.push(Date.now());
    this.restarts.set(botId, history);

    if (history.length > config.runtime.maxRestartsPerWindow) {
      run(`UPDATE bots SET desired_state = 'stopped' WHERE id = ?`, botId);
      this.restarts.delete(botId);
      this.setStatus(botId, 'crashed', { last_error: 'Crash loop detected — auto-restart paused' });
      this.event(botId, 'crash', 'ban', `Crash loop: ${history.length} crashes in 5 minutes. Auto-restart paused.`);
      logStore.system(botId, 'Crash loop detected. Fix the error, then start the bot again.');
      this.notify(botId, 'alert', 'stopped after repeated crashes', 'Auto-restart was paused to protect your resources. Check the console for the error.');
      return;
    }

    const delay = Math.min(config.runtime.backoffBaseMs * 2 ** (history.length - 1), config.runtime.backoffMaxMs);
    run(`UPDATE bots SET restart_count = restart_count + 1 WHERE id = ?`, botId);
    this.setStatus(botId, 'crashed', { last_error: `Exited with code ${exit}` });
    this.event(botId, 'restart', 'restart', `Restarting in ${Math.round(delay / 1000)}s (attempt ${history.length})`);
    logStore.system(botId, `Auto-restart in ${Math.round(delay / 1000)}s (attempt ${history.length})`);

    const timer = setTimeout(() => {
      this.pending.delete(botId);
      const fresh = one(`SELECT desired_state FROM bots WHERE id = ?`, botId);
      if (fresh?.desired_state !== 'running') return;
      this.start(botId, { reason: 'auto-restart' }).catch((e) => log.error(`restart ${botId}: ${e.message}`));
    }, delay);
    timer.unref?.();
    this.pending.set(botId, timer);
  }

  cancelPending(botId) {
    const timer = this.pending.get(botId);
    if (timer) clearTimeout(timer);
    this.pending.delete(botId);
  }

  setStatus(botId, status, extra = {}) {
    const sets = ['status = ?', 'updated_at = ?'];
    const args = [status, Date.now()];
    for (const [column, value] of Object.entries(extra)) {
      sets.push(`${column} = ?`);
      args.push(value);
    }
    run(`UPDATE bots SET ${sets.join(', ')} WHERE id = ?`, ...args, botId);
    this.emit('status', { botId, status, ...this.info(botId) });
  }

  event(botId, type, icon, message) {
    const created_at = Date.now();
    run(
      `INSERT INTO bot_events (bot_id, type, icon, message, created_at) VALUES (?,?,?,?,?)`,
      botId, type, icon, message, created_at,
    );
    this.emit('event', { botId, type, icon, message, created_at });
  }

  notify(botId, icon, title, body) {
    const bot = one(`SELECT user_id, name FROM bots WHERE id = ?`, botId);
    if (!bot) return;
    run(
      `INSERT INTO notifications (id, user_id, icon, title, body, created_at) VALUES (?,?,?,?,?,?)`,
      newId('ntf'), bot.user_id, icon, `${bot.name} ${title}`, body, Date.now(),
    );
  }

  /**
   * Sample every running bot.
   *
   * Every sample is pushed to whoever is watching, so the graphs move in
   * something close to real time. Only every Nth is written to the database:
   * a live chart wants a reading every couple of seconds, while a day of
   * history at that rate would be tens of thousands of rows per bot for no
   * benefit anybody can see.
   */
  async sampleAll() {
    const insert = db.prepare(`INSERT INTO metrics (bot_id, cpu, mem_mb, ts) VALUES (?,?,?,?)`);
    this.sampleTick = (this.sampleTick || 0) + 1;
    const persist = this.sampleTick % config.runtime.metricsPersistEvery === 0;

    for (const [botId, entry] of this.procs) {
      const stats = await pidStats(entry.child?.pid);
      if (!stats) continue;
      const ts = Date.now();
      if (persist) insert.run(botId, stats.cpu, stats.memMb, ts);
      this.emit('metric', { botId, ...stats, ts });
    }

    // Keep the table small — 24h of history is plenty for the graphs.
    if (persist) run(`DELETE FROM metrics WHERE ts < ?`, Date.now() - 86_400_000);
  }
}

/** A deliberately small env: bots get what they need, not the host's secrets. */
function baseEnv() {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME || process.env.USERPROFILE,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    LANG: process.env.LANG || 'en_US.UTF-8',
    NODE_ENV: 'production',
    TZ: process.env.TZ || 'Africa/Accra',
    TIMTECH: '1',
  };
}

export const supervisor = new Supervisor();
export default supervisor;
