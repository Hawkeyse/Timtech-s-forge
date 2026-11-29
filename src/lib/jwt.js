import jwt from 'jsonwebtoken';
import config from '../config.js';

export const signToken = (user) =>
  jwt.sign({ sub: user.id, email: user.email, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtTtl,
    issuer: 'timtech',
  });

export function verifyToken(raw) {
  try {
    return jwt.verify(raw, config.jwtSecret, { issuer: 'timtech' });
  } catch {
    return null;
  }
}
