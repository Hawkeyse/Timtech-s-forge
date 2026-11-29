import { api, el, timeAgo, dateOf, duration, cedis } from '../api.js';
import { icon } from '../icons.js';
import { botAvatar } from '../avatars.js';
import realtime from '../realtime.js';
import { statusChip, sectionHead, tile, empty } from './components.js';
import { openCreate } from './bots.js';

export default async function overviewView(ctx) {
  const data = await api.get('/bots/overview');
  const { stats, account, bots } = data;
  const personalMode = Boolean(ctx.store.site?.privateMode);
  const firstName = (ctx.store.user?.name || '').split(' ')[0] || 'there';

  const page = el('div.stack', { style: { gap: '22px' } });

  page.append(sectionHead(
    `${greeting()}, ${firstName}`,
    account.bots
      ? `${stats.running} of ${account.bots} bot${account.bots === 1 ? '' : 's'} running${personalMode ? ' · Personal instance' : ` · ${cedis(account.monthlySpend)}/month`}`
      : 'Create your first bot and upload its code',
    el('button.btn.btn-primary', { onclick: () => openCreate(ctx) }, icon('plus', { size: 15 }), 'New bot'),
  ));

  /* ── the one thing that needs attention, if anything does ── */

  if (!personalMode && account.unpaid) {
    page.append(banner('ticket',
      `${account.unpaid} bot${account.unpaid === 1 ? '' : 's'} without a plan`,
      'Every bot is billed on its own, so you only pay for the size each one needs. Pick a plan and it comes online.',
      'See bots', () => ctx.navigate('/billing'), 'warn'));
  } else if (!personalMode && account.expiringSoon) {
    page.append(banner('hourglass',
      `${account.expiringSoon} plan${account.expiringSoon === 1 ? '' : 's'} expiring within 5 days`,
      'Renew now and the expiry date extends — nothing stops, nothing is lost.',
      'Renew', () => ctx.navigate('/billing'), 'warn'));
  } else if (stats.unhealthy) {
    page.append(banner('alert', `${stats.unhealthy} bot${stats.unhealthy === 1 ? '' : 's'} need attention`,
      'One or more bots crashed or failed to deploy. Open the console to see exactly what happened.',
      'View bots', () => ctx.navigate('/bots'), 'error'));
  }

  /* ── headline numbers ── */

  page.append(el('div.tiles', {},
    tile('Bots', `${stats.total}`, personalMode ? 'personal bots' : stats.unpaid ? `${stats.unpaid} without a plan` : 'all on a plan', 'bot'),
    tile('Running', `${stats.running}`, stats.stopped ? `${stats.stopped} stopped` : 'all systems go', 'activity'),
    tile('Memory in use', `${stats.memMb} MB`, stats.memLimitMb ? `of ${stats.memLimitMb} MB allowed` : '—', 'memory'),
    personalMode
      ? tile('Billing', 'Off', 'private instance', 'lock')
      : tile('Monthly spend', cedis(account.monthlySpend), `${account.paid} active plan${account.paid === 1 ? '' : 's'}`, 'card'),
  ));

  /* ── bots at a glance ── */

  const list = el('div.stack', { style: { gap: '10px' } });
  if (!bots.length) {
    list.append(empty('rocket', 'Nothing hosted yet',
      personalMode
        ? 'Create a bot, upload its code as a ZIP, and run it on this personal instance.'
        : 'Create a bot, upload your code as a ZIP, and watch it come online.',
      el('button.btn.btn-primary', { onclick: () => openCreate(ctx) }, icon('plus', { size: 15 }), 'Create your first bot')));
  } else {
    for (const bot of bots.slice(0, 6)) list.append(botRow(bot, ctx));
  }

  page.append(el('div.card', {},
    el('div.row-between', { style: { marginBottom: '14px' } },
      el('h3.card-title', {}, icon('bot', { size: 16 }), 'Your bots'),
      bots.length > 6
        ? el('a.btn.btn-ghost.btn-sm', { href: '#/bots' }, `View all ${bots.length}`, icon('arrowRight', { size: 14 }))
        : null,
    ),
    list,
  ));

  /* ── side by side: quick start + plan summary ── */

  page.append(el('div', { style: { display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit,minmax(290px,1fr))' } },
    quickStart(ctx),
    accountCard(account, ctx),
  ));

  // Keep the tiles honest while the page is open.
  const off = realtime.on('status', () => ctx.reload());
  ctx.onLeave(off);

  return page;
}

/* ── pieces ────────────────────────────────────────────────────────────── */

function botRow(bot, ctx) {
  return el('div.row.bot-row', {
    onclick: () => ctx.navigate(`/bots/${bot.id}`),
  },
    el('div.bot-avatar.bot-avatar-sm', {}, botAvatar(bot.icon, { size: 26 })),
    el('div.grow', {},
      el('div', { style: { fontWeight: '600' } }, bot.name),
      el('div.tiny.faint', {},
        bot.status === 'running'
          ? `up ${duration(bot.uptimeMs)}`
          : bot.last_error ? bot.last_error.slice(0, 60) : `${bot.platformLabel} · ${timeAgo(bot.created_at)}`,
      ),
    ),
    bot.metrics && bot.status === 'running'
      ? el('span.tiny.mono.faint', {}, `${Math.round(bot.metrics.memMb)}MB · ${bot.metrics.cpu}%`)
      : null,
    statusChip(bot.status, { pending: bot.restartPending }),
  );
}

const banner = (glyph, title, message, cta, onClick, kind) =>
  el(`div.alert.alert-${kind}`, { style: { alignItems: 'center' } },
    icon(glyph, { size: 18 }),
    el('div.grow', {},
      el('div.strong', {}, title),
      el('div.small', { style: { opacity: '.85', marginTop: '2px' } }, message),
    ),
    el('button.btn.btn-sm', { onclick: onClick }, cta, icon('arrowRight', { size: 13 })),
  );

const quickStart = (ctx) =>
  el('div.card', {},
    el('h3.card-title', { style: { marginBottom: '13px' } }, icon('rocket', { size: 16 }), 'Quick start'),
    el('div.stack', { style: { gap: '11px' } },
      step('1', 'upload', 'Upload your bot', 'Drop a ZIP on the Files tab — we unpack and install it.'),
      step('2', 'key', 'Add your token', 'Environment tab — paste your whole .env if you like.'),
      ctx.store.site?.privateMode
        ? step('3', 'play', 'Press play', 'Your bots run on this private instance.')
        : step('3', 'ticket', 'Pick a plan, press play', 'Each bot has its own plan, so size them separately.'),
      el('button.btn.btn-ghost.btn-block', { onclick: () => openCreate(ctx), style: { marginTop: '4px' } },
        icon('plus', { size: 15 }), 'New bot'),
    ),
  );

const step = (n, glyph, title, body) =>
  el('div.row', { style: { alignItems: 'flex-start' } },
    el('span.step-num', { style: { width: '28px', height: '28px', borderRadius: '9px', fontSize: '.78rem' } }, n),
    el('div', {},
      el('div.small.strong.row-tight', {}, icon(glyph, { size: 14 }), title),
      el('div.tiny.dim', {}, body),
    ),
  );

function accountCard(account, ctx) {
  if (ctx.store.site?.privateMode) {
    return el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '13px' } }, icon('lock', { size: 16 }), 'Personal instance'),
      el('p.small.dim', {},
        'Only the configured admin account can sign in. Bots run on this server with no customer accounts or billing.'),
      el('div.row-between', { style: { marginTop: '14px' } },
        el('span.small.dim', {}, 'Bots managed'),
        el('span.small.strong', {}, `${account.bots}`),
      ),
    );
  }

  if (!account.bots) {
    return el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '13px' } }, icon('ticket', { size: 16 }), 'Billing'),
      empty('moon', 'Nothing to bill yet', 'Plans attach to bots, so this fills in once you have one.'),
    );
  }

  return el('div.card', {},
    el('div.row-between', { style: { marginBottom: '13px' } },
      el('h3.card-title', {}, icon('card', { size: 16 }), 'Billing'),
      account.unpaid
        ? el('span.chip.chip-warn', {}, `${account.unpaid} unpaid`)
        : el('span.chip.chip-brand', {}, 'all active'),
    ),
    el('div.stack', { style: { gap: '9px' } },
      line('bot', 'Bots', `${account.bots}`),
      line('checkCircle', 'On a plan', `${account.paid}`),
      line('ticket', 'Waiting for a plan', `${account.unpaid}`),
      line('card', 'Monthly spend', `${cedis(account.monthlySpend)}`),
      line('clock', 'Next renewal', account.nextRenewal ? dateOf(account.nextRenewal) : '—'),
      line('sparkle', 'Trial', account.trialUsed ? 'Used' : 'Available'),
    ),
    el('p.tiny.faint', { style: { marginTop: '12px' } },
      'Each bot carries its own plan, so you can size them separately.'),
    el('button.btn.btn-ghost.btn-block', { style: { marginTop: '10px' }, onclick: () => ctx.navigate('/billing') },
      'Manage billing', icon('arrowRight', { size: 14 })),
  );
}

const line = (glyph, label, value) =>
  el('div.row-between', {},
    el('span.small.dim.row-tight', {}, icon(glyph, { size: 13 }), label),
    el('span.small.strong', {}, value),
  );

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
