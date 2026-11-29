import { Router } from 'express';
import authRoutes from './auth.routes.js';
import botRoutes from './bots.routes.js';
import billingRoutes from './billing.routes.js';
import adminRoutes from './admin.routes.js';
import metaRoutes from './meta.routes.js';
import hookRoutes from './hooks.routes.js';
import config from '../config.js';

const api = Router();

api.use('/auth', authRoutes);
api.use('/bots', botRoutes);
if (!config.privateMode) {
  api.use('/billing', billingRoutes);
  api.use('/admin', adminRoutes);
}
// Unauthenticated by design: each hook proves itself with an HMAC signature.
api.use('/hooks', hookRoutes);
api.use('/', metaRoutes);

export default api;
