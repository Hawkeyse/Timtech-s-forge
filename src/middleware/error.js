import { AppError } from '../lib/errors.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('http');

export const notFoundHandler = (req, res, next) =>
  req.path.startsWith('/api/')
    ? res.status(404).json({ error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` } })
    : next();

// eslint-disable-next-line no-unused-vars -- express identifies error handlers by arity
export function errorHandler(err, req, res, _next) {
  const known = err instanceof AppError;
  const status = known ? err.status : 500;

  if (!known) log.error(`${req.method} ${req.path} — ${err.message}`, err.stack);

  res.status(status).json({
    error: {
      code: known ? err.code : 'server_error',
      message: known ? err.message : 'Something broke on our side. We are on it.',
      ...(known && err.details ? { details: err.details } : {}),
    },
  });
}
