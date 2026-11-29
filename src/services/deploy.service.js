import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import config from '../config.js';
import { one, run } from '../db/index.js';
import { createLogger } from '../lib/logger.js';
import { badRequest } from '../lib/errors.js';
import { extract, dirSize, ArchiveError, ACCEPTED_LABEL } from '../lib/archive.js';
import logStore from '../runtime/logStore.js';
import supervisor from '../runtime/supervisor.js';
import { planOfBot } from './billing.service.js';
import { NO_PLAN_LIMITS } from '../plans.js';
import { getRuntime } from '../runtimes.js';

const log = createLogger('deploy');



/** Only real git hosts, only https — no `file://`, no shell metacharacters. */
const REPO_PATTERN = /^https:\/\/(www\.)?(github|gitlab|bitbucket)\.(com|org)\/[\w.-]+\/[\w.-]+(\.git)?\/?$/i;
const BRANCH_PATTERN = /^[\w.\-/]{1,100}$/;

export const isValidRepo = (url) => REPO_PATTERN.test(String(url || '').trim());

export const botRoot = (botId) => path.join(config.runtime.botDir, botId);
export const botAppDir = (botId) => path.join(botRoot(botId), 'app');
const botTmpDir = (botId) => path.join(botRoot(botId), 'tmp');

/* ── quota ─────────────────────────────────────────────────────────────── */

/**
 * Bytes of workspace this bot's plan allows. An unpaid bot still gets a small
 * allowance so somebody can upload their code and look around before paying.
 */
export function diskBudget(botId) {
  const plan = planOfBot(botId);
  return (plan?.limits.diskMb ?? NO_PLAN_LIMITS.diskMb) * 1024 * 1024;
}

/** Current usage plus the budget, for the UI meter and pre-upload checks. */
export async function usage(botId) {
  return { usedBytes: await dirSize(botRoot(botId)), budgetBytes: diskBudget(botId) };
}

/* ── upload → extract → install ────────────────────────────────────────── */

/**
 * Deploy from an uploaded archive.
 *
 * The new tree is unpacked into a staging directory first, so a corrupt or
 * hostile archive never touches the code that is currently running. Only once
 * extraction succeeds is the old workspace swapped out — and the previous one
 * is kept as `app.prev` until the install succeeds, so a bad upload can be
 * rolled back rather than leaving the customer with nothing.
 */
export async function deployFromArchive(botId, archivePath, { start = true, archiveName = 'upload' } = {}) {
  const bot = one(`SELECT * FROM bots WHERE id = ?`, botId);
  if (!bot) throw badRequest('Bot not found');

  const appDir = botAppDir(botId);
  const stageDir = path.join(botRoot(botId), 'app.next');
  const backupDir = path.join(botRoot(botId), 'app.prev');
  const wasRunning = supervisor.isRunning(botId);

  await beginDeploy(botId, wasRunning, `Unpacking ${archiveName}`);

  try {
    await fsp.rm(stageDir, { recursive: true, force: true });
    await fsp.rm(backupDir, { recursive: true, force: true });

    const result = await extract(archivePath, stageDir, {
      maxTotalBytes: diskBudget(botId),
    });

    logStore.system(botId, `Unpacked ${result.files} file${result.files === 1 ? '' : 's'} (${mb(result.bytes)}) from ${archiveName}`);
    if (result.stripped) {
      logStore.system(botId, `Archive wrapped everything in "${result.stripped}/" — lifted its contents to the top level`);
    }
    if (result.skipped.length) {
      logStore.system(botId, `Skipped ${result.skipped.length} unsafe entr${result.skipped.length === 1 ? 'y' : 'ies'} (links or paths outside the workspace)`);
    }

    // Swap: current code aside, new code in. Both are on the same filesystem,
    // so each rename is atomic and the window where `app` is absent is tiny.
    if (fs.existsSync(appDir)) await fsp.rename(appDir, backupDir);
    await fsp.rename(stageDir, appDir);

    try {
      await install(bot, botId, appDir);
    } catch (err) {
      // Put the working code back rather than leaving a half-installed tree.
      if (fs.existsSync(backupDir)) {
        await fsp.rm(appDir, { recursive: true, force: true });
        await fsp.rename(backupDir, appDir);
        logStore.system(botId, 'Install failed — rolled back to the previous upload');
      }
      throw err;
    }

    await fsp.rm(backupDir, { recursive: true, force: true });

    const entryFile = bot.entry_file?.trim() || detectEntry(bot, appDir);
    const startCmd = bot.start_template?.trim() || bot.start_cmd?.trim() || detectStart(bot, appDir);
    run(
      `UPDATE bots SET status = 'stopped', start_cmd = ?, start_template = ?, entry_file = ?,
              source = 'upload', archive_name = ?, archive_size = ?, deployed_at = ?, updated_at = ?
        WHERE id = ?`,
      startCmd, startCmd, entryFile, archiveName, result.bytes, Date.now(), Date.now(), botId,
    );

    return finishDeploy(botId, startCmd, start || wasRunning, result);
  } catch (err) {
    await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw failDeploy(botId, err);
  }
}

/* ── git: an optional subscription to a repository ─────────────────────── */

/**
 * Pull the connected repository and redeploy. Called from the Sync button and
 * from the push webhook — a repo is a source that keeps itself up to date,
 * not the way code first arrives.
 */
export async function syncFromGit(botId, { start = true, reason = 'manual sync' } = {}) {
  const bot = one(`SELECT * FROM bots WHERE id = ?`, botId);
  if (!bot) throw badRequest('Bot not found');
  if (!isValidRepo(bot.repo_url)) throw badRequest('Connect a GitHub, GitLab or Bitbucket repository first.');
  if (!BRANCH_PATTERN.test(bot.branch || 'main')) throw badRequest('That branch name is not valid.');

  const appDir = botAppDir(botId);
  const wasRunning = supervisor.isRunning(botId);

  await beginDeploy(botId, wasRunning, `Syncing ${bot.repo_url} (${bot.branch}) — ${reason}`);

  try {
    await fsp.mkdir(botRoot(botId), { recursive: true });

    if (fs.existsSync(path.join(appDir, '.git'))) {
      logStore.system(botId, 'Existing checkout found — pulling latest changes');
      await sh(botId, 'git', ['fetch', '--depth', '1', 'origin', bot.branch], appDir);
      await sh(botId, 'git', ['reset', '--hard', `origin/${bot.branch}`], appDir);
    } else {
      await fsp.rm(appDir, { recursive: true, force: true });
      logStore.system(botId, 'Cloning repository');
      await sh(botId, 'git', ['clone', '--depth', '1', '--branch', bot.branch, bot.repo_url, appDir], botRoot(botId));
    }

    const budget = diskBudget(botId);
    const size = await dirSize(appDir);
    if (size > budget) {
      throw new Error(`That repository is ${mb(size)} — more than the ${mb(budget)} your plan allows.`);
    }

    await install(bot, botId, appDir);

    const entryFile = bot.entry_file?.trim() || detectEntry(bot, appDir);
    const startCmd = bot.start_template?.trim() || bot.start_cmd?.trim() || detectStart(bot, appDir);
    run(
      `UPDATE bots SET status = 'stopped', start_cmd = ?, start_template = ?, entry_file = ?,
              source = 'git', deployed_at = ?, updated_at = ? WHERE id = ?`,
      startCmd, startCmd, entryFile, Date.now(), Date.now(), botId,
    );

    return finishDeploy(botId, startCmd, start || wasRunning, { files: null, bytes: size });
  } catch (err) {
    throw failDeploy(botId, err);
  }
}

/** A per-bot secret so a push callback can prove it came from the provider. */
export function webhookSecretFor(botId) {
  const bot = one(`SELECT webhook_secret FROM bots WHERE id = ?`, botId);
  if (bot?.webhook_secret) return bot.webhook_secret;
  const secret = crypto.randomBytes(24).toString('hex');
  run(`UPDATE bots SET webhook_secret = ? WHERE id = ?`, secret, botId);
  return secret;
}

/**
 * Verify a GitHub-style `sha256=…` signature over the raw request body.
 * Compared with timingSafeEqual so the check cannot be brute-forced by
 * measuring how long a wrong guess takes.
 */
export function verifyWebhook(secret, rawBody, signature) {
  if (!secret || !signature || !rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ── shared deploy phases ──────────────────────────────────────────────── */

async function beginDeploy(botId, wasRunning, message) {
  if (wasRunning) await supervisor.stop(botId, { reason: 'redeploy' });
  run(`UPDATE bots SET status = 'deploying', last_error = NULL, updated_at = ? WHERE id = ?`, Date.now(), botId);
  supervisor.emit('status', { botId, status: 'deploying' });
  supervisor.event(botId, 'deploy', 'deploy', message);
  logStore.system(botId, message);
  await fsp.mkdir(botRoot(botId), { recursive: true });
}

async function finishDeploy(botId, startCmd, shouldStart, result) {
  logStore.system(botId, `Deploy finished — start command: ${startCmd}`);
  supervisor.event(botId, 'deploy', 'checkCircle', 'Deploy finished successfully');
  supervisor.emit('status', { botId, status: 'stopped' });

  if (shouldStart) await supervisor.start(botId, { reason: 'deploy' });
  return { ok: true, startCmd, files: result.files, bytes: result.bytes };
}

function failDeploy(botId, err) {
  const message = err instanceof ArchiveError || err.message ? err.message : 'Deploy failed';
  run(
    `UPDATE bots SET status = 'failed', last_error = ?, desired_state = 'stopped', updated_at = ? WHERE id = ?`,
    message, Date.now(), botId,
  );
  logStore.system(botId, `Deploy failed: ${message}`);
  supervisor.event(botId, 'deploy', 'alert', `Deploy failed: ${message}`);
  supervisor.emit('status', { botId, status: 'failed' });
  log.error(`deploy ${botId}: ${message}`);
  return err instanceof ArchiveError ? badRequest(message) : err;
}

async function install(bot, botId, appDir) {
  const cmd = installCommand(bot, appDir);
  if (!cmd) {
    logStore.system(botId, 'No package.json or requirements.txt found — skipping install');
    return;
  }
  logStore.system(botId, `Installing dependencies — ${cmd}`);
  await sh(botId, cmd, [], appDir, { shell: true, timeout: config.runtime.installTimeoutMs });
}

/**
 * The install step. A command the customer typed always wins; otherwise the
 * runtime's own installer runs, but only if its manifest is actually there.
 */
function installCommand(bot, appDir) {
  if (bot.install_cmd?.trim()) return bot.install_cmd.trim();
  const runtime = getRuntime(bot.stack);
  if (!runtime.install || !runtime.manifest) return null;
  return fs.existsSync(path.join(appDir, runtime.manifest)) ? runtime.install : null;
}

/**
 * Work out which file starts this project, so a first upload runs without
 * anybody having to fill in a form. The customer's own choice is never
 * overwritten — this only fills a blank.
 */
export function detectEntry(bot, appDir) {
  const runtime = getRuntime(bot.stack);

  for (const candidate of runtime.entryDefaults) {
    if (fs.existsSync(path.join(appDir, candidate))) return candidate;
  }

  // package.json knows better than a filename guess.
  if (runtime.manifestKind === 'npm') {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
      if (pkg.main && fs.existsSync(path.join(appDir, pkg.main))) return pkg.main;
    } catch { /* no manifest, or not valid JSON — the default stands */ }
  }

  return runtime.entryDefaults[0];
}

/**
 * The start command a first deploy lands on. `npm start` is preferred when the
 * project defines it, because that is what its author intended to be run.
 */
export function detectStart(bot, appDir) {
  const runtime = getRuntime(bot.stack);

  if (runtime.preferScript && runtime.manifestKind === 'npm') {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
      if (pkg.scripts?.start) return runtime.preferScript;
    } catch { /* fall through to the template */ }
  }

  return runtime.start;
}

/** Run a build step, streaming output into the bot's console. */
function sh(botId, cmd, args, cwd, { shell = false, timeout = 180_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, shell, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    let tail = '';

    const capture = (stream) => (d) => {
      const text = d.toString();
      tail = (tail + text).slice(-600);
      logStore.append(botId, stream, text);
    };
    child.stdout.on('data', capture('stdout'));
    child.stderr.on('data', capture('stderr'));

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Step timed out after ${Math.round(timeout / 1000)}s`));
    }, timeout);

    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const hint = tail.trim().split('\n').filter(Boolean).pop() || `exit code ${code}`;
      reject(new Error(`${cmd === 'git' ? 'Git' : 'Install'} step failed — ${hint}`));
    });
  });
}

/* ── staging area for uploads ──────────────────────────────────────────── */

/** A private path to stream an upload into, before we know it is any good. */
export async function stagingPath(botId, filename) {
  const dir = botTmpDir(botId);
  await fsp.mkdir(dir, { recursive: true });
  const safe = path.basename(String(filename || 'upload')).replace(/[^\w.\-]/g, '_').slice(-80) || 'upload';
  return path.join(dir, `${Date.now()}-${safe}`);
}

export const clearStaging = (botId) =>
  fsp.rm(botTmpDir(botId), { recursive: true, force: true }).catch(() => {});

export { ACCEPTED_LABEL };

/**
 * Remove a bot's whole workspace (called when a bot is deleted).
 *
 * On Windows a directory can be briefly unremovable while the process that
 * was using it lets go of its handles — a `node_modules` tree the bot was
 * running out of is the usual case. Swallowing that error silently leaked a
 * folder per deleted bot, so this retries, and says so when it truly cannot.
 */
export async function purge(botId) {
  const root = botRoot(botId);

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await fsp.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      if (!fs.existsSync(root)) return { ok: true };
    } catch (err) {
      if (attempt === 5) {
        log.warn(`could not remove workspace for ${botId}: ${err.message}`);
        return { ok: false, error: err.message };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 400));
  }

  log.warn(`workspace for ${botId} is still on disk after 5 attempts`);
  return { ok: false };
}

/**
 * Workspaces whose bot no longer exists. Runs at boot: a delete that lost a
 * race with a running process should not cost the disk forever.
 */
export async function sweepOrphanedWorkspaces(knownBotIds) {
  const dir = config.runtime.botDir;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || knownBotIds.has(entry.name)) continue;
    const result = await purge(entry.name);
    if (result.ok) removed++;
  }
  if (removed) log.info(`removed ${removed} orphaned workspace(s)`);
  return removed;
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
