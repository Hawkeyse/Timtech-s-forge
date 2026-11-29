/**
 * Billing across the whole account.
 *
 * Plans belong to bots, so this page is a ledger rather than a plan picker:
 * what each bot is on, what it costs, when it renews. Changing a plan happens
 * on that bot's own Plan tab, where the choice has obvious context.
 */
import { api, el, cedis, dateOf, toast } from '../api.js';
import { icon } from '../icons.js';
import { botAvatar } from '../avatars.js';
import { sectionHead, tile, empty } from './components.js';

export default async function billingView(ctx) {
  const [mine, gateway, catalogue] = await Promise.all([
    api.get('/billing/me'),
    api.get('/billing/config'),
    api.get('/billing/plans'),
  ]);

  // Prices come from the catalogue, never a copy kept here.
  const monthlyOf = (ent) => catalogue.plans.find((p) => p.id === ent.plan?.id)?.prices.monthly ?? 0;

  const { account, bots, invoices } = mine;

  const page = el('div.stack', {},
    sectionHead(
      'Billing',
      bots.length
        ? `${account.paid} of ${account.bots} bot${account.bots === 1 ? '' : 's'} on a plan · ${cedis(account.monthlySpend)}/month`
        : 'Nothing to bill yet',
    ),
  );

  if (!bots.length) {
    page.append(el('div.card.card-pad-lg', {},
      empty('bot', 'No bots yet', 'Create a bot, upload its code, and choose a plan for it.',
        el('a.btn.btn-primary', { href: '#/bots' }, icon('plus', { size: 15 }), 'Create a bot')),
    ));
    return page;
  }

  /* ── the numbers ── */

  page.append(el('div.tiles', {},
    tile('Monthly spend', cedis(account.monthlySpend), 'across every active plan', 'card'),
    tile('Bots on a plan', `${account.paid}`, account.unpaid ? `${account.unpaid} waiting` : 'all covered', 'bot'),
    tile('Next renewal', account.nextRenewal ? dateOf(account.nextRenewal) : '—',
      account.expiringSoon ? `${account.expiringSoon} due within 5 days` : 'nothing due soon', 'clock'),
    tile('Paid to date', cedis(invoices.filter((i) => i.status === 'paid').reduce((sum, i) => sum + i.amount, 0)),
      `${invoices.length} invoice${invoices.length === 1 ? '' : 's'}`, 'receipt'),
  ));

  if (account.unpaid) {
    page.append(el('div.alert.alert-warn', { style: { alignItems: 'center' } },
      icon('ticket', { size: 18 }),
      el('div.grow', {},
        el('div.strong', {}, `${account.unpaid} bot${account.unpaid === 1 ? '' : 's'} without a plan`),
        el('div.small', { style: { opacity: '.85', marginTop: '2px' } },
          'They keep their files and settings, but stay stopped until each one has its own plan.'),
      ),
    ));
  }

  /* ── one row per bot ── */

  page.append(el('div.card', { style: { padding: '0' } },
    el('div', { style: { padding: '20px 22px 14px' } },
      el('h3.card-title', {}, icon('bot', { size: 16 }), 'Plans by bot'),
      el('p.small.dim', { style: { marginTop: '4px' } },
        'Each bot is billed on its own, so you pay for the size each one actually needs.'),
    ),
    el('div', {}, bots.map((b) => botBillingRow(b, monthlyOf))),
  ));

  page.append(invoicesCard(invoices, gateway));

  // Returning from the Paystack redirect: confirm as soon as we land.
  if (location.hash.includes('billing/return') || ctx.query.get('reference')) {
    const pending = invoices.find((i) => i.status === 'pending');
    if (pending) {
      api.post(`/billing/invoices/${pending.id}/confirm`)
        .then(async (result) => {
          if (result.status !== 'paid') return toast('Payment not confirmed yet — give it a moment and refresh.', 'info');
          toast('Payment confirmed', 'ok', { icon: 'sparkle' });
          await ctx.refreshMe();
          ctx.reload();
        })
        .catch(() => {});
    }
  }

  return page;
}

/* ── pieces ────────────────────────────────────────────────────────────── */

function botBillingRow(bot, monthlyOf) {
  const ent = bot.entitlement;
  const expiring = ent.active && ent.daysLeft != null && ent.daysLeft <= 5;

  return el('div.billing-row', {},
    el('div.bot-avatar.bot-avatar-sm', {}, botAvatar(bot.icon, { size: 22 })),

    el('div.grow', { style: { minWidth: '140px' } },
      el('div.small.strong', {}, bot.name),
      el('div.tiny.faint', {},
        ent.active
          ? `${ent.subscription.cycle} · renews ${dateOf(ent.subscription.expires_at)}`
          : 'no plan yet'),
    ),

    ent.active
      ? el('span.chip.chip-brand.row-tight', {}, icon(ent.plan.icon, { size: 12 }), ent.plan.name)
      : el('span.chip.chip-warn', {}, 'Needs a plan'),

    el('span.small.mono', { style: { minWidth: '70px', textAlign: 'right' } },
      ent.active ? `${cedis(monthlyOf(ent))}/mo` : '—'),

    expiring
      ? el('span.chip.chip-warn', {}, `${ent.daysLeft}d left`)
      : null,

    el('a.btn.btn-sm' + (ent.active ? '.btn-ghost' : '.btn-primary'), {
      href: `#/bots/${bot.id}?tab=plan`,
    }, ent.active ? 'Manage' : 'Choose a plan', icon('arrowRight', { size: 13 })),
  );
}

function invoicesCard(invoices, gateway) {
  const card = el('div.card', {},
    el('div.row-between.wrap-row', { style: { marginBottom: '13px' } },
      el('h3.card-title', {}, icon('receipt', { size: 16 }), 'Payment history'),
      el('span.tiny.faint', {},
        gateway.provider === 'paystack' ? 'MoMo & cards via Paystack' : 'Test mode — no real payment is taken'),
    ),
  );

  if (!invoices.length) {
    card.append(empty('receipt', 'No payments yet', 'Your receipts will appear here after your first payment.'));
    return card;
  }

  const STATUS = {
    paid: ['chip-brand', 'Paid'],
    pending: ['chip-warn', 'Pending'],
    failed: ['chip-danger', 'Failed'],
    refunded: ['chip', 'Refunded'],
  };

  card.append(el('div', { style: { margin: '0 -22px -22px' } },
    invoices.map((invoice) => {
      const [chip, label] = STATUS[invoice.status] || STATUS.pending;
      return el('div.invoice-row', {},
        icon(invoice.status === 'paid' ? 'receipt' : 'hourglass', { size: 17 }),
        el('div', {},
          el('div.small.strong', {},
            `${invoice.plan_id.toUpperCase()} · ${invoice.cycle}`,
            invoice.botName ? ` — ${invoice.botName}` : ''),
          el('div.tiny.faint.mono', {}, invoice.provider_ref || invoice.id),
        ),
        el('span.small.dim', {}, dateOf(invoice.paid_at || invoice.created_at)),
        el('div.row', { style: { gap: '9px' } },
          el(`span.chip.${chip}`, {}, label),
          el('b.small', {}, invoice.amountDisplay),
        ),
      );
    }),
  ));

  return card;
}
