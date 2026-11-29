/**
 * Dependency management.
 *
 * The manifest on disk is the single source of truth — this reads and writes
 * the customer's own `package.json` or `requirements.txt` rather than keeping
 * a parallel list in the database. That way editing the file by hand, or
 * uploading a new archive, never disagrees with what the panel shows.
 *
 * Nothing here runs an installer: packages land at the next restart, which is
 * the same promise the Files tab makes about edits.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { badRequest, notFound } from '../lib/errors.js';
import { getRuntime } from '../runtimes.js';
import { botAppDir } from './deploy.service.js';
import logStore from '../runtime/logStore.js';

/** npm names: optional @scope, then lowercase letters, digits and -._ */
const NPM_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
/** A semver range, a dist-tag, or a plain version. No URLs, no git specs. */
const NPM_RANGE = /^[\w.^~><=*\- |]{1,40}$/;

/** PEP 508 lite: a name, optionally with a comparison and a version. */
const PIP_NAME = /^[A-Za-z0-9][\w.-]*$/;
const PIP_RANGE = /^[\w.^~><=!*,\- ]{1,40}$/;

const MAX_PACKAGES = 300;

function manifestPath(botId, runtimeId) {
  const runtime = getRuntime(runtimeId);
  if (!runtime.manifest) return null;
  return { file: path.join(botAppDir(botId), runtime.manifest), runtime };
}

/* ── read ──────────────────────────────────────────────────────────────── */

/**
 * The declared dependencies, plus whether each is actually installed.
 * "Declared but not installed" is the state that explains a crash on start,
 * so it is worth showing rather than hiding.
 */
export async function listPackages(botId, runtimeId) {
  const target = manifestPath(botId, runtimeId);
  if (!target) {
    return { supported: false, kind: null, manifest: null, packages: [], installed: false };
  }

  const { file, runtime } = target;
  const kind = runtime.manifestKind;

  if (!fs.existsSync(file)) {
    return { supported: true, kind, manifest: runtime.manifest, packages: [], exists: false, installed: false };
  }

  const raw = await fsp.readFile(file, 'utf8');

  if (kind === 'npm') {
    let pkg;
    try {
      pkg = JSON.parse(raw);
    } catch {
      throw badRequest('package.json is not valid JSON — fix it on the Files tab and come back.');
    }

    const modules = path.join(botAppDir(botId), 'node_modules');
    const has = (name) => fs.existsSync(path.join(modules, ...name.split('/')));

    const rows = [
      ...Object.entries(pkg.dependencies || {}).map(([name, range]) => ({ name, range, dev: false })),
      ...Object.entries(pkg.devDependencies || {}).map(([name, range]) => ({ name, range, dev: true })),
    ].map((p) => ({ ...p, installed: has(p.name) }));

    return {
      supported: true, kind, manifest: runtime.manifest, exists: true,
      packages: rows.sort((a, b) => a.name.localeCompare(b.name)),
      installed: fs.existsSync(modules),
      meta: { name: pkg.name || null, version: pkg.version || null, main: pkg.main || null, scripts: pkg.scripts || {} },
    };
  }

  if (kind === 'pip') {
    const packages = raw.split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && !line.startsWith('-'))
      .map((line) => {
        const match = line.match(/^([A-Za-z0-9][\w.-]*)\s*(.*)$/);
        return match
          ? { name: match[1], range: match[2].trim() || '', dev: false, installed: null }
          : null;
      })
      .filter(Boolean);

    return { supported: true, kind, manifest: runtime.manifest, exists: true, packages, installed: null };
  }

  // go.mod, Cargo.toml, composer.json — shown, not edited. Parsing three more
  // formats to offer an "add" button we cannot safely round-trip would be
  // worse than saying so plainly.
  return {
    supported: true, kind, manifest: runtime.manifest, exists: true,
    packages: [], readOnly: true, raw: raw.slice(0, 4000),
  };
}

/* ── write ─────────────────────────────────────────────────────────────── */

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw badRequest('package.json is not valid JSON — fix it on the Files tab and come back.');
  }
}

/** Write JSON the way npm does, so a diff against the customer's file is clean. */
const writeJson = (file, value) => fsp.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');

export async function addPackage(botId, runtimeId, { name, range = 'latest', dev = false }) {
  const target = manifestPath(botId, runtimeId);
  if (!target) throw badRequest('This runtime does not use a package manifest.');

  const { file, runtime } = target;
  const kind = runtime.manifestKind;
  const cleanName = String(name || '').trim();
  const cleanRange = String(range || '').trim() || 'latest';

  if (kind === 'npm') {
    if (!NPM_NAME.test(cleanName)) throw badRequest('That is not a valid npm package name.');
    if (!NPM_RANGE.test(cleanRange)) throw badRequest('Use a version or range like ^1.2.3, ~2.0.0, latest.');

    const pkg = (await readJson(file)) || { name: 'bot', version: '1.0.0', private: true };
    const field = dev ? 'devDependencies' : 'dependencies';
    const other = dev ? 'dependencies' : 'devDependencies';

    pkg[field] ||= {};
    const count = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
    if (!pkg[field][cleanName] && count >= MAX_PACKAGES) {
      throw badRequest(`That is already ${MAX_PACKAGES} packages — trim the list before adding more.`);
    }

    // Moving between dependencies and devDependencies should not leave a copy.
    if (pkg[other]?.[cleanName]) delete pkg[other][cleanName];
    pkg[field][cleanName] = cleanRange;

    // Keep the manifest tidy and deterministic.
    pkg[field] = Object.fromEntries(Object.entries(pkg[field]).sort(([a], [b]) => a.localeCompare(b)));

    await fsp.mkdir(path.dirname(file), { recursive: true });
    await writeJson(file, pkg);
    logStore.system(botId, `Added ${cleanName}@${cleanRange} to ${runtime.manifest} — restart to install it`);
    return { ok: true, name: cleanName, range: cleanRange, dev };
  }

  if (kind === 'pip') {
    if (!PIP_NAME.test(cleanName)) throw badRequest('That is not a valid Python package name.');
    const spec = cleanRange && cleanRange !== 'latest' ? cleanRange : '';
    if (spec && !PIP_RANGE.test(spec)) throw badRequest('Use a specifier like ==1.2.3 or >=2,<3.');

    const existing = fs.existsSync(file) ? await fsp.readFile(file, 'utf8') : '';
    const lines = existing.split('\n');
    const already = lines.findIndex((l) => l.trim().match(/^([A-Za-z0-9][\w.-]*)/)?.[1]?.toLowerCase() === cleanName.toLowerCase());

    const line = `${cleanName}${spec}`;
    if (already >= 0) lines[already] = line;
    else lines.push(line);

    const body = lines.filter((l, i) => l.trim() || i < lines.length - 1).join('\n').replace(/\n+$/, '');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, `${body}\n`, 'utf8');
    logStore.system(botId, `Added ${line} to requirements.txt — restart to install it`);
    return { ok: true, name: cleanName, range: spec, dev: false };
  }

  throw badRequest(`${runtime.manifest} has to be edited on the Files tab.`);
}

export async function removePackage(botId, runtimeId, name) {
  const target = manifestPath(botId, runtimeId);
  if (!target) throw badRequest('This runtime does not use a package manifest.');

  const { file, runtime } = target;
  const kind = runtime.manifestKind;
  const cleanName = String(name || '').trim();

  if (!fs.existsSync(file)) throw notFound(`There is no ${runtime.manifest} yet.`);

  if (kind === 'npm') {
    const pkg = await readJson(file);
    if (!pkg) throw notFound('There is no package.json yet.');

    let removed = false;
    for (const field of ['dependencies', 'devDependencies']) {
      if (pkg[field]?.[cleanName] !== undefined) {
        delete pkg[field][cleanName];
        removed = true;
        if (!Object.keys(pkg[field]).length) delete pkg[field];
      }
    }
    if (!removed) throw notFound(`${cleanName} is not in package.json.`);

    await writeJson(file, pkg);
    logStore.system(botId, `Removed ${cleanName} from package.json — restart to apply it`);
    return { ok: true, name: cleanName };
  }

  if (kind === 'pip') {
    const raw = await fsp.readFile(file, 'utf8');
    const kept = raw.split('\n').filter((line) => {
      const found = line.trim().match(/^([A-Za-z0-9][\w.-]*)/)?.[1];
      return !found || found.toLowerCase() !== cleanName.toLowerCase();
    });
    if (kept.length === raw.split('\n').length) throw notFound(`${cleanName} is not in requirements.txt.`);

    await fsp.writeFile(file, `${kept.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
    logStore.system(botId, `Removed ${cleanName} from requirements.txt — restart to apply it`);
    return { ok: true, name: cleanName };
  }

  throw badRequest(`${runtime.manifest} has to be edited on the Files tab.`);
}

/* ── entry file suggestions ────────────────────────────────────────────── */

/**
 * Plausible entry files actually present in the workspace, best guess first.
 * Offering a list beats making somebody remember whether it was `index.js`
 * or `src/index.js`.
 */
export async function entryCandidates(botId, runtimeId) {
  const runtime = getRuntime(runtimeId);
  const root = botAppDir(botId);
  if (!fs.existsSync(root)) return [];

  const extensions = {
    node: ['.js', '.mjs', '.cjs', '.ts'],
    bun: ['.ts', '.js', '.tsx'],
    nodemon: ['.js', '.mjs', '.ts'],
    python: ['.py'],
    go: ['.go'],
    java: ['.jar'],
    php: ['.php'],
    rust: ['.rs'],
    lua: ['.lua'],
  }[runtime.id] || ['.js'];

  const skip = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'target', 'dist', 'build']);
  const found = [];

  const walk = async (dir, depth) => {
    if (depth > 2 || found.length > 60) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) await walk(full, depth + 1);
      } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
        found.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  };
  await walk(root, 0);

  // The runtime's conventional names float to the top, then shallow paths.
  const rank = (file) => {
    const index = runtime.entryDefaults.indexOf(file);
    if (index >= 0) return index;
    return 100 + file.split('/').length;
  };
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 40);
}
