/**
 * What this host can actually run, and which port each bot gets.
 *
 * Detection happens once at boot and is cached: probing nine toolchains on
 * every settings page load would be silly, and a runtime does not appear on
 * a running server. `refreshRuntimes()` exists for when one is installed.
 */
import net from 'node:net';
import { spawn } from 'node:child_process';
import config from '../config.js';
import { one, all, run } from '../db/index.js';
import { badRequest } from '../lib/errors.js';
import { createLogger } from '../lib/logger.js';
import { RUNTIMES, getRuntime } from '../runtimes.js';

const log = createLogger('runtime');

/* ── detection ─────────────────────────────────────────────────────────── */

let cache = null;

/** Run a probe with a short leash — a missing binary should fail fast. */
function probe(argv) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };

    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return done(null);
    }

    let output = '';
    child.stdout?.on('data', (d) => { output += d; });
    // `java -version` prints its version to stderr, which is not an error.
    child.stderr?.on('data', (d) => { output += d; });

    const timer = setTimeout(() => { child.kill('SIGKILL'); done(null); }, 4000);
    child.on('error', () => { clearTimeout(timer); done(null); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) return done(null);
      const version = (output.match(/\d+(\.\d+)*/) || [])[0] || '';
      done({ version, raw: output.trim().split('\n')[0] });
    });
  });
}

/** Probe every runtime once, and remember the answer. */
export async function detectRuntimes({ force = false } = {}) {
  if (cache && !force) return cache;

  const results = await Promise.all(RUNTIMES.map(async (runtime) => {
    let found = await probe(runtime.probe);
    if (!found && runtime.altProbe) found = await probe(runtime.altProbe);
    return [runtime.id, found];
  }));

  cache = Object.fromEntries(results.map(([id, found]) => [id, {
    available: Boolean(found),
    version: found?.version || null,
    detail: found?.raw || null,
  }]));

  const usable = Object.entries(cache).filter(([, r]) => r.available).map(([id]) => id);
  log.info(`runtimes available: ${usable.join(', ') || 'none'}`);
  return cache;
}

export const refreshRuntimes = () => detectRuntimes({ force: true });

/** The catalogue as the dashboard renders it: every runtime, flagged. */
export async function runtimeCatalogue() {
  const detected = await detectRuntimes();
  return RUNTIMES.map((r) => ({
    id: r.id,
    label: r.label,
    icon: r.icon,
    versions: r.versions,
    manifest: r.manifest,
    manifestKind: r.manifestKind || null,
    defaultStart: r.start,
    defaultInstall: r.install,
    entryDefaults: r.entryDefaults,
    available: detected[r.id]?.available ?? false,
    hostVersion: detected[r.id]?.version ?? null,
  }));
}

/** Throws unless the host can run this runtime. */
export async function assertRuntimeAvailable(id) {
  const detected = await detectRuntimes();
  const runtime = getRuntime(id);
  if (!detected[id]?.available) {
    throw badRequest(`${runtime.label} is not installed on this server yet. Pick one of the runtimes marked available.`);
  }
  return runtime;
}

/* ── ports ─────────────────────────────────────────────────────────────── */

/**
 * Every bot gets one port for the life of the bot, handed to it as
 * SERVER_PORT. Bots that listen (a dashboard, a webhook receiver, a small
 * API) need a stable address; bots that do not simply ignore it.
 *
 * The number is allocated once and stored, so a restart does not move a
 * customer's address out from under them.
 */
export function allocatePort(botId) {
  const existing = one(`SELECT port FROM bots WHERE id = ?`, botId);
  if (existing?.port) return existing.port;

  const { portRangeStart: from, portRangeEnd: to } = config.runtime;
  const taken = new Set(all(`SELECT port FROM bots WHERE port IS NOT NULL`).map((r) => r.port));

  for (let port = from; port <= to; port++) {
    if (taken.has(port)) continue;
    run(`UPDATE bots SET port = ? WHERE id = ?`, port, botId);
    return port;
  }

  throw badRequest('This server has no free ports left. Contact support and we will widen the range.');
}

/** Release the port when a bot is deleted, so the range does not leak. */
export const releasePort = (botId) => run(`UPDATE bots SET port = NULL WHERE id = ?`, botId);

/** Is anything listening on this port right now? Used only for display. */
export function portInUse(port, { host = '127.0.0.1', timeout = 400 } = {}) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (value) => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

/** The address block the Network tab shows. */
export async function networkOf(bot) {
  const port = bot.port || allocatePort(bot.id);
  const host = config.runtime.publicHost;
  return {
    host,
    port,
    address: `${host}:${port}`,
    envVar: 'SERVER_PORT',
    listening: await portInUse(port),
    // The free tier exposes one port; the rest is a paid capability we are
    // honest about rather than pretending to offer.
    extraPorts: [],
    maxExtraPorts: bot.limits?.priority ? 4 : 0,
  };
}
