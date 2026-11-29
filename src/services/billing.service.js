import crypto from 'node:crypto';
import config from '../config.js';
import { one, all, run, tx } from '../db/index.js';
import { id as newId } from '../lib/ids.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { addMonths, addDays, formatCedis } from '../lib/money.js';
import { createLogger } from '../lib/logger.js';
import { PLANS, CYCLES, getPlan, savingsOf, NO_PLAN_LIMITS } from '../plans.js';
import { canPickBotAvatar } from '../avatars.js';
import { currencies, BASE } from '../currency.js';

const log = createLogger('billing');

const PERSONAL_PLAN = {
  id: 'personal',
  name: 'Personal',
  icon: 'bot',
  tier: 0,
  kind: 'personal',
  limits: { ramMb: 512, cpu: 1, diskMb: 1024, backups: false, priority: false },
};

// ── plan catalogue for the client ──────────────────────────────────────────

export function catalogue() {
  return {
    // Prices travel as pesewas plus a rate table; the client converts for
    // display only. Nothing is ever charged in anything but the base currency.
    base: BASE,
    settlementNote: `Billed in ${BASE}. Other currencies are indicative.`,
    currencies: currencies(),
    cycles: Object.values(CYCLES),
    plans: PLANS.map((p) => ({
      ...p,
      savings: Object.fromEntries(
        Object.keys(CYCLES).map((c) => [c, savingsOf(p, c)]),
      ),
    })),
  };
}

// ── subscription state ─────────────────────────────────────────────────────

/**
 * Billing is per bot: one subscription covers exactly one bot, so a customer
 * with three bots holds three subscriptions and pays for each at the size that
 * bot actually needs.
 */
export function activeSubscriptionForBot(botId) {
  return one(
    `SELECT * FROM subscriptions
      WHERE bot_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY expires_at DESC LIMIT 1`,
    botId, Date.now(),
  );
}

/** The plan a bot is running under, or null when nobody has paid for it. */
export const planOfBot = (botId) =>
  config.privateMode ? PERSONAL_PLAN : getPlan(activeSubscriptionForBot(botId)?.plan_id);

/** One bot's plan, limits and renewal date, in the shape the dashboard renders. */
export function botEntitlement(botId) {
  if (config.privateMode) {
    return {
      active: true,
      plan: { id: PERSONAL_PLAN.id, name: PERSONAL_PLAN.name, icon: PERSONAL_PLAN.icon, tier: PERSONAL_PLAN.tier, kind: PERSONAL_PLAN.kind },
      subscription: null,
      limits: PERSONAL_PLAN.limits,
      canPickBotIcon: true,
      daysLeft: null,
    };
  }

  const sub = activeSubscriptionForBot(botId);
  const plan = getPlan(sub?.plan_id);

  if (!sub || !plan) {
    return {
      active: false, plan: null, subscription: null,
      limits: NO_PLAN_LIMITS, canPickBotIcon: false, daysLeft: 0,
    };
  }

  return {
    active: true,
    plan: { id: plan.id, name: plan.name, icon: plan.icon, tier: plan.tier, kind: plan.kind },
    subscription: {
      id: sub.id, cycle: sub.cycle, status: sub.status,
      started_at: sub.started_at, expires_at: sub.expires_at, auto_renew: !!sub.auto_renew,
    },
    limits: plan.limits,
    // Trial and Starter run the default bot mark; Basic and up may choose.
    canPickBotIcon: canPickBotAvatar(plan),
    daysLeft: sub.expires_at ? Math.max(0, Math.ceil((sub.expires_at - Date.now()) / 86_400_000)) : null,
  };
}

/** Everything the sidebar and overview need about an account as a whole. */
export function accountSummary(userId) {
  const rows = all(`SELECT id FROM bots WHERE user_id = ?`, userId);
  const entitlements = rows.map((b) => ({ botId: b.id, ...botEntitlement(b.id) }));
  const paid = entitlements.filter((e) => e.active);
  const expiringSoon = paid.filter((e) => e.daysLeft != null && e.daysLeft <= 5);

  return {
    bots: rows.length,
    paid: paid.length,
    unpaid: rows.length - paid.length,
    expiringSoon: expiringSoon.length,
    // The soonest renewal is the one worth putting in front of somebody.
    nextRenewal: paid
      .map((e) => e.subscription?.expires_at)
      .filter(Boolean)
      .sort((a, b) => a - b)[0] ?? null,
    monthlySpend: paid.reduce((sum, e) => sum + (getPlan(e.plan.id)?.prices.monthly ?? 0), 0),
    trialUsed: hasUsedTrial(userId),
  };
}

/**
 * A bot with no plan is a draft: it exists, holds files, and cannot run. We
 * still cap how many of those one account may pile up, so the create form
 * cannot be used to hoard workspaces nobody intends to pay for.
 */
const MAX_UNPAID_BOTS = 3;

export function assertCanCreateBot(userId) {
  const summary = accountSummary(userId);
  if (summary.unpaid >= MAX_UNPAID_BOTS) {
    throw new AppError(
      402,
      `You already have ${summary.unpaid} bots waiting for a plan. Activate one of those before creating another.`,
      'unpaid_limit',
      { limit: MAX_UNPAID_BOTS },
    );
  }
  return summary;
}

/** Throws unless this bot has been paid for — the gate on running anything. */
export function assertBotIsPaid(botId, botName = 'This bot') {
  const ent = botEntitlement(botId);
  if (!ent.active) {
    throw new AppError(402, `${botName} has no active plan. Choose one to bring it online.`, 'bot_unpaid', { botId });
  }
  return ent;
}

// ── checkout ───────────────────────────────────────────────────────────────

/**
 * Create an invoice and hand back somewhere to pay.
 * With PAYSTACK_SECRET_KEY set this is a real Paystack transaction (MoMo +
 * cards, in cedis). Without one we fall back to a mock gateway so the whole
 * flow can be demoed and tested end to end.
 */
export async function createCheckout(user, { planId, cycle, botId }) {
  const plan = getPlan(planId);
  if (!plan) throw notFound('That plan does not exist.');

  // Every payment buys a plan for one named bot, so the invoice records which.
  const bot = one(`SELECT id, name, user_id FROM bots WHERE id = ?`, botId);
  if (!bot) throw notFound('That bot does not exist.');
  if (bot.user_id !== user.id) throw badRequest('That bot belongs to another account.');

  const cycleKey = plan.kind === 'trial' ? 'monthly' : cycle;
  const amount = plan.prices[cycleKey];
  if (amount == null) throw badRequest(`${plan.name} is not sold on that billing cycle.`);

  if (plan.kind === 'trial' && hasUsedTrial(user.id)) {
    throw badRequest('The trial is one per account — pick a monthly plan to continue.');
  }

  const invoiceId = newId('inv');
  const reference = `tt_${invoiceId.split('_')[1]}_${Date.now().toString(36)}`;
  const provider = config.paystack.enabled ? 'paystack' : 'mock';

  let checkoutUrl = `${config.publicUrl}/app.html#/billing/pay/${invoiceId}`;

  if (provider === 'paystack') {
    const res = await paystack('/transaction/initialize', {
      email: user.email,
      amount, // Paystack takes the minor unit — pesewas, exactly what we store
      currency: 'GHS',
      reference,
      callback_url: `${config.publicUrl}/app.html#/billing/return`,
      metadata: {
        user_id: user.id, plan_id: plan.id, cycle: cycleKey, bot_id: bot.id,
        custom_fields: [
          { display_name: 'Plan', variable_name: 'plan', value: plan.name },
          { display_name: 'Bot', variable_name: 'bot', value: bot.name },
        ],
      },
    });
    checkoutUrl = res.data.authorization_url;
  }

  run(
    `INSERT INTO invoices (id, user_id, bot_id, plan_id, cycle, amount, currency, status, provider, provider_ref, checkout_url, created_at)
     VALUES (?,?,?,?,?,?,'GHS','pending',?,?,?,?)`,
    invoiceId, user.id, bot.id, plan.id, cycleKey, amount, provider, reference, checkoutUrl, Date.now(),
  );

  log.info(`checkout ${invoiceId} — ${user.email} → ${bot.name} on ${plan.name} ${cycleKey} ${formatCedis(amount)} via ${provider}`);
  return { invoiceId, reference, provider, amount, checkoutUrl, plan: plan.id, cycle: cycleKey, botId: bot.id, botName: bot.name };
}

/**
 * Mark an invoice paid and (re)issue the subscription. Idempotent: paying the
 * same reference twice never grants two subscriptions.
 */
export const settleInvoice = (invoiceId, { providerRef } = {}) =>
  tx(() => {
    const invoice = one(`SELECT * FROM invoices WHERE id = ?`, invoiceId);
    if (!invoice) throw notFound('Invoice not found.');
    if (invoice.status === 'paid') return { subscriptionId: invoice.subscription_id, alreadyPaid: true };

    const plan = getPlan(invoice.plan_id);
    const now = Date.now();

    // The subscription belongs to the bot this invoice was raised for. Paying
    // the same plan again extends that bot's expiry; switching plan replaces
    // it — either way no other bot on the account is touched.
    const current = invoice.bot_id ? activeSubscriptionForBot(invoice.bot_id) : null;
    const extend = current && current.plan_id === invoice.plan_id;
    const from = extend ? Math.max(current.expires_at || now, now) : now;
    const expires = plan.kind === 'trial'
      ? addDays(from, plan.trialDays || 7)
      : addMonths(from, CYCLES[invoice.cycle]?.months || 1);

    let subscriptionId;
    if (extend) {
      subscriptionId = current.id;
      run(`UPDATE subscriptions SET expires_at = ?, cycle = ?, status = 'active' WHERE id = ?`,
        expires, invoice.cycle, subscriptionId);
    } else {
      subscriptionId = newId('sub');
      if (current) run(`UPDATE subscriptions SET status = 'cancelled' WHERE id = ?`, current.id);
      run(
        `INSERT INTO subscriptions (id, user_id, bot_id, plan_id, cycle, status, started_at, expires_at, auto_renew, created_at)
         VALUES (?,?,?,?,?,'active',?,?,1,?)`,
        subscriptionId, invoice.user_id, invoice.bot_id, invoice.plan_id, invoice.cycle, now, expires, now,
      );
    }

    run(
      `UPDATE invoices SET status = 'paid', paid_at = ?, subscription_id = ?, provider_ref = COALESCE(?, provider_ref) WHERE id = ?`,
      now, subscriptionId, providerRef || null, invoiceId,
    );

    const botName = invoice.bot_id
      ? one(`SELECT name FROM bots WHERE id = ?`, invoice.bot_id)?.name || 'Your bot'
      : 'Your bot';

    run(
      `INSERT INTO notifications (id, user_id, icon, title, body, created_at) VALUES (?,?,?,?,?,?)`,
      newId('ntf'), invoice.user_id, 'checkCircle',
      `${botName} is on ${plan.name}`,
      `Payment of ${formatCedis(invoice.amount)} received. This bot's plan runs until ${new Date(expires).toDateString()}.`,
      now,
    );

    log.info(`invoice ${invoiceId} paid — ${botName} on ${plan.name} until ${new Date(expires).toISOString().slice(0, 10)}`);
    return { subscriptionId, expires, plan: plan.id, botId: invoice.bot_id };
  })();

export const hasUsedTrial = (userId) =>
  Boolean(one(`SELECT 1 AS x FROM invoices WHERE user_id = ? AND plan_id = 'trial' AND status = 'paid'`, userId));

export const invoicesOf = (userId, limit = 50) =>
  all(`SELECT * FROM invoices WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, userId, limit);

// ── Paystack plumbing ──────────────────────────────────────────────────────

async function paystack(endpoint, body) {
  const res = await fetch(`${config.paystack.api}${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${config.paystack.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) {
    log.error(`paystack ${endpoint}: ${json.message || res.status}`);
    throw new AppError(502, json.message || 'The payment gateway is not responding. Try again shortly.', 'gateway');
  }
  return json;
}

/** Ask Paystack whether a reference actually succeeded (never trust the browser). */
export async function verifyWithProvider(reference) {
  if (!config.paystack.enabled) return { ok: true, mock: true };
  const json = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  return { ok: json.data?.status === 'success', data: json.data };
}

/** Paystack signs webhooks with HMAC-SHA512 over the raw body. */
export function verifyWebhookSignature(rawBody, signature) {
  if (!config.paystack.enabled) return true;
  const expected = crypto.createHmac('sha512', config.paystack.secretKey).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ── expiry sweep ───────────────────────────────────────────────────────────

/**
 * Runs hourly: expires finished subscriptions and warns people three days out.
 * Returns the ids of the bots whose plans just lapsed, so the caller can stop
 * exactly those — a lapsed plan on one bot never touches the others.
 */
export function sweepExpired() {
  const now = Date.now();
  const lapsed = all(
    `SELECT * FROM subscriptions WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`,
    now,
  );

  for (const sub of lapsed) {
    run(`UPDATE subscriptions SET status = 'expired' WHERE id = ?`, sub.id);
    const bot = sub.bot_id ? one(`SELECT name FROM bots WHERE id = ?`, sub.bot_id) : null;
    run(
      `INSERT INTO notifications (id, user_id, icon, title, body, created_at) VALUES (?,?,?,?,?,?)`,
      newId('ntf'), sub.user_id, 'hourglass',
      `${bot?.name || 'A bot'} — plan expired`,
      'It has been stopped. Renew any time and it picks up right where it left off; your files and variables are untouched.',
      now,
    );
  }

  const soon = all(
    `SELECT * FROM subscriptions
      WHERE status = 'active' AND expires_at BETWEEN ? AND ?`,
    now, now + 3 * 86_400_000,
  );
  for (const sub of soon) {
    // One reminder per bot per day, not one per account.
    const already = one(
      `SELECT 1 AS x FROM notifications
        WHERE user_id = ? AND icon = 'clock' AND created_at > ? AND title LIKE ?`,
      sub.user_id, now - 86_400_000, `%${sub.bot_id || ''}%`,
    );
    if (already) continue;
    const bot = sub.bot_id ? one(`SELECT name FROM bots WHERE id = ?`, sub.bot_id) : null;
    const days = Math.max(1, Math.ceil((sub.expires_at - now) / 86_400_000));
    run(
      `INSERT INTO notifications (id, user_id, icon, title, body, created_at) VALUES (?,?,?,?,?,?)`,
      newId('ntf'), sub.user_id, 'clock',
      `${bot?.name || 'A bot'} renews in ${days} day${days === 1 ? '' : 's'}`,
      'Renew now to keep it running without a gap.', now,
    );
  }

  return lapsed.map((s) => s.bot_id).filter(Boolean);
}
