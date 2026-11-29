/**
 * Runtime catalogue.
 *
 * A runtime is only offered if the host can actually run it, so this file
 * pairs each one with the command that proves it exists. Listing Rust in a
 * dropdown on a box with no `cargo` would be a lie the customer only
 * discovers after paying, so `detect()` probes once at boot and the API
 * reports what it found.
 *
 * Each runtime declares:
 *   probe          argv that exits 0 and prints a version
 *   versions       the versions we are willing to name (informational —
 *                  the host has whatever it has)
 *   entryDefaults  likely entry files, in the order we would guess them
 *   manifest       the dependency file, if the runtime has one
 *   install        how to install those dependencies
 *   start          the default start command, in terms of ${STARTUP_FILE}
 */

const NODE_START = 'node ${STARTUP_FILE}';

export const RUNTIMES = [
  {
    id: 'node',
    label: 'Node.js',
    icon: 'code',
    probe: ['node', '--version'],
    versions: ['24', '22', '20'],
    entryDefaults: ['index.js', 'bot.js', 'main.js', 'app.js', 'src/index.js'],
    manifest: 'package.json',
    manifestKind: 'npm',
    install: 'npm install --omit=dev --no-audit --no-fund',
    start: NODE_START,
    // A package.json with a start script is the more usual entry point.
    preferScript: 'npm start',
  },
  {
    id: 'python',
    label: 'Python',
    icon: 'code',
    probe: ['python', '--version'],
    altProbe: ['python3', '--version'],
    versions: ['3.13', '3.12', '3.11'],
    entryDefaults: ['main.py', 'bot.py', 'app.py', 'index.py', 'run.py'],
    manifest: 'requirements.txt',
    manifestKind: 'pip',
    install: 'pip install --no-cache-dir -r requirements.txt',
    start: 'python ${STARTUP_FILE}',
  },
  {
    id: 'bun',
    label: 'Bun',
    icon: 'speed',
    probe: ['bun', '--version'],
    versions: ['1'],
    entryDefaults: ['index.ts', 'index.js', 'main.ts', 'src/index.ts'],
    manifest: 'package.json',
    manifestKind: 'npm',
    install: 'bun install --production',
    start: 'bun run ${STARTUP_FILE}',
  },
  {
    id: 'nodemon',
    label: 'Nodemon',
    icon: 'restart',
    probe: ['nodemon', '--version'],
    versions: ['3'],
    entryDefaults: ['index.js', 'bot.js', 'main.js'],
    manifest: 'package.json',
    manifestKind: 'npm',
    install: 'npm install --no-audit --no-fund',
    start: 'nodemon --exitcrash ${STARTUP_FILE}',
  },
  {
    id: 'go',
    label: 'Go',
    icon: 'speed',
    probe: ['go', 'version'],
    versions: ['1.23', '1.22'],
    entryDefaults: ['main.go', 'cmd/main.go'],
    manifest: 'go.mod',
    manifestKind: 'go',
    install: 'go mod download',
    start: 'go run ${STARTUP_FILE}',
  },
  {
    id: 'java',
    label: 'Java',
    icon: 'code',
    probe: ['java', '-version'],
    versions: ['21', '17'],
    entryDefaults: ['app.jar', 'server.jar', 'bot.jar'],
    manifest: null,
    install: null,
    start: 'java -jar ${STARTUP_FILE}',
  },
  {
    id: 'php',
    label: 'PHP',
    icon: 'code',
    probe: ['php', '--version'],
    versions: ['8.3', '8.2'],
    entryDefaults: ['index.php', 'bot.php'],
    manifest: 'composer.json',
    manifestKind: 'composer',
    install: 'composer install --no-dev --no-interaction',
    start: 'php ${STARTUP_FILE}',
  },
  {
    id: 'rust',
    label: 'Rust',
    icon: 'cpu',
    probe: ['cargo', '--version'],
    versions: ['stable'],
    entryDefaults: ['src/main.rs'],
    manifest: 'Cargo.toml',
    manifestKind: 'cargo',
    install: 'cargo build --release',
    start: 'cargo run --release',
  },
  {
    id: 'lua',
    label: 'Lua (Luvit)',
    icon: 'code',
    probe: ['luvit', '--version'],
    versions: ['2'],
    entryDefaults: ['init.lua', 'main.lua', 'bot.lua'],
    manifest: null,
    install: null,
    start: 'luvit ${STARTUP_FILE}',
  },
];

export const getRuntime = (id) => RUNTIMES.find((r) => r.id === id) || RUNTIMES[0];

export const RUNTIME_IDS = RUNTIMES.map((r) => r.id);

/**
 * Expand a start command template. `${STARTUP_FILE}` is the customer's entry
 * file and `${RUNTIME_VERSION}` the version they picked — the same two names
 * the field's help text promises, so what they type is what runs.
 */
export function expandCommand(template, { entryFile = '', version = '' } = {}) {
  return String(template || '')
    .replaceAll('${STARTUP_FILE}', entryFile)
    .replaceAll('$STARTUP_FILE', entryFile)
    .replaceAll('${RUNTIME_VERSION}', version)
    .replaceAll('$RUNTIME_VERSION', version)
    .trim();
}
