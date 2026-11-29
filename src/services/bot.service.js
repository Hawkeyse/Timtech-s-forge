import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { one, all, run } from '../db/index.js';
import { id as newId } from '../lib/ids.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { notFound, forbidden, badRequest } from '../lib/errors.js';
import supervisor from '../runtime/supervisor.js';
import logStore from '../runtime/logStore.js';
import { assertCanCreateBot, botEntitlement, accountSummary } from './billing.service.js';
import { releasePort } from './runtime.service.js';
import { DEFAULT_BOT_AVATAR, isBotAvatar } from '../avatars.js';
import { botAppDir, purge, isValidRepo } from './deploy.service.js';

export const PLATFORMS = {
  discord: { label: 'Discord', icon: 'discord', envHint: 'DISCORD_TOKEN' },
  whatsapp: { label: 'WhatsApp', icon: 'whatsapp', envHint: 'SESSION_ID' },
  telegram: { label: 'Telegram', icon: 'telegram', envHint: 'BOT_TOKEN' },
};

export const PLATFORM_IDS = Object.keys(PLATFORMS);

/**
 * Bot row + live runtime state + its own plan, shaped for the dashboard.
 *
 * Each bot carries its own subscription, so the entitlement is looked up per
 * bot. It also decides the avatar: the customer's choice is always kept in the
 * database, but only rendered while the bot's plan covers custom icons — so a
 * lapse or a downgrade shows the default mark without losing the preference.
 */
export function present(bot, ent = botEntitlement(bot.id)) {
  const live = supervisor.info(bot.id);
  const latest = one(`SELECT cpu, mem_mb, ts FROM metrics WHERE bot_id = ? ORDER BY ts DESC LIMIT 1`, bot.id);
  return {
    id: bot.id,
    name: bot.name,
    // A row written before the avatar catalogue existed still renders.
    icon: ent.canPickBotIcon && isBotAvatar(bot.icon) ? bot.icon : DEFAULT_BOT_AVATAR,
    iconChoice: isBotAvatar(bot.icon) ? bot.icon : DEFAULT_BOT_AVATAR,
    platform: bot.platform,
    platformLabel: PLATFORMS[bot.platform]?.label || 'Discord',
    stack: bot.stack,
    repo_url: bot.repo_url,
    branch: bot.branch,
    install_cmd: bot.install_cmd,
    start_cmd: bot.start_cmd,
    status: live.running ? 'running' : bot.status,
    desired_state: bot.desired_state,
    auto_restart: !!bot.auto_restart,
    restart_count: bot.restart_count,
    last_exit_code: bot.last_exit_code,
    last_error: bot.last_error,
    last_started_at: bot.last_started_at,
    total_uptime_ms: bot.total_uptime_ms + (live.uptimeMs || 0),
    created_at: bot.created_at,
    source: bot.source || 'upload',
    runtime: bot.stack,
    runtime_version: bot.runtime_version,
    entry_file: bot.entry_file,
    start_template: bot.start_template || bot.start_cmd,
    port: bot.port,
    archive_name: bot.archive_name,
    archive_size: bot.archive_size,
    deployed_at: bot.deployed_at,
    auto_deploy: !!bot.auto_deploy,
    hasCode: hasCode(bot.id),
    entitlement: ent,
    pid: live.pid,
    uptimeMs: live.uptimeMs,
    restartPending: live.restartPending,
    metrics: latest ? { cpu: latest.cpu, memMb: latest.mem_mb, ts: latest.ts } : null,
    envCount: one(`SELECT COUNT(*) AS n FROM bot_env WHERE bot_id = ?`, bot.id).n,
  };
}

export const listBots = (userId) =>
  all(`SELECT * FROM bots WHERE user_id = ? ORDER BY created_at DESC`, userId).map((bot) => present(bot));

/** Fetch a bot the caller is allowed to see, or throw. */
export function ownedBot(botId, user) {
  const bot = one(`SELECT * FROM bots WHERE id = ?`, botId);
  if (!bot) throw notFound('That bot does not exist.');
  if (bot.user_id !== user.id && user.role !== 'admin') throw forbidden('That bot belongs to another account.');
  return bot;
}

export function createBot(userId, input) {
  assertCanCreateBot(userId);
  if (input.repo_url && !isValidRepo(input.repo_url)) {
    throw badRequest('Use a public HTTPS URL from GitHub, GitLab or Bitbucket.');
  }

  const bot = {
    id: newId('bot'),
    user_id: userId,
    name: input.name.trim(),
    // The choice is stored as given; `present` decides whether to show it.
    icon: isBotAvatar(input.icon) ? input.icon : DEFAULT_BOT_AVATAR,
    platform: input.platform,
    stack: input.stack,
    repo_url: input.repo_url?.trim() || null,
    branch: input.branch?.trim() || 'main',
    install_cmd: input.install_cmd?.trim() || null,
    start_cmd: input.start_cmd?.trim() || null,
    created_at: Date.now(),
    updated_at: Date.now(),
  };

  run(
    `INSERT INTO bots (id, user_id, name, icon, platform, stack, repo_url, branch, install_cmd, start_cmd, created_at, updated_at)
     VALUES (@id, @user_id, @name, @icon, @platform, @stack, @repo_url, @branch, @install_cmd, @start_cmd, @created_at, @updated_at)`,
    bot,
  );

  supervisor.event(bot.id, 'info', 'sparkle', `Bot created — ${bot.name}`);
  return present(one(`SELECT * FROM bots WHERE id = ?`, bot.id));
}

const UPDATABLE = [
  'name', 'icon', 'platform', 'stack', 'repo_url', 'branch',
  'install_cmd', 'start_cmd', 'auto_restart', 'source', 'auto_deploy',
  'runtime_version', 'entry_file', 'start_template',
];

export function updateBot(bot, patch) {
  const botId = bot.id;
  const fields = Object.keys(patch).filter((k) => UPDATABLE.includes(k));
  if (!fields.length) return present(one(`SELECT * FROM bots WHERE id = ?`, botId));
  if (patch.repo_url && !isValidRepo(patch.repo_url)) {
    throw badRequest('Use a public HTTPS URL from GitHub, GitLab or Bitbucket.');
  }

  const sets = fields.map((f) => `${f} = ?`).join(', ');
  const args = fields.map((f) => (typeof patch[f] === 'boolean' ? Number(patch[f]) : patch[f]));
  run(`UPDATE bots SET ${sets}, updated_at = ? WHERE id = ?`, ...args, Date.now(), botId);
  return present(one(`SELECT * FROM bots WHERE id = ?`, botId));
}

export async function deleteBot(botId) {
  await supervisor.stop(botId, { reason: 'bot deleted' }).catch(() => {});
  // The row goes away, but be explicit: the port returns to the pool.
  releasePort(botId);
  run(`DELETE FROM bots WHERE id = ?`, botId);
  logStore.clear(botId);
  await purge(botId);
  return { ok: true };
}

// ── environment variables ──────────────────────────────────────────────────

const ENV_KEY = /^[A-Z_][A-Z0-9_]{0,63}$/i;

export const listEnv = (botId, { reveal = false } = {}) =>
  all(`SELECT id, key, value_enc, is_secret FROM bot_env WHERE bot_id = ? ORDER BY key`, botId).map((r) => ({
    id: r.id,
    key: r.key,
    is_secret: !!r.is_secret,
    value: r.is_secret && !reveal ? maskOf(decrypt(r.value_enc)) : decrypt(r.value_enc),
  }));

export function setEnv(botId, key, value, isSecret = true) {
  if (!ENV_KEY.test(key)) throw badRequest('Variable names use letters, numbers and underscores only.');
  const existing = one(`SELECT id FROM bot_env WHERE bot_id = ? AND key = ?`, botId, key);
  if (existing) {
    run(`UPDATE bot_env SET value_enc = ?, is_secret = ? WHERE id = ?`, encrypt(value), Number(isSecret), existing.id);
  } else {
    run(
      `INSERT INTO bot_env (id, bot_id, key, value_enc, is_secret, created_at) VALUES (?,?,?,?,?,?)`,
      newId('env'), botId, key, encrypt(value), Number(isSecret), Date.now(),
    );
  }
  return { ok: true, key };
}

export function deleteEnv(botId, key) {
  run(`DELETE FROM bot_env WHERE bot_id = ? AND key = ?`, botId, key);
  return { ok: true };
}

/** Paste a whole .env file; we parse it the way dotenv does. */
export function importEnv(botId, text) {
  const keys = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!ENV_KEY.test(key)) continue;
    setEnv(botId, key, value, true);
    keys.push(key);
  }
  return { imported: keys.length, keys };
}

const maskOf = (value) => (value.length <= 8 ? '••••••••' : `${value.slice(0, 3)}${'•'.repeat(8)}${value.slice(-2)}`);

// ── file browser ───────────────────────────────────────────────────────────

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv']);
const MAX_EDIT_BYTES = 512 * 1024;

/** Resolve a user-supplied path inside the bot's workspace — no escaping it. */
function safePath(botId, relative = '') {
  const root = botAppDir(botId);
  const target = path.resolve(root, String(relative).replace(/^[/\\]+/, ''));
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootWithSep)) throw forbidden('That path is outside your workspace.');
  return { root, target };
}

export async function listFiles(botId, relative = '') {
  const { root, target } = safePath(botId, relative);
  if (!fs.existsSync(target)) return { path: '', entries: [], empty: true };

  const dirents = await fsp.readdir(target, { withFileTypes: true });
  const entries = await Promise.all(
    dirents
      .filter((d) => !SKIP_DIRS.has(d.name))
      .map(async (d) => {
        const full = path.join(target, d.name);
        const stat = await fsp.stat(full).catch(() => null);
        return {
          name: d.name,
          type: d.isDirectory() ? 'dir' : 'file',
          size: stat?.size ?? 0,
          modified: stat?.mtimeMs ?? 0,
          path: path.relative(root, full).split(path.sep).join('/'),
        };
      }),
  );

  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  return { path: path.relative(root, target).split(path.sep).join('/'), entries, empty: false };
}

export async function readFile(botId, relative) {
  const { target } = safePath(botId, relative);
  const stat = await fsp.stat(target);
  if (stat.isDirectory()) throw badRequest('That is a folder, not a file.');
  if (stat.size > MAX_EDIT_BYTES) throw badRequest('That file is too large to open here (limit 512 KB).');
  return { path: relative, size: stat.size, content: await fsp.readFile(target, 'utf8') };
}

export async function writeFile(botId, relative, content) {
  const { target } = safePath(botId, relative);
  if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw badRequest('That file is too large to save (limit 512 KB).');
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(target, content, 'utf8');
  logStore.system(botId, `Edited ${relative} — restart the bot to apply it`);
  return { ok: true };
}

/** An empty workspace is not deployable, so it does not count as having code. */
function hasCode(botId) {
  const dir = botAppDir(botId);
  try {
    return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/**
 * What is at this path, and — for a folder — what deleting it would take with
 * it. The dashboard asks before it offers to delete something, so the
 * confirmation can name real numbers instead of a vague warning.
 */
export async function inspect(botId, relative) {
  const { target } = safePath(botId, relative);
  const stat = await fsp.stat(target).catch(() => null);
  if (!stat) throw notFound('That file or folder no longer exists.');

  const name = path.basename(relative) || '/';
  if (!stat.isDirectory()) {
    return { path: relative, name, type: 'file', files: 1, folders: 0, bytes: stat.size };
  }

  let files = 0;
  let folders = 0;
  let bytes = 0;

  const walk = async (dir) => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        folders++;
        await walk(full);
      } else if (entry.isFile()) {
        files++;
        bytes += (await fsp.stat(full).catch(() => ({ size: 0 }))).size;
      }
    }
  };
  await walk(target);

  return { path: relative, name, type: 'dir', files, folders, bytes };
}

/* ── rename & move ─────────────────────────────────────────────────────── */

/** A single path segment: no separators, no traversal, nothing exotic. */
const SAFE_NAME = /^[^/\\:*?"<>|\x00-\x1f]{1,120}$/;

function assertName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw badRequest('Give it a name.');
  if (trimmed === '.' || trimmed === '..') throw badRequest('That name is not allowed.');
  if (!SAFE_NAME.test(trimmed)) {
    throw badRequest('Names cannot contain / \\ : * ? " < > | — try something simpler.');
  }
  return trimmed;
}

/** Rename in place. The parent folder does not change. */
export async function renamePath(botId, relative, newName) {
  const name = assertName(newName);
  const { root, target } = safePath(botId, relative);
  if (target === root) throw forbidden('You cannot rename the workspace root.');
  if (!fs.existsSync(target)) throw notFound('That file or folder no longer exists.');

  const parent = path.dirname(target);
  const destination = path.join(parent, name);

  // Resolve the result too — a crafted name should not be able to land
  // anywhere the original path could not.
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (!destination.startsWith(rootWithSep)) throw forbidden('That name is not allowed.');

  if (destination !== target && fs.existsSync(destination)) {
    throw badRequest(`Something called “${name}” is already here.`);
  }

  await fsp.rename(target, destination);

  const next = path.relative(botAppDir(botId), destination).split(path.sep).join('/');
  logStore.system(botId, `Renamed ${path.basename(relative)} to ${name} — restart the bot to apply it`);
  return { ok: true, path: next, name };
}

/**
 * Move one or more paths into `destDir` (empty string means the workspace
 * root). Each move is checked on its own, so one impossible entry cannot
 * drag the rest somewhere it should not go.
 */
export async function movePaths(botId, relatives, destDir = '') {
  const list = (Array.isArray(relatives) ? relatives : [relatives]).filter(Boolean);
  if (!list.length) throw badRequest('Nothing selected to move.');

  const { root, target: destination } = safePath(botId, destDir);
  if (!fs.existsSync(destination)) throw notFound('That destination folder no longer exists.');
  if (!(await fsp.stat(destination)).isDirectory()) throw badRequest('That destination is a file, not a folder.');

  const moved = [];

  for (const relative of list) {
    const { target } = safePath(botId, relative);
    if (target === root) throw forbidden('You cannot move the workspace root.');
    if (!fs.existsSync(target)) continue;

    const name = path.basename(target);
    const landing = path.join(destination, name);

    if (landing === target) continue; // already where it was asked to go

    // Moving a folder inside itself would delete the tree as it walks it.
    const targetWithSep = target.endsWith(path.sep) ? target : target + path.sep;
    if (destination === target || destination.startsWith(targetWithSep)) {
      throw badRequest(`“${name}” cannot be moved inside itself.`);
    }

    if (fs.existsSync(landing)) {
      throw badRequest(`Something called “${name}” is already in that folder.`);
    }

    await fsp.rename(target, landing);
    moved.push(name);
  }

  if (moved.length) {
    const where = destDir ? `/${destDir}` : 'the top level';
    logStore.system(botId, `Moved ${moved.join(', ')} to ${where} — restart the bot to apply it`);
  }

  return { ok: true, moved, to: destDir };
}

/**
 * Every folder in the workspace, for the "move to" picker. Depth-limited,
 * because a picker listing ten thousand folders helps nobody.
 */
export async function listFolders(botId, { maxDepth = 6, limit = 500 } = {}) {
  const root = botAppDir(botId);
  const folders = [{ path: '', name: '/', depth: 0 }];
  if (!fs.existsSync(root)) return folders;

  const walk = async (dir, depth) => {
    if (depth >= maxDepth || folders.length >= limit) return;
    let dirents;
    try { dirents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }

    for (const entry of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      folders.push({
        path: path.relative(root, full).split(path.sep).join('/'),
        name: entry.name,
        depth: depth + 1,
      });
      await walk(full, depth + 1);
    }
  };
  await walk(root, 0);

  return folders;
}

export async function makeFolder(botId, relative) {
  const { target } = safePath(botId, relative);
  await fsp.mkdir(target, { recursive: true });
  return { ok: true, path: relative };
}

/**
 * Delete one or more paths. Folders go recursively — that is what people mean
 * by deleting a folder — and every path is resolved and bounds-checked
 * individually, so one bad entry in a batch cannot take the rest outside the
 * workspace with it.
 */
export async function deletePaths(botId, relatives) {
  const list = (Array.isArray(relatives) ? relatives : [relatives]).filter(Boolean);
  if (!list.length) throw badRequest('Nothing selected to delete.');

  const removed = { files: 0, folders: 0, bytes: 0 };
  const names = [];

  for (const relative of list) {
    const { root, target } = safePath(botId, relative);
    if (target === root) throw forbidden('You cannot delete the workspace root.');

    // Count before removing, so the confirmation and the log agree.
    const info = await inspect(botId, relative).catch(() => null);
    if (!info) continue;

    await fsp.rm(target, { recursive: true, force: true });

    removed.files += info.files;
    removed.folders += info.type === 'dir' ? info.folders + 1 : 0;
    removed.bytes += info.bytes;
    names.push(info.name);
  }

  if (names.length) {
    const what = names.length === 1
      ? names[0]
      : `${names.length} items (${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''})`;
    logStore.system(botId, `Deleted ${what} — restart the bot to apply it`);
  }

  return { ok: true, removed, names, hasCode: hasCode(botId) };
}

// ── metrics & activity ─────────────────────────────────────────────────────

export function metricsOf(botId, sinceMs = 3600_000) {
  const rows = all(
    `SELECT cpu, mem_mb AS memMb, ts FROM metrics WHERE bot_id = ? AND ts > ? ORDER BY ts ASC`,
    botId, Date.now() - sinceMs,
  );
  const cpuValues = rows.map((r) => r.cpu);
  const memValues = rows.map((r) => r.memMb);
  return {
    points: rows,
    summary: {
      samples: rows.length,
      cpuAvg: avg(cpuValues), cpuPeak: max(cpuValues),
      memAvg: avg(memValues), memPeak: max(memValues),
    },
  };
}

export const eventsOf = (botId, limit = 40) =>
  all(`SELECT type, icon, message, created_at FROM bot_events WHERE bot_id = ? ORDER BY id DESC LIMIT ?`, botId, limit);

/** Headline numbers for the dashboard overview. */
export function overview(userId) {
  const bots = listBots(userId);
  const running = bots.filter((b) => b.status === 'running');
  const memMb = running.reduce((sum, b) => sum + (b.metrics?.memMb || 0), 0);

  return {
    account: accountSummary(userId),
    bots,
    stats: {
      total: bots.length,
      running: running.length,
      stopped: bots.filter((b) => b.status === 'stopped').length,
      unhealthy: bots.filter((b) => b.status === 'crashed' || b.status === 'failed').length,
      unpaid: bots.filter((b) => !b.entitlement.active).length,
      memMb: Math.round(memMb),
      // Each bot brings its own allowance, so the ceiling is their sum.
      memLimitMb: bots.reduce((sum, b) => sum + (b.entitlement.limits.ramMb || 0), 0),
      restarts: bots.reduce((sum, b) => sum + b.restart_count, 0),
    },
  };
}

const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : 0);
const max = (xs) => (xs.length ? Math.round(Math.max(...xs) * 10) / 10 : 0);
