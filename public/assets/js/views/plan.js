/**
 * One bot's plan.
 *
 * Billing is per bot, so this is where a bot is activated, upgraded or
 * renewed — nothing here touches any other bot on the account.
 */
import { api, el, clear, cedis, dateOf, toast, modal } from '../api.js';
import { icon } from '../icons.js';
import { tile } from './components.js';

const CYCLE_ICON = { monthly: 'calendar', biannual: 'calendarSix', yearly: 'yearPlus' };

export default async function planTab({ botId, bot, ctx, refreshBot, reloadTab }) {
  const [catalogue, mine] = await Promise.all([
    api.get('/billing/plans'),
    api.get('/billing/me'),
  ]);

  const ent = bot.entitlement;
  const state = {
    cycle: ent.subscription?.cycle || 'monthly',
    selected: ent.plan?.id || 'basic',
  };

  const cycleBar = el('div.segmented', { role: 'tablist' });
  const planGrid = el('div.plan-picker');
  const summary = el('div.card');

  /* ── what this bot is on right now ── */

  const current = ent.active
    ? el('div.tiles', {},
        tile('Plan', ent.plan.name, ent.subscription.cycle, ent.plan.icon),
        tile('Days left', `${ent.daysLeft ?? '∞'}`, `renews ${dateOf(ent.subscription.expires_at)}`, 'hourglass'),
        tile('Memory', `${ent.limits.ramMb} MB`, `${ent.limits.cpu} vCPU`, 'memory'),
        tile('Storage', `${Math.round(ent.limits.diskMb / 1024 * 10) / 10} GB`, 'for this bot', 'drive'),
      )
    : el('div.alert.alert-warn', {},
        icon('ticket', { size: 18 }),
        el('div', {},
          el('div.strong', {}, `${bot.name} has no plan`),
          el('div.small', { style: { opacity: '.85' } },
            'Pick the size this bot actually needs. Other bots on your account keep their own plans and are not affected.'),
        ),
      );

  /* ── cycle + plan picker ── */

  function paintCycles() {
    clear(cycleBar);
    for (const cycle of catalogue.cycles) {
      cycleBar.append(el('button', {
        type: 'button', role: 'tab',
        'aria-selected': String(cycle.id === state.cycle),
        onclick: () => { state.cycle = cycle.id; paintCycles(); paintPlans(); paintSummary(); },
      }, icon(CYCLE_ICON[cycle.id], { size: 14 }), cycle.label));
    }
  }

  function paintPlans() {
    clear(planGrid);

    for (const plan of catalogue.plans) {
      const isTrial = plan.kind === 'trial';
      // The trial is one per account, not one per bot.
      if (isTrial && mine.trialUsed) continue;

      const price = isTrial ? plan.prices.monthly : plan.prices[state.cycle];
      if (price == null) continue;

      const savings = plan.savings?.[state.cycle];
      const isCurrent = ent.plan?.id === plan.id;

      planGrid.append(el(`button.plan-option${isCurrent ? '.current' : ''}`, {
        type: 'button',
        'aria-pressed': String(state.selected === plan.id),
        onclick: () => { state.selected = plan.id; paintPlans(); paintSummary(); },
      },
        el('div.row', {},
          icon(plan.icon, { size: 17 }),
          el('b', {}, plan.name),
          isCurrent ? el('span.chip', { style: { fontSize: '.65rem', padding: '1px 7px' } }, 'current') : null,
        ),
        el('div.row', { style: { alignItems: 'baseline', gap: '5px' } },
          el('b', { style: { fontSize: '1.5rem', letterSpacing: '-.03em' } }, cedis(price)),
          el('span.tiny.faint', {}, isTrial ? 'once · 7 days' : catalogue.cycles.find((c) => c.id === state.cycle).short),
        ),
        savings ? el('span.chip.chip-brand', { style: { fontSize: '.66rem', padding: '1px 8px' } }, `save ${savings.percent}%`) : null,
        el('div.tiny.dim', {},
          `${plan.limits.ramMb >= 1024 ? `${plan.limits.ramMb / 1024} GB` : `${plan.limits.ramMb} MB`} RAM · ${Math.round(plan.limits.diskMb / 1024)} GB disk`),
      ));
    }
  }

  /* ── order summary ── */

  function paintSummary() {
    const plan = catalogue.plans.find((p) => p.id === state.selected);
    if (!plan) return clear(summary);

    const isTrial = plan.kind === 'trial';
    const cycle = isTrial ? catalogue.cycles[0] : catalogue.cycles.find((c) => c.id === state.cycle);
    const price = isTrial ? plan.prices.monthly : plan.prices[cycle.id];
    const savings = plan.savings?.[cycle.id];
    const isRenewal = ent.plan?.id === plan.id;

    clear(summary).append(
      el('h3.card-title', { style: { marginBottom: '14px' } }, icon('receipt', { size: 16 }), 'Order summary'),
      el('div.stack', { style: { gap: '9px' } },
        row('Bot', bot.name),
        row('Plan', plan.name),
        row('Billing period', isTrial ? '7 days, once' : cycle.label),
        savings ? row('You save', el('b', { style: { color: 'var(--hi)' } }, `${cedis(savings.amount)} (${savings.percent}%)`)) : null,
        el('hr', { style: { margin: '5px 0' } }),
        el('div.row-between', {},
          el('b', {}, 'Total today'),
          el('b', { style: { fontSize: '1.35rem' } }, cedis(price)),
        ),
      ),
      el('button.btn.btn-primary.btn-block.btn-lg', {
        style: { marginTop: '16px' },
        onclick: () => checkout(plan, cycle),
      },
        icon(isRenewal ? 'repeat' : isTrial ? 'ticket' : 'rocket', { size: 16 }),
        isRenewal ? 'Renew & extend' : isTrial ? 'Start the trial' : ent.active ? 'Switch plan' : 'Activate this bot'),
      el('p.tiny.faint.center', { style: { marginTop: '10px' } },
        `This charge covers ${bot.name} only.`),
    );
  }

  async function checkout(plan, cycle) {
    let order;
    try {
      order = await api.post('/billing/checkout', { planId: plan.id, botId, cycle: cycle.id });
    } catch (err) {
      return toast(err.message, 'error');
    }

    if (order.provider === 'paystack') {
      toast('Opening secure checkout…', 'info', { icon: 'lock' });
      location.href = order.checkoutUrl;
      return;
    }

    modal({
      title: 'Confirm payment', icon: 'card',
      subtitle: 'Test gateway — this is what the Paystack step will do once you add your keys.',
      body: el('div.stack', {},
        el('div.card', { style: { background: 'var(--bg-soft)' } },
          row('Bot', order.botName),
          row('Plan', plan.name),
          row('Period', cycle.label),
          row('Reference', el('span.mono.tiny', {}, order.reference)),
          el('hr', { style: { margin: '9px 0' } }),
          el('div.row-between', {}, el('b', {}, 'Amount'), el('b', {}, order.amountDisplay)),
        ),
      ),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        {
          label: `Pay ${order.amountDisplay}`, kind: 'primary',
          onClick: async () => {
            try {
              await api.post(`/billing/invoices/${order.invoiceId}/confirm`);
              toast(`${bot.name} is on ${plan.name}`, 'ok', { icon: 'checkCircle' });
              await ctx.refreshMe();
              await refreshBot();
              reloadTab();
            } catch (err) {
              toast(err.message, 'error');
              return false;
            }
          },
        },
      ],
    });
  }

  paintCycles();
  paintPlans();
  paintSummary();

  /* ── auto-renew, for a bot that has a plan ── */

  const renewal = ent.active
    ? el('div.card', {},
        el('h3.card-title', { style: { marginBottom: '13px' } }, icon('repeat', { size: 16 }), 'Renewal'),
        el('label.switch', {},
          el('input', {
            type: 'checkbox',
            checked: ent.subscription.auto_renew || undefined,
            onchange: async (e) => {
              try {
                await api.post('/billing/auto-renew', { botId, enabled: e.target.checked });
                toast(e.target.checked ? 'We will remind you before this bot renews' : 'Renewal reminders off', 'ok', { icon: 'repeat' });
              } catch (err) {
                e.target.checked = !e.target.checked;
                toast(err.message, 'error');
              }
            },
          }),
          el('span.switch-track'),
          el('div', {},
            el('div.small.strong', {}, 'Remind me to renew'),
            el('div.tiny.dim', {}, `A notification three days before ${bot.name}'s plan expires.`),
          ),
        ),
        el('p.tiny.faint', { style: { marginTop: '14px' } },
          'If this plan lapses the bot stops, but nothing is deleted — renew and it starts again exactly as it was.'),
      )
    : null;

  return el('div.stack', { style: { marginTop: '18px' } },
    current,
    el('div.card', {},
      el('div.row-between.wrap-row', { style: { marginBottom: '16px' } },
        el('div', {},
          el('h3.card-title', {}, icon('ticket', { size: 16 }), ent.active ? 'Change this bot’s plan' : 'Choose a plan for this bot'),
          el('p.small.dim', { style: { marginTop: '4px' } },
            'Each bot is billed on its own, so you can size them separately. Longer cycles cost less per month.'),
        ),
        cycleBar,
      ),
      planGrid,
    ),
    el('div', { style: { display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit,minmax(290px,1fr))' } },
      summary,
      renewal,
    ),
  );
}

const row = (label, value) =>
  el('div.row-between', {},
    el('span.small.dim', {}, label),
    value instanceof Node ? value : el('span.small.strong', {}, value),
  );
