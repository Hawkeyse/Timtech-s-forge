const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const ICONS = { debug: '🐛', info: '•', warn: '⚠️', error: '💥' };
const COLORS = { debug: '\x1b[90m', info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };
const RESET = '\x1b[0m';

const threshold = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

function emit(level, scope, msg, extra) {
  if (LEVELS[level] < threshold) return;
  const time = new Date().toISOString().slice(11, 19);
  const line = `${COLORS[level]}${ICONS[level]} ${time} ${scope.padEnd(10)}${RESET} ${msg}`;
  const stream = level === 'error' || level === 'warn' ? console.error : console.log;
  extra === undefined ? stream(line) : stream(line, extra);
}

export const createLogger = (scope) => ({
  debug: (m, e) => emit('debug', scope, m, e),
  info: (m, e) => emit('info', scope, m, e),
  warn: (m, e) => emit('warn', scope, m, e),
  error: (m, e) => emit('error', scope, m, e),
});

export default createLogger('timtech');
