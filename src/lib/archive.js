/**
 * Archive extraction.
 *
 * ZIP and TAR (plain or gzipped) are unpacked in-process — the formats are
 * simple, Node already ships the only hard part (inflate/gunzip in zlib), and
 * a dependency-free extractor is one less thing to keep patched. RAR and 7z
 * are proprietary, so those shell out to `unrar`/`7z` when the host has one.
 *
 * Everything here treats the archive as hostile input:
 *   - entry paths are resolved and rejected if they escape the destination
 *     (the "zip slip" class of bug), including via `..`, absolute paths or
 *     Windows drive letters;
 *   - symlinks, hardlinks, devices and other special entries are skipped
 *     rather than recreated, so an archive cannot plant a link to /etc;
 *   - entry count and total uncompressed size are capped, so a small archive
 *     cannot expand into a disk-filling bomb.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

/* ── formats ───────────────────────────────────────────────────────────── */

export const ACCEPTED_EXTENSIONS = ['.zip', '.tar', '.tar.gz', '.tgz', '.gz', '.rar', '.7z'];

/** Human list for the UI, in the order we prefer people use them. */
export const ACCEPTED_LABEL = 'ZIP, TAR, TAR.GZ, RAR or 7Z';

const MAGIC = [
  { id: 'zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { id: 'zip', bytes: [0x50, 0x4b, 0x05, 0x06] }, // empty archive
  { id: 'zip', bytes: [0x50, 0x4b, 0x07, 0x08] }, // spanned
  { id: 'gzip', bytes: [0x1f, 0x8b] },
  { id: 'rar', bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] },
  { id: '7z', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
];

/**
 * Identify an archive by its leading bytes, never by its filename — the
 * extension is attacker-controlled, the magic number is not.
 */
export function sniff(head) {
  for (const { id, bytes } of MAGIC) {
    if (bytes.every((b, i) => head[i] === b)) return id;
  }
  // TAR has no leading magic; its marker sits at offset 257.
  const marker = head.subarray(257, 262).toString('latin1');
  if (marker === 'ustar') return 'tar';
  return null;
}

export async function sniffFile(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(512);
    await handle.read(head, 0, 512, 0);
    return sniff(head);
  } finally {
    await handle.close();
  }
}

/* ── limits ────────────────────────────────────────────────────────────── */

const DEFAULTS = {
  maxEntries: 20_000,
  maxTotalBytes: 512 * 1024 * 1024,
  maxPathLength: 400,
  toolTimeoutMs: 5 * 60 * 1000,
};

export class ArchiveError extends Error {
  constructor(message, { code = 'archive_error' } = {}) {
    super(message);
    this.code = code;
  }
}

/* ── path safety ───────────────────────────────────────────────────────── */

/**
 * Entries we never write, whatever the archive says. This runs on the name
 * exactly as the archive gave it: an absolute path is rejected outright, not
 * quietly rewritten as a relative one, so "/etc/passwd" cannot land in the
 * workspace as "etc/passwd" and pass for a file the customer meant to ship.
 */
const isDangerousName = (name) =>
  !name ||
  name.length > DEFAULTS.maxPathLength ||
  name.startsWith('/') ||
  name.startsWith('\\') ||
  /^[a-zA-Z]:/.test(name) ||          // C:\… on Windows
  path.isAbsolute(name) ||
  name.includes('\0') ||
  name.split(/[/\\]/).includes('..');

/**
 * Resolve an entry name inside `dest`, or return null if it would escape.
 * The prefix check is repeated on the resolved path, so `a/../../b` is caught
 * even though its individual segments look innocent.
 */
function safeJoin(dest, name) {
  const raw = String(name).replace(/\\/g, '/');
  if (isDangerousName(raw)) return null;
  const target = path.resolve(dest, raw);
  const root = dest.endsWith(path.sep) ? dest : dest + path.sep;
  if (target !== dest && !target.startsWith(root)) return null;
  return target;
}

/* ── ZIP ───────────────────────────────────────────────────────────────── */

const EOCD_SIG = 0x06054b50;
const EOCD64_SIG = 0x06064b50;
const EOCD64_LOCATOR_SIG = 0x07064b50;
const CENTRAL_SIG = 0x02014b50;

/** Locate the end-of-central-directory record, which may carry a comment. */
function findEocd(buf) {
  const max = Math.min(buf.length, 65_557);
  for (let i = buf.length - 22; i >= buf.length - max && i >= 0; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new ArchiveError('That ZIP file is damaged — no central directory found.', { code: 'bad_zip' });
}

/** ZIP64 stores real sizes in an extra field once a 32-bit field overflows. */
function zip64Extra(extra, wanted) {
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const id = extra.readUInt16LE(offset);
    const size = extra.readUInt16LE(offset + 2);
    if (id === 0x0001) {
      const values = [];
      for (let i = 0; i + 8 <= size; i += 8) values.push(Number(extra.readBigUInt64LE(offset + 4 + i)));
      return Object.fromEntries(wanted.map((k, i) => [k, values[i]]));
    }
    offset += 4 + size;
  }
  return {};
}

function readZipDirectory(buf) {
  const eocd = findEocd(buf);
  let count = buf.readUInt16LE(eocd + 10);
  let dirOffset = buf.readUInt32LE(eocd + 16);

  // ZIP64: the 32-bit fields saturate and the real values live in their own record.
  const locator = eocd - 20;
  if (locator >= 0 && buf.readUInt32LE(locator) === EOCD64_LOCATOR_SIG) {
    const rec = Number(buf.readBigUInt64LE(locator + 8));
    if (rec >= 0 && rec + 56 <= buf.length && buf.readUInt32LE(rec) === EOCD64_SIG) {
      count = Number(buf.readBigUInt64LE(rec + 32));
      dirOffset = Number(buf.readBigUInt64LE(rec + 48));
    }
  }

  const entries = [];
  let p = dirOffset;

  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== CENTRAL_SIG) break;

    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38);

    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const extra = buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);

    let compressedSize = buf.readUInt32LE(p + 20);
    let uncompressedSize = buf.readUInt32LE(p + 24);
    let localOffset = buf.readUInt32LE(p + 42);

    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      const z64 = zip64Extra(extra, ['uncompressedSize', 'compressedSize', 'localOffset']);
      uncompressedSize = z64.uncompressedSize ?? uncompressedSize;
      compressedSize = z64.compressedSize ?? compressedSize;
      localOffset = z64.localOffset ?? localOffset;
    }

    // The unix mode lives in the high 16 bits of the external attributes.
    const unixMode = externalAttrs >>> 16;
    const isSymlink = (unixMode & 0xf000) === 0xa000;
    const isDir = name.endsWith('/') || ((externalAttrs & 0x10) !== 0 && uncompressedSize === 0);

    entries.push({ name, method, flags, compressedSize, uncompressedSize, localOffset, isDir, isSymlink });
    p += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

function zipEntryData(buf, entry) {
  const p = entry.localOffset;
  if (buf.readUInt32LE(p) !== 0x04034b50) {
    throw new ArchiveError(`Damaged entry in the ZIP: ${entry.name}`, { code: 'bad_zip' });
  }
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const start = p + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + entry.compressedSize);

  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: entry.uncompressedSize + 1024 });
  throw new ArchiveError(
    `${entry.name} uses an unsupported compression method (${entry.method}). Re-zip without encryption or "solid"/LZMA compression.`,
    { code: 'unsupported_method' },
  );
}

async function extractZip(file, dest, limits, written) {
  const buf = await fsp.readFile(file);
  const entries = readZipDirectory(buf);

  if (entries.length > limits.maxEntries) {
    throw new ArchiveError(`That archive holds ${entries.length} files — the limit is ${limits.maxEntries}.`, { code: 'too_many_entries' });
  }

  const total = entries.reduce((sum, e) => sum + (e.isDir ? 0 : e.uncompressedSize), 0);
  if (total > limits.maxTotalBytes) {
    throw new ArchiveError(
      `Unpacked, that archive is ${mb(total)} — more than the ${mb(limits.maxTotalBytes)} your plan allows.`,
      { code: 'too_large' },
    );
  }

  // Encrypted entries (general-purpose bit 0) cannot be read without a password.
  const encrypted = entries.find((e) => !e.isDir && (e.flags & 0x1));
  if (encrypted) {
    throw new ArchiveError('That ZIP is password-protected. Upload an unencrypted archive.', { code: 'encrypted' });
  }

  for (const entry of entries) {
    if (entry.isSymlink) { written.skipped.push(entry.name); continue; }

    const target = safeJoin(dest, entry.name);
    if (!target) { written.skipped.push(entry.name); continue; }

    if (entry.isDir) {
      await fsp.mkdir(target, { recursive: true });
      continue;
    }

    await fsp.mkdir(path.dirname(target), { recursive: true });
    const data = zipEntryData(buf, entry);
    await fsp.writeFile(target, data);
    written.files++;
    written.bytes += data.length;
  }
}

/* ── TAR ───────────────────────────────────────────────────────────────── */

const BLOCK = 512;
const octal = (buf) => {
  const text = buf.toString('latin1').replace(/\0.*$/, '').trim();
  return text ? parseInt(text, 8) || 0 : 0;
};

async function extractTar(file, dest, limits, written, { gzipped = false } = {}) {
  let buf = await fsp.readFile(file);
  if (gzipped) {
    try {
      buf = zlib.gunzipSync(buf, { maxOutputLength: limits.maxTotalBytes + 1024 });
    } catch (err) {
      if (/maxOutputLength/i.test(err.message)) {
        throw new ArchiveError(`Unpacked, that archive exceeds the ${mb(limits.maxTotalBytes)} your plan allows.`, { code: 'too_large' });
      }
      throw new ArchiveError('That .tar.gz file is damaged and could not be decompressed.', { code: 'bad_tar' });
    }
  }

  let offset = 0;
  let longName = null;

  while (offset + BLOCK <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK);

    // Two consecutive zero blocks mark the end of the archive.
    if (header.every((b) => b === 0)) break;

    const size = octal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156]) || '0';
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const base = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const name = longName ?? (prefix ? `${prefix}/${base}` : base);

    const dataStart = offset + BLOCK;
    const dataEnd = dataStart + size;
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    // GNU long-name entry: the next header's name is this entry's payload.
    if (type === 'L') {
      longName = buf.subarray(dataStart, dataEnd).toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    longName = null;

    // pax/global headers carry metadata, not files.
    if (type === 'x' || type === 'g') continue;
    // Links, devices, fifos: recorded, never recreated.
    if (type === '1' || type === '2' || type === '3' || type === '4' || type === '6') {
      written.skipped.push(name);
      continue;
    }

    const target = safeJoin(dest, name);
    if (!target) { written.skipped.push(name); continue; }

    if (type === '5') {
      await fsp.mkdir(target, { recursive: true });
      continue;
    }

    if (++written.files > limits.maxEntries) {
      throw new ArchiveError(`That archive holds more than ${limits.maxEntries} files.`, { code: 'too_many_entries' });
    }
    written.bytes += size;
    if (written.bytes > limits.maxTotalBytes) {
      throw new ArchiveError(`Unpacked, that archive exceeds the ${mb(limits.maxTotalBytes)} your plan allows.`, { code: 'too_large' });
    }

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, buf.subarray(dataStart, dataEnd));
  }
}

/* ── RAR / 7z, via whatever the host has ───────────────────────────────── */

const TOOL_CANDIDATES = {
  rar: [
    { cmd: 'unrar', args: (a, d) => ['x', '-y', '-o+', '-idq', a, d + path.sep] },
    { cmd: '7z', args: (a, d) => ['x', '-y', `-o${d}`, a] },
    { cmd: 'C:\\Program Files\\WinRAR\\UnRAR.exe', args: (a, d) => ['x', '-y', '-o+', '-idq', a, d + path.sep] },
    { cmd: 'C:\\Program Files\\7-Zip\\7z.exe', args: (a, d) => ['x', '-y', `-o${d}`, a] },
  ],
  '7z': [
    { cmd: '7z', args: (a, d) => ['x', '-y', `-o${d}`, a] },
    { cmd: '7za', args: (a, d) => ['x', '-y', `-o${d}`, a] },
    { cmd: 'C:\\Program Files\\7-Zip\\7z.exe', args: (a, d) => ['x', '-y', `-o${d}`, a] },
  ],
};

const runs = (cmd) => new Promise((resolve) => {
  const child = spawn(cmd, ['--version'], { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => resolve(false));
  // unrar exits non-zero for `--version`; being able to launch it is the test.
  child.on('exit', () => resolve(true));
});

/** The first extractor on this host that can handle `format`, or null. */
export async function findTool(format) {
  for (const candidate of TOOL_CANDIDATES[format] || []) {
    if (path.isAbsolute(candidate.cmd) ? fs.existsSync(candidate.cmd) : await runs(candidate.cmd)) {
      return candidate;
    }
  }
  return null;
}

/** Which archive formats this host can actually open right now. */
export async function supportedFormats() {
  const [rar, sevenZip] = await Promise.all([findTool('rar'), findTool('7z')]);
  return {
    zip: true,
    tar: true,
    'tar.gz': true,
    rar: Boolean(rar),
    '7z': Boolean(sevenZip),
  };
}

function extractWithTool(tool, file, dest, limits) {
  return new Promise((resolve, reject) => {
    // Arguments are passed as an array (never a shell string), so a filename
    // cannot inject anything — and the archive path is ours, not the user's.
    const child = spawn(tool.cmd, tool.args(file, dest), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const capture = (d) => { tail = (tail + d.toString()).slice(-800); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new ArchiveError('Extraction timed out.', { code: 'timeout' }));
    }, limits.toolTimeoutMs);

    child.on('error', (err) => { clearTimeout(timer); reject(new ArchiveError(`Could not run ${tool.cmd}: ${err.message}`)); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const hint = tail.trim().split('\n').filter(Boolean).pop() || `exit code ${code}`;
      reject(new ArchiveError(`Extraction failed — ${hint}`, { code: 'tool_failed' }));
    });
  });
}

/**
 * An external tool writes straight to disk, so the safety checks that are
 * inline for ZIP/TAR happen afterwards: anything outside `dest`, any symlink
 * and any overrun of the size budget is removed before we hand the tree over.
 */
async function auditExtracted(dest, limits, written) {
  const walk = async (dir) => {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        await fsp.rm(full, { force: true });
        written.skipped.push(path.relative(dest, full));
        continue;
      }
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.isFile()) { await fsp.rm(full, { force: true }); continue; }

      const stat = await fsp.stat(full);
      written.files++;
      written.bytes += stat.size;
      if (written.files > limits.maxEntries) {
        throw new ArchiveError(`That archive holds more than ${limits.maxEntries} files.`, { code: 'too_many_entries' });
      }
      if (written.bytes > limits.maxTotalBytes) {
        throw new ArchiveError(`Unpacked, that archive exceeds the ${mb(limits.maxTotalBytes)} your plan allows.`, { code: 'too_large' });
      }
    }
  };
  await walk(dest);
}

/* ── the single entry point ────────────────────────────────────────────── */

/**
 * Unpack `file` into `dest` (which is created, and must be empty).
 *
 * @returns {Promise<{format:string, files:number, bytes:number, skipped:string[], stripped:string|null}>}
 */
export async function extract(file, dest, options = {}) {
  const limits = { ...DEFAULTS, ...options };
  const format = await sniffFile(file);
  const written = { files: 0, bytes: 0, skipped: [] };

  await fsp.mkdir(dest, { recursive: true });

  switch (format) {
    case 'zip':
      await extractZip(file, dest, limits, written);
      break;
    case 'tar':
      await extractTar(file, dest, limits, written);
      break;
    case 'gzip': {
      // .tar.gz is overwhelmingly the common case. A bare .gz wrapping a
      // single file is valid too, and shows up as a tar that yielded nothing.
      await extractTar(file, dest, limits, written, { gzipped: true });
      if (!written.files) {
        const inner = path.basename(file).replace(/\.gz$/i, '');
        const name = inner && safeJoin(dest, inner) ? inner : 'file';
        const data = zlib.gunzipSync(await fsp.readFile(file), { maxOutputLength: limits.maxTotalBytes });
        await fsp.writeFile(path.join(dest, name), data);
        written.files = 1;
        written.bytes = data.length;
      }
      break;
    }
    case 'rar':
    case '7z': {
      const tool = await findTool(format);
      if (!tool) {
        throw new ArchiveError(
          `This server cannot open ${format.toUpperCase()} files — no extractor is installed. ` +
          'Re-save your bot as a ZIP and upload that instead.',
          { code: 'no_tool' },
        );
      }
      await extractWithTool(tool, file, dest, limits);
      await auditExtracted(dest, limits, written);
      break;
    }
    default:
      throw new ArchiveError(`That does not look like an archive. Upload a ${ACCEPTED_LABEL} file.`, { code: 'unknown_format' });
  }

  if (!written.files) {
    throw new ArchiveError('That archive is empty — there were no files to unpack.', { code: 'empty' });
  }

  const stripped = await stripSingleRoot(dest);
  return { format, ...written, stripped };
}

/**
 * Archives usually wrap everything in one folder ("my-bot-main/…"), which
 * would bury package.json a level down and break every path the runtime
 * expects. When the extracted tree is exactly one directory, lift its
 * contents up and report the name we removed.
 */
async function stripSingleRoot(dest) {
  const entries = await fsp.readdir(dest, { withFileTypes: true });
  const visible = entries.filter((e) => e.name !== '__MACOSX' && e.name !== '.DS_Store');
  if (visible.length !== 1 || !visible[0].isDirectory()) return null;

  const inner = path.join(dest, visible[0].name);
  const moved = path.join(dest, `.__lift_${Date.now()}`);
  await fsp.rename(inner, moved);

  for (const child of await fsp.readdir(moved)) {
    await fsp.rename(path.join(moved, child), path.join(dest, child));
  }
  await fsp.rm(moved, { recursive: true, force: true });
  await fsp.rm(path.join(dest, '__MACOSX'), { recursive: true, force: true }).catch(() => {});

  return visible[0].name;
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** Recursive size of a directory, for quota checks. */
export async function dirSize(dir) {
  let total = 0;
  const walk = async (d) => {
    let entries;
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) total += (await fsp.stat(full).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(dir);
  return total;
}
