import crypto from 'node:crypto';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Short, URL-safe, sortable-ish id with a type prefix: `bot_k3f9x2ab`. */
export function id(prefix, length = 12) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return prefix ? `${prefix}_${out}` : out;
}

export const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const now = () => Date.now();
