import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../lib/validate.js';
import { USER_AVATAR_IDS } from '../avatars.js';
import { forbidden, wrap } from '../lib/errors.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { authenticate, audit } from '../middleware/auth.js';
import * as auth from '../services/auth.service.js';
import { accountSummary } from '../services/billing.service.js';
import config from '../config.js';

const router = Router();

const password = z.string().min(8, 'Use at least 8 characters for your password.').max(200);
const email = z.string().email('That email address does not look right.').max(200);

const registerSchema = z.object({
  name: z.string().min(2, 'Tell us your name.').max(80),
  email,
  password,
  phone: z.string().max(30).optional(),
});

const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password.') });

// Brute-force protection on the two endpoints that matter.
const authLimit = rateLimit({
  windowMs: 10 * 60_000,
  max: 12,
  key: (req) => `${req.ip}:${req.body?.email || ''}`,
  message: 'Too many attempts. Give it ten minutes, then try again.',
});

router.post('/register', authLimit, (_req, _res, next) => {
  if (config.privateMode) return next(forbidden('Registration is disabled on this personal instance.'));
  next();
}, validate(registerSchema), audit('auth.register'), wrap(async (req, res) => {
  res.status(201).json(await auth.register(req.body));
}));

router.post('/login', authLimit, validate(loginSchema), audit('auth.login'), wrap(async (req, res) => {
  res.json(await auth.login(req.body));
}));

router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user, account: accountSummary(req.user.id) });
});

router.patch('/me', authenticate, validate(z.object({
  name: z.string().min(2).max(80).optional(),
  phone: z.string().max(30).nullable().optional(),
  avatar: z.enum(USER_AVATAR_IDS).optional(),
})), audit('auth.profile'), (req, res) => {
  res.json({ user: auth.updateProfile(req.user.id, req.body) });
});

router.post('/password', authenticate, validate(z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: password,
})), audit('auth.password'), wrap(async (req, res) => {
  res.json(await auth.changePassword(req.user.id, req.body));
}));

export default router;
