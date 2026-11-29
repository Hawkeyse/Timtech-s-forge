/** Errors we intend to show the user. Anything else becomes a 500. */
export class AppError extends Error {
  constructor(status, message, code = 'error', details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

export const badRequest = (m, d) => new AppError(400, m, 'bad_request', d);
export const unauthorized = (m = 'Please sign in to continue.') => new AppError(401, m, 'unauthorized');
export const forbidden = (m = 'You do not have access to that.') => new AppError(403, m, 'forbidden');
export const notFound = (m = 'Not found.') => new AppError(404, m, 'not_found');
export const conflict = (m, d) => new AppError(409, m, 'conflict', d);
export const tooMany = (m = 'Slow down a little.') => new AppError(429, m, 'rate_limited');
export const payment = (m, d) => new AppError(402, m, 'payment_required', d);

/** Wraps an async route so rejections reach the error middleware. */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
