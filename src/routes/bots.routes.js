import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../lib/validate.js';
import { wrap, badRequest } from '../lib/errors.js';
import { authenticate, audit } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import * as bots from '../services/bot.service.js';
import { BOT_AVATAR_IDS } from '../avatars.js';
import {
  deployFromArchive, syncFromGit, stagingPath, clearStaging,
  usage, diskBudget, webhookSecretFor, ACCEPTED_LABEL,
} from '../services/deploy.service.js';
import { supportedFormats } from '../lib/archive.js';
import { RUNTIME_IDS, expandCommand, getRuntime } from '../runtimes.js';
import {
  runtimeCatalogue, assertRuntimeAvailable, networkOf, allocatePort,
} from '../services/runtime.service.js';
import { listPackages, addPackage, removePackage, entryCandidates } from '../services/packages.service.js';
import { assertBotIsPaid, botEntitlement } from '../services/billing.service.js';
import config from '../config.js';
import supervisor from '../runtime/supervisor.js';
import logStore from '../runtime/logStore.js';
import { createWriteStream } from 'node:fs';

const router = Router();
router.use(authenticate);

const createSchema = z.object({
  name: z.string().min(2, 'Give your bot a name.').max(60),
  platform: z.enum(bots.PLATFORM_IDS).default('discord'),
  stack: z.enum(RUNTIME_IDS).default('node'),
  runtime_version: z.string().max(20).optional(),
  entry_file: z.string().max(300).optional(),
  start_template: z.string().max(500).optional(),
  icon: z.enum(BOT_AVATAR_IDS).optional(),
  source: z.enum(['upload', 'git']).default('upload'),
  repo_url: z.string().max(300).optional(),
  branch: z.string().max(100).optional(),
  install_cmd: z.string().max(300).optional(),
  start_cmd: z.string().max(300).optional(),
});

const patchSchema = createSchema.partial().extend({
  auto_restart: z.boolean().optional(),
  auto_deploy: z.boolean().optional(),
});

/** Loads the bot and checks ownership for every /:id route below. */
router.param('id', (req, _res, next, id) => {
  try {
    req.bot = bots.ownedBot(id, req.user);
    next();
  } catch (err) {
    next(err);
  }
});

// ── collection ─────────────────────────────────────────────────────────────

router.get('/', (req, res) => res.json({ bots: bots.listBots(req.user.id) }));

router.get('/overview', (req, res) => res.json(bots.overview(req.user.id)));

router.post('/', validate(createSchema), audit('bot.create'), (req, res) => {
  res.status(201).json({ bot: bots.createBot(req.user.id, req.body) });
});

// ── single bot ─────────────────────────────────────────────────────────────

router.get('/:id', wrap(async (req, res) => {
  res.json({
    bot: bots.present(req.bot),
    events: bots.eventsOf(req.bot.id),
    platforms: bots.PLATFORMS,
    usage: await usage(req.bot.id),
    upload: { accepts: ACCEPTED_LABEL, formats: await supportedFormats(), maxBytes: diskBudget(req.bot.id) },
    webhook: req.bot.source === 'git'
      ? { url: `${config.publicUrl}/api/hooks/git/${req.bot.id}`, secret: webhookSecretFor(req.bot.id) }
      : null,
  });
}));

router.patch('/:id', validate(patchSchema), audit('bot.update', (r) => r.params.id), wrap(async (req, res) => {
  if (req.body.stack && req.body.stack !== req.bot.stack) await assertRuntimeAvailable(req.body.stack);
  res.json({ bot: bots.updateBot(req.bot, req.body) });
}));

router.delete('/:id', audit('bot.delete', (r) => r.params.id), wrap(async (req, res) => {
  res.json(await bots.deleteBot(req.bot.id));
}));

// ── lifecycle ──────────────────────────────────────────────────────────────

const actionLimit = rateLimit({ windowMs: 60_000, max: 30, key: (req) => req.user.id, message: 'Easy on the buttons — try again in a minute.' });

const fresh = (req) => bots.present(bots.ownedBot(req.bot.id, req.user));

/* ── upload: the way code gets here ──────────────────────────────────── */

const uploadLimit = rateLimit({
  windowMs: 10 * 60_000, max: 20, key: (req) => req.user.id,
  message: 'That is a lot of uploads — give it a few minutes.',
});

/**
 * The archive arrives as the raw request body (the browser sends the File
 * directly), which avoids parsing multipart for a single-file form. It is
 * streamed to a staging file so a large upload never sits in memory, and the
 * byte counter aborts the moment it passes the plan's allowance.
 */
function receiveArchive(req, destPath, maxBytes) {
  return new Promise((resolve, reject) => {
    let received = 0;
    let aborted = false;
    const out = createWriteStream(destPath);

    const fail = (err) => {
      if (aborted) return;
      aborted = true;
      req.unpipe(out);
      out.destroy();
      reject(err);
    };

    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > maxBytes) fail(badRequest(`That file is bigger than the ${mb(maxBytes)} this bot's plan allows.`));
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!aborted) resolve(received); });
    req.pipe(out);
  });
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

router.post('/:id/upload', uploadLimit, audit('bot.upload', (r) => r.params.id), wrap(async (req, res) => {
  const name = String(req.get('x-filename') || 'upload.zip').slice(0, 120);
  const budget = diskBudget(req.bot.id);
  const staged = await stagingPath(req.bot.id, name);

  try {
    const bytes = await receiveArchive(req, staged, budget);
    if (!bytes) throw badRequest('That upload was empty.');

    const result = await deployFromArchive(req.bot.id, staged, {
      archiveName: name,
      // Only bring it straight up if it was already meant to be running.
      start: req.query.start === '1',
    });
    res.json({ ...result, bot: fresh(req), usage: await usage(req.bot.id) });
  } finally {
    await clearStaging(req.bot.id);
  }
}));

/** Re-run install + start command against whatever is already in the workspace. */
router.post('/:id/deploy', actionLimit, audit('bot.deploy', (r) => r.params.id), wrap(async (req, res) => {
  if (req.bot.source !== 'git') throw badRequest('Upload an archive to update this bot, or connect a repository first.');
  assertBotIsPaid(req.bot.id, req.bot.name);
  const result = await syncFromGit(req.bot.id, { start: req.body?.start !== false });
  res.json({ ...result, bot: fresh(req) });
}));

router.post('/:id/start', actionLimit, audit('bot.start', (r) => r.params.id), wrap(async (req, res) => {
  assertBotIsPaid(req.bot.id, req.bot.name);
  await supervisor.start(req.bot.id, { reason: 'dashboard' });
  res.json({ bot: fresh(req) });
}));

router.post('/:id/stop', actionLimit, audit('bot.stop', (r) => r.params.id), wrap(async (req, res) => {
  await supervisor.stop(req.bot.id, { reason: 'dashboard' });
  res.json({ bot: fresh(req) });
}));

/** Kill: stop now, for the process that has stopped responding. */
router.post('/:id/kill', actionLimit, audit('bot.kill', (r) => r.params.id), wrap(async (req, res) => {
  await supervisor.kill(req.bot.id, { reason: 'dashboard' });
  res.json({ bot: fresh(req) });
}));

router.post('/:id/restart', actionLimit, audit('bot.restart', (r) => r.params.id), wrap(async (req, res) => {
  assertBotIsPaid(req.bot.id, req.bot.name);
  await supervisor.restart(req.bot.id);
  res.json({ bot: fresh(req) });
}));

// ── console ────────────────────────────────────────────────────────────────

router.get('/:id/logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 1000);
  res.json({ lines: logStore.tail(req.bot.id, limit) });
});

router.delete('/:id/logs', audit('bot.logs.clear', (r) => r.params.id), (req, res) => {
  logStore.clear(req.bot.id);
  logStore.system(req.bot.id, '🧹 Console cleared');
  res.json({ ok: true });
});

router.get('/:id/metrics', (req, res) => {
  const window = Math.min(Number(req.query.window) || 3600_000, 86_400_000);
  res.json(bots.metricsOf(req.bot.id, window));
});

router.get('/:id/events', (req, res) => res.json({ events: bots.eventsOf(req.bot.id, 100) }));

// ── environment ────────────────────────────────────────────────────────────

router.get('/:id/env', (req, res) => {
  res.json({ env: bots.listEnv(req.bot.id, { reveal: req.query.reveal === '1' }) });
});

router.put('/:id/env', validate(z.object({
  key: z.string().min(1).max(64),
  value: z.string().max(8000),
  is_secret: z.boolean().default(true),
})), audit('bot.env.set', (r) => r.params.id), (req, res) => {
  const { key, value, is_secret } = req.body;
  res.json(bots.setEnv(req.bot.id, key, value, is_secret));
});

router.post('/:id/env/import', validate(z.object({ text: z.string().max(50_000) })), audit('bot.env.import', (r) => r.params.id), (req, res) => {
  const result = bots.importEnv(req.bot.id, req.body.text);
  if (!result.imported) throw badRequest('Nothing to import — expected lines like KEY=value.');
  res.json(result);
});

router.delete('/:id/env/:key', audit('bot.env.delete', (r) => r.params.id), (req, res) => {
  res.json(bots.deleteEnv(req.bot.id, req.params.key));
});

// ── files ──────────────────────────────────────────────────────────────────

router.get('/:id/files', wrap(async (req, res) => {
  res.json(await bots.listFiles(req.bot.id, req.query.path || ''));
}));

router.get('/:id/files/content', wrap(async (req, res) => {
  if (!req.query.path) throw badRequest('Which file?');
  res.json(await bots.readFile(req.bot.id, req.query.path));
}));

router.put('/:id/files/content', validate(z.object({
  path: z.string().min(1).max(500),
  content: z.string().max(600_000),
})), audit('bot.file.write', (r) => r.params.id), wrap(async (req, res) => {
  res.json(await bots.writeFile(req.bot.id, req.body.path, req.body.content));
}));

/** What deleting this path would remove — the dashboard asks before it offers. */
router.get('/:id/files/info', wrap(async (req, res) => {
  if (!req.query.path) throw badRequest('Which file or folder?');
  res.json(await bots.inspect(req.bot.id, req.query.path));
}));

/**
 * Delete one path (`?path=`) or several at once (a JSON body of `paths`).
 * Folders are removed with their contents.
 */
router.delete('/:id/files', audit('bot.file.delete', (r) => r.params.id), wrap(async (req, res) => {
  const paths = req.body?.paths?.length ? req.body.paths : [req.query.path];
  if (!paths.filter(Boolean).length) throw badRequest('Which file or folder?');
  if (paths.length > 200) throw badRequest('Too many items at once — delete up to 200.');

  const result = await bots.deletePaths(req.bot.id, paths);
  res.json({ ...result, usage: await usage(req.bot.id) });
}));

router.post('/:id/files/folder', validate(z.object({ path: z.string().min(1).max(400) })),
  audit('bot.file.mkdir', (r) => r.params.id), wrap(async (req, res) => {
    res.json(await bots.makeFolder(req.bot.id, req.body.path));
  }));

/** Every folder in the workspace, for the "move to" picker. */
router.get('/:id/files/folders', wrap(async (req, res) => {
  res.json({ folders: await bots.listFolders(req.bot.id) });
}));

router.post('/:id/files/rename', validate(z.object({
  path: z.string().min(1).max(400),
  name: z.string().min(1).max(120),
})), audit('bot.file.rename', (r) => r.params.id), wrap(async (req, res) => {
  res.json(await bots.renamePath(req.bot.id, req.body.path, req.body.name));
}));

router.post('/:id/files/move', validate(z.object({
  paths: z.array(z.string().min(1).max(400)).min(1).max(200),
  to: z.string().max(400).default(''),
})), audit('bot.file.move', (r) => r.params.id), wrap(async (req, res) => {
  const result = await bots.movePaths(req.bot.id, req.body.paths, req.body.to);
  res.json({ ...result, usage: await usage(req.bot.id) });
}));

router.get('/:id/usage', wrap(async (req, res) => res.json(await usage(req.bot.id))));

/* ── startup ─────────────────────────────────────────────────────────── */

/**
 * Everything the Startup tab needs: which runtimes this host can actually
 * run, what this bot is set to, and the entry files we can see on disk.
 */
router.get('/:id/startup', wrap(async (req, res) => {
  const bot = req.bot;
  const runtime = getRuntime(bot.stack);
  const entryFile = bot.entry_file || runtime.entryDefaults[0];
  const template = bot.start_template || bot.start_cmd || runtime.start;

  res.json({
    runtimes: await runtimeCatalogue(),
    current: {
      runtime: bot.stack,
      version: bot.runtime_version || null,
      entryFile,
      startTemplate: template,
      installCommand: bot.install_cmd || null,
      defaultInstall: runtime.install,
      // What will actually be executed, with the variables filled in.
      resolved: expandCommand(template, { entryFile, version: bot.runtime_version || '' }),
    },
    entryCandidates: await entryCandidates(bot.id, bot.stack),
  });
}));

/* ── packages ────────────────────────────────────────────────────────── */

router.get('/:id/packages', wrap(async (req, res) => {
  res.json(await listPackages(req.bot.id, req.bot.stack));
}));

router.post('/:id/packages', validate(z.object({
  name: z.string().min(1).max(214),
  range: z.string().max(40).optional(),
  dev: z.boolean().default(false),
})), audit('bot.package.add', (r) => r.params.id), wrap(async (req, res) => {
  const added = await addPackage(req.bot.id, req.bot.stack, req.body);
  res.json({ ...added, packages: await listPackages(req.bot.id, req.bot.stack) });
}));

router.delete('/:id/packages/:name', audit('bot.package.remove', (r) => r.params.id), wrap(async (req, res) => {
  await removePackage(req.bot.id, req.bot.stack, decodeURIComponent(req.params.name));
  res.json({ ok: true, packages: await listPackages(req.bot.id, req.bot.stack) });
}));

/* ── network ─────────────────────────────────────────────────────────── */

router.get('/:id/network', wrap(async (req, res) => {
  allocatePort(req.bot.id);
  const fresh = bots.ownedBot(req.bot.id, req.user);
  res.json({ network: await networkOf({ ...fresh, limits: botEntitlement(fresh.id).limits }) });
}));

/** This bot's own plan — billing is per bot, so this is per bot too. */
router.get('/:id/plan', (req, res) => res.json({ entitlement: botEntitlement(req.bot.id) }));

export default router;
