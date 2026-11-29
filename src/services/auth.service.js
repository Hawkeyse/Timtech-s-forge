import { one, run } from '../db/index.js';
import { id as newId } from '../lib/ids.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { signToken } from '../lib/jwt.js';
import { conflict, unauthorized, forbidden } from '../lib/errors.js';
import { USER_AVATAR_IDS, DEFAULT_USER_AVATAR, isUserAvatar } from '../avatars.js';
import config from '../config.js';

export const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  status: u.status,
  avatar: isUserAvatar(u.avatar_icon) ? u.avatar_icon : DEFAULT_USER_AVATAR,
  phone: u.phone,
  created_at: u.created_at,
});

export async function register({ email, password, name, phone }) {
  const normalised = email.trim().toLowerCase();
  if (one(`SELECT 1 AS x FROM users WHERE email = ?`, normalised)) {
    throw conflict('That email already has an account. Try signing in instead.');
  }

  const user = {
    id: newId('usr'),
    email: normalised,
    name: name.trim(),
    password_hash: await hashPassword(password),
    role: 'user',
    status: 'active',
    avatar_icon: USER_AVATAR_IDS[Math.floor(Math.random() * USER_AVATAR_IDS.length)],
    phone: phone?.trim() || null,
    created_at: Date.now(),
  };

  run(
    `INSERT INTO users (id, email, name, password_hash, role, status, avatar_icon, phone, created_at)
     VALUES (@id, @email, @name, @password_hash, @role, @status, @avatar_icon, @phone, @created_at)`,
    user,
  );

  run(
    `INSERT INTO notifications (id, user_id, icon, title, body, created_at) VALUES (?,?,?,?,?,?)`,
    newId('ntf'), user.id, 'sparkle', 'Welcome to TimTech',
    'Pick a plan, point us at your Git repository, and your bot is online in about a minute.', Date.now(),
  );

  return { user: publicUser(user), token: signToken(user) };
}

export async function login({ email, password }) {
  const user = one(`SELECT * FROM users WHERE email = ?`, email.trim().toLowerCase());
  // Same message either way — never confirm which emails exist.
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw unauthorized('Email or password is incorrect.');
  }
  if (config.privateMode && (
    user.role !== 'admin' || user.email !== config.admin.email.trim().toLowerCase()
  )) {
    throw unauthorized('Email or password is incorrect.');
  }
  if (user.status === 'suspended') {
    throw forbidden('This account is suspended. Contact support and we will sort it out.');
  }

  run(`UPDATE users SET last_login_at = ? WHERE id = ?`, Date.now(), user.id);
  return { user: publicUser(user), token: signToken(user) };
}

export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = one(`SELECT * FROM users WHERE id = ?`, userId);
  if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
    throw unauthorized('Your current password is incorrect.');
  }
  run(`UPDATE users SET password_hash = ? WHERE id = ?`, await hashPassword(newPassword), userId);
  return { ok: true };
}

export function updateProfile(userId, { name, phone, avatar }) {
  const user = one(`SELECT * FROM users WHERE id = ?`, userId);
  run(
    `UPDATE users SET name = ?, phone = ?, avatar_icon = ? WHERE id = ?`,
    name?.trim() || user.name,
    phone === undefined ? user.phone : (phone?.trim() || null),
    isUserAvatar(avatar) ? avatar : user.avatar_icon,
    userId,
  );
  return publicUser(one(`SELECT * FROM users WHERE id = ?`, userId));
}
