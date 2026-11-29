import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import config from '../config.js';

/**
 * Bot secrets (tokens, API keys) are AES-256-GCM encrypted at rest, so a
 * stolen database file is not a stolen pile of Discord tokens.
 * Format: v1.<iv>.<tag>.<ciphertext>, all base64url.
 */
const key = crypto.createHash('sha256').update(config.encryptionKey).digest();

export function encrypt(plain) {
  if (plain == null) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(payload) {
  if (!payload) return '';
  const [version, iv, tag, ct] = String(payload).split('.');
  if (version !== 'v1' || !iv || !tag || !ct) return '';
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return ''; // wrong ENCRYPTION_KEY, or tampered row
  }
}

export const hashPassword = (pw) => bcrypt.hash(pw, 11);
export const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash);
export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

/** Constant-time compare that tolerates length differences. */
export function safeEqual(a = '', b = '') {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
