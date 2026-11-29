import { one, run } from '../db/index.js';
import { verifyToken } from '../lib/jwt.js';
import { unauthorized, forbidden } from '../lib/errors.js';
import { publicUser } from '../services/auth.service.js';
import config from '../config.js';

/** Attaches req.user when a valid bearer token is present. */
export function authenticate(req, _res, next) {
  const header = req.get('authorization') || '';
  const raw = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
  if (!raw) return next(unauthorized());

  const claims = verifyToken(raw);
  if (!claims) return next(unauthorized('Your session expired. Please sign in again.'));

  const user = one(`SELECT * FROM users WHERE id = ?`, claims.sub);
  if (!user) return next(unauthorized('Your session expired. Please sign in again.'));
  if (config.privateMode && (
    user.role !== 'admin' || user.email !== config.admin.email.trim().toLowerCase()
  )) return next(unauthorized());
  if (user.status === 'suspended') return next(forbidden('This account is suspended.'));

  req.user = publicUser(user);
  next();
}

export const requireAdmin = (req, _res, next) =>
  req.user?.role === 'admin' ? next() : next(forbidden('Admins only.'));

/** Write an audit row. Cheap, and invaluable the day something goes wrong. */
export const audit = (action, targetFn = () => null) => (req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    run(
      `INSERT INTO audit_log (user_id, action, target, meta, ip, created_at) VALUES (?,?,?,?,?,?)`,
      req.user?.id || null, action, targetFn(req), null,
      req.ip, Date.now(),
    );
  });
  next();
};
