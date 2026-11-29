import { tooMany } from '../lib/errors.js';

/**
 * A small in-memory limiter. Enough for one node; swap for Redis the day
 * TimTech runs on two.
 */
export function rateLimit({ windowMs = 60_000, max = 60, key = (req) => req.ip, message } = {}) {
  const hits = new Map();

  const sweep = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, times] of hits) {
      const kept = times.filter((t) => t > cutoff);
      kept.length ? hits.set(k, kept) : hits.delete(k);
    }
  }, windowMs);
  sweep.unref?.();

  return (req, res, next) => {
    const k = key(req);
    const cutoff = Date.now() - windowMs;
    const times = (hits.get(k) || []).filter((t) => t > cutoff);
    times.push(Date.now());
    hits.set(k, times);

    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - times.length)));

    if (times.length > max) return next(tooMany(message));
    next();
  };
}
