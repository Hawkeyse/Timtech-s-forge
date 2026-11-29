import { Router } from 'express';
import { z } from 'zod';
import config from '../config.js';
import { one, all, run } from '../db/index.js';
import { validate } from '../lib/validate.js';
import { wrap, notFound, badRequest } from '../lib/errors.js';
import { formatCedis } from '../lib/money.js';
import { authenticate, audit } from '../middleware/auth.js';
import * as billing from '../services/billing.service.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('billing');
const router = Router();

/** Public — the landing page renders its pricing table from this. */
router.get('/plans', (_req, res) => res.json(billing.catalogue()));

router.get('/config', (_req, res) => res.json({
  provider: config.paystack.enabled ? 'paystack' : 'mock',
  publicKey: config.paystack.publicKey || null,
  currency: 'GHS',
}));

/**
 * Paystack webhook — the authoritative "this was paid" signal.
 * Mounted before `authenticate`, verified by HMAC signature instead.
 * Needs the raw body, which server.js preserves for this path.
 */
router.post('/webhook', wrap(async (req, res) => {
  if (!billing.verifyWebhookSignature(req.rawBody || '', req.get('x-paystack-signature'))) {
    log.warn('rejected webhook with a bad signature');
    return res.status(401).json({ error: { code: 'bad_signature', message: 'Invalid signature.' } });
  }

  const event = req.body;
  if (event?.event === 'charge.success') {
    const reference = event.data?.reference;
    const invoice = one(`SELECT * FROM invoices WHERE provider_ref = ?`, reference);
    if (invoice && invoice.status !== 'paid') {
      billing.settleInvoice(invoice.id, { providerRef: reference });
      log.info(`webhook settled invoice ${invoice.id}`);
    }
  }
  // Always 200 — a non-2xx makes Paystack retry a webhook we already handled.
  res.json({ received: true });
}));

router.use(authenticate);

/**
 * Billing is per bot, so this is a list of bots and what each one is on —
 * not a single account plan.
 */
router.get('/me', (req, res) => {
  const bots = all(
    `SELECT id, name, icon, platform, status FROM bots WHERE user_id = ? ORDER BY created_at ASC`,
    req.user.id,
  );

  res.json({
    account: billing.accountSummary(req.user.id),
    bots: bots.map((b) => ({ ...b, entitlement: billing.botEntitlement(b.id) })),
    invoices: billing.invoicesOf(req.user.id).map((i) => ({
      ...i,
      amountDisplay: formatCedis(i.amount),
      botName: i.bot_id ? bots.find((b) => b.id === i.bot_id)?.name ?? null : null,
    })),
    trialUsed: billing.hasUsedTrial(req.user.id),
  });
});

router.post('/checkout', validate(z.object({
  planId: z.string().min(1),
  botId: z.string().min(1, 'Which bot is this plan for?'),
  cycle: z.enum(['monthly', 'biannual', 'yearly']).default('monthly'),
})), audit('billing.checkout'), wrap(async (req, res) => {
  const checkout = await billing.createCheckout(req.user, req.body);
  res.status(201).json({ ...checkout, amountDisplay: formatCedis(checkout.amount) });
}));

/**
 * Called when the customer returns from the gateway. We ask Paystack directly
 * rather than believing the browser; with the mock gateway this is what marks
 * the invoice paid.
 */
router.post('/invoices/:id/confirm', audit('billing.confirm', (r) => r.params.id), wrap(async (req, res) => {
  const invoice = one(`SELECT * FROM invoices WHERE id = ? AND user_id = ?`, req.params.id, req.user.id);
  if (!invoice) throw notFound('Invoice not found.');
  if (invoice.status === 'paid') return res.json({ status: 'paid', already: true });

  const verified = await billing.verifyWithProvider(invoice.provider_ref);
  if (!verified.ok) {
    return res.status(202).json({ status: invoice.status, message: 'We have not seen this payment yet. Give it a moment.' });
  }

  const result = billing.settleInvoice(invoice.id, { providerRef: invoice.provider_ref });
  res.json({
    status: 'paid',
    ...result,
    entitlement: result.botId ? billing.botEntitlement(result.botId) : null,
    account: billing.accountSummary(req.user.id),
  });
}));

router.get('/invoices/:id', (req, res) => {
  const invoice = one(`SELECT * FROM invoices WHERE id = ? AND user_id = ?`, req.params.id, req.user.id);
  if (!invoice) throw notFound('Invoice not found.');
  res.json({ invoice: { ...invoice, amountDisplay: formatCedis(invoice.amount) } });
});

/** Auto-renew is a property of one bot's subscription. */
router.post('/auto-renew', validate(z.object({
  botId: z.string().min(1),
  enabled: z.boolean(),
})), audit('billing.autorenew'), (req, res) => {
  const bot = one(`SELECT id FROM bots WHERE id = ? AND user_id = ?`, req.body.botId, req.user.id);
  if (!bot) throw notFound('That bot does not exist.');

  const sub = billing.activeSubscriptionForBot(bot.id);
  if (!sub) throw badRequest('That bot does not have an active plan.');

  run(`UPDATE subscriptions SET auto_renew = ? WHERE id = ?`, Number(req.body.enabled), sub.id);
  res.json({ entitlement: billing.botEntitlement(bot.id) });
});

export default router;
