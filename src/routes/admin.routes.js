import { Router } from 'express';
import { z } from 'zod';
import { one, all, run } from '../db/index.js';
import { validate } from '../lib/validate.js';
import { wrap, notFound } from '../lib/errors.js';
import { formatCedis } from '../lib/money.js';
import { authenticate, requireAdmin, audit } from '../middleware/auth.js';
import supervisor from '../runtime/supervisor.js';
import * as bots from '../services/bot.service.js';
import { accountSummary, settleInvoice } from '../services/billing.service.js';
import { getPlan } from '../plans.js';

const router = Router();
router.use(authenticate, requireAdmin);

/** The numbers you actually want on a Monday morning. */
router.get('/stats', (_req, res) => {
  const day = 86_400_000;
  const now = Date.now();
  const paid = `status = 'paid'`;

  const revenueSince = (since) =>
    one(`SELECT COALESCE(SUM(amount), 0) AS total FROM invoices WHERE ${paid} AND paid_at > ?`, since).total;

  res.json({
    users: {
      total: one(`SELECT COUNT(*) AS n FROM users`).n,
      new7d: one(`SELECT COUNT(*) AS n FROM users WHERE created_at > ?`, now - 7 * day).n,
      suspended: one(`SELECT COUNT(*) AS n FROM users WHERE status = 'suspended'`).n,
    },
    bots: {
      total: one(`SELECT COUNT(*) AS n FROM bots`).n,
      running: supervisor.procs.size,
      unhealthy: one(`SELECT COUNT(*) AS n FROM bots WHERE status IN ('crashed','failed')`).n,
    },
    revenue: {
      today: revenueSince(now - day),
      week: revenueSince(now - 7 * day),
      month: revenueSince(now - 30 * day),
      allTime: one(`SELECT COALESCE(SUM(amount), 0) AS total FROM invoices WHERE ${paid}`).total,
      display: {
        month: formatCedis(revenueSince(now - 30 * day)),
        allTime: formatCedis(one(`SELECT COALESCE(SUM(amount),0) AS total FROM invoices WHERE ${paid}`).total),
      },
    },
    subscriptions: all(
      `SELECT plan_id, COUNT(*) AS n FROM subscriptions WHERE status = 'active' GROUP BY plan_id`,
    ).map((r) => ({ ...r, plan: getPlan(r.plan_id)?.name || r.plan_id, icon: getPlan(r.plan_id)?.icon || 'layers' })),
    runtime: { driver: supervisor.driver.id, isolation: supervisor.driver.isolation },
  });
});

router.get('/users', (req, res) => {
  const q = `%${(req.query.q || '').toString().trim()}%`;
  const rows = all(
    `SELECT id, email, name, role, status, avatar_icon, created_at, last_login_at
       FROM users
      WHERE email LIKE ? OR name LIKE ?
      ORDER BY created_at DESC LIMIT 200`,
    q, q,
  );
  res.json({
    users: rows.map((u) => ({
      ...u,
      avatar: u.avatar_icon,
      account: accountSummary(u.id),
      bots: one(`SELECT COUNT(*) AS n FROM bots WHERE user_id = ?`, u.id).n,
      spend: formatCedis(one(`SELECT COALESCE(SUM(amount),0) AS t FROM invoices WHERE user_id = ? AND status='paid'`, u.id).t),
    })),
  });
});

router.post('/users/:id/status', validate(z.object({ status: z.enum(['active', 'suspended']) })),
  audit('admin.user.status', (r) => r.params.id), wrap(async (req, res) => {
    const user = one(`SELECT id FROM users WHERE id = ?`, req.params.id);
    if (!user) throw notFound('User not found.');

    run(`UPDATE users SET status = ? WHERE id = ?`, req.body.status, user.id);

    if (req.body.status === 'suspended') {
      for (const bot of all(`SELECT id FROM bots WHERE user_id = ?`, user.id)) {
        await supervisor.stop(bot.id, { reason: 'account suspended' }).catch(() => {});
      }
    }
    res.json({ ok: true, status: req.body.status });
  }));

/**
 * Grant a plan without a payment — for support fixes and comps. Plans belong
 * to a bot, so this names the bot; with none given it takes the account's
 * oldest, which is what "give this customer their plan back" usually means.
 */
router.post('/users/:id/grant', validate(z.object({
  planId: z.string(),
  botId: z.string().optional(),
  cycle: z.enum(['monthly', 'biannual', 'yearly']).default('monthly'),
})), audit('admin.user.grant', (r) => r.params.id), (req, res) => {
  const user = one(`SELECT id FROM users WHERE id = ?`, req.params.id);
  if (!user) throw notFound('User not found.');
  const plan = getPlan(req.body.planId);
  if (!plan) throw notFound('Plan not found.');

  const bot = req.body.botId
    ? one(`SELECT id FROM bots WHERE id = ? AND user_id = ?`, req.body.botId, user.id)
    : one(`SELECT id FROM bots WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`, user.id);
  if (!bot) throw notFound('That user has no bot to put a plan on.');

  const invoiceId = `inv_grant${Math.random().toString(36).slice(2, 10)}`;
  run(
    `INSERT INTO invoices (id, user_id, bot_id, plan_id, cycle, amount, currency, status, provider, created_at)
     VALUES (?,?,?,?,?,?,'GHS','pending','manual',?)`,
    invoiceId, user.id, bot.id, plan.id, req.body.cycle, 0, Date.now(),
  );
  res.json(settleInvoice(invoiceId));
});

router.get('/bots', (_req, res) => {
  const rows = all(
    `SELECT b.*, u.email AS owner_email, u.name AS owner_name
       FROM bots b JOIN users u ON u.id = b.user_id
      ORDER BY b.updated_at DESC LIMIT 200`,
  );
  res.json({ bots: rows.map((b) => ({ ...bots.present(b), owner: { email: b.owner_email, name: b.owner_name } })) });
});

router.get('/invoices', (_req, res) => {
  const rows = all(
    `SELECT i.*, u.email FROM invoices i JOIN users u ON u.id = i.user_id
      ORDER BY i.created_at DESC LIMIT 200`,
  );
  res.json({ invoices: rows.map((i) => ({ ...i, amountDisplay: formatCedis(i.amount) })) });
});

router.get('/audit', (_req, res) => {
  res.json({
    entries: all(
      `SELECT a.*, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.id DESC LIMIT 200`,
    ),
  });
});

export default router;
