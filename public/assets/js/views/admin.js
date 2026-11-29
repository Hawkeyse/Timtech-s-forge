import { api, el, clear, toast, dateOf, timeAgo, modal, confirmDialog, debounce } from '../api.js';
import { icon } from '../icons.js';
import { botAvatar, userAvatar } from '../avatars.js';
import { sectionHead, tile, statusChip, empty } from './components.js';

const PANELS = [
  { id: 'users', label: 'Users', icon: 'users' },
  { id: 'bots', label: 'Bots', icon: 'bot' },
  { id: 'invoices', label: 'Invoices', icon: 'receipt' },
  { id: 'audit', label: 'Audit log', icon: 'scroll' },
];

export default async function adminView(ctx) {
  const stats = await api.get('/admin/stats');

  const tabBar = el('div.tabs', { role: 'tablist' });
  const panel = el('div', { style: { marginTop: '18px' } });

  let active = ctx.query.get('panel') || 'users';

  async function select(id) {
    active = id;
    for (const button of tabBar.children) button.setAttribute('aria-selected', String(button.dataset.panel === id));
    clear(panel).append(el('div.skeleton', { style: { height: '300px' } }));
    const renderers = { users: usersPanel, bots: botsPanel, invoices: invoicesPanel, audit: auditPanel };
    try {
      clear(panel).append(await renderers[id](ctx));
    } catch (err) {
      clear(panel).append(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
    }
  }

  for (const p of PANELS) {
    tabBar.append(el('button.tab', {
      type: 'button', role: 'tab', dataset: { panel: p.id },
      'aria-selected': String(p.id === active),
      onclick: () => select(p.id),
    }, icon(p.icon, { size: 15 }), p.label));
  }

  await select(active);

  return el('div.stack', {},
    sectionHead('Admin', `Runtime: ${stats.runtime.driver} (${stats.runtime.isolation} isolation)`),

    el('div.tiles', {},
      tile('Revenue (30d)', stats.revenue.display.month, `${stats.revenue.display.allTime} all time`, 'receipt'),
      tile('Users', `${stats.users.total}`, `${stats.users.new7d} new this week`, 'users'),
      tile('Bots', `${stats.bots.total}`, `${stats.bots.running} running now`, 'bot'),
      tile('Unhealthy', `${stats.bots.unhealthy}`, stats.bots.unhealthy ? 'needs a look' : 'all clear', stats.bots.unhealthy ? 'alert' : 'checkCircle'),
    ),

    stats.subscriptions.length
      ? el('div.card', {},
          el('h3.card-title', { style: { marginBottom: '13px' } }, icon('layers', { size: 16 }), 'Active subscriptions'),
          el('div.row.wrap-row', {}, stats.subscriptions.map((s) =>
            el('span.chip', { style: { padding: '7px 14px' } },
              icon(s.icon, { size: 13 }), `${s.plan} — ${s.n}`))),
        )
      : null,

    tabBar,
    panel,
  );
}

/* ── users ─────────────────────────────────────────────────────────────── */

async function usersPanel(ctx) {
  const host = el('div.card', { style: { padding: '0', overflowX: 'auto' } });
  const search = el('input.input', { type: 'search', placeholder: 'Search name or email…', style: { maxWidth: '300px' } });

  async function load(query = '') {
    clear(host).append(el('div.skeleton', { style: { height: '220px', margin: '15px' } }));
    const { users } = await api.get(`/admin/users?q=${encodeURIComponent(query)}`);
    clear(host);

    if (!users.length) return host.append(el('div', { style: { padding: '20px' } }, empty('search', 'No users found', 'Try a different search.')));

    host.append(el('table.data-table', {},
      el('thead', {}, el('tr', {},
        ['User', 'Plans', 'Bots', 'Spend', 'Joined', 'Last seen', ''].map((h) => el('th', {}, h)))),
      el('tbody', {}, users.map((user) => el('tr', {},
        el('td', {},
          el('div.row', {},
            el('div.bot-avatar.bot-avatar-sm', {}, userAvatar(user.avatar, { size: 20 })),
            el('div', {},
              el('div.small.strong.row-tight', {}, user.name,
                user.role === 'admin' ? icon('crown', { size: 13 }) : null),
              el('div.tiny.faint', {}, user.email),
            ),
          ),
        ),
        el('td', {}, user.account.paid
          ? el('span.chip.chip-brand.row-tight', {}, icon('card', { size: 12 }),
              `${user.account.paid}/${user.account.bots} paid`)
          : el('span.chip', {}, '— none')),
        el('td', {}, `${user.bots}`),
        el('td', {}, user.spend),
        el('td.small.dim', {}, dateOf(user.created_at)),
        el('td.small.dim', {}, timeAgo(user.last_login_at)),
        el('td', {},
          el('div.row', { style: { gap: '5px' } },
            el('button.btn.btn-ghost.btn-sm', { title: 'Grant a plan', onclick: () => grantPlan(user, () => load(search.value)) },
            icon('gift', { size: 14 })),
            el('button.btn.btn-sm' + (user.status === 'suspended' ? '.btn-primary' : '.btn-danger'), {
              title: user.status === 'suspended' ? 'Reinstate' : 'Suspend',
              onclick: async () => {
                const next = user.status === 'suspended' ? 'active' : 'suspended';
                if (next === 'suspended' && !(await confirmDialog({
                  title: `Suspend ${user.name}?`, icon: 'ban',
                  message: 'Their bots are stopped immediately and they cannot sign in until reinstated.',
                  confirmLabel: 'Suspend',
                }))) return;
                await api.post(`/admin/users/${user.id}/status`, { status: next });
                toast(`${user.name} ${next === 'suspended' ? 'suspended' : 'reinstated'}`, 'ok');
                load(search.value);
              },
            }, icon(user.status === 'suspended' ? 'undo' : 'ban', { size: 14 })),
          ),
        ),
      ))),
    ));
  }

  search.addEventListener('input', debounce(() => load(search.value), 300));
  await load();

  return el('div.stack', {},
    el('div.row-between.wrap-row', {},
      el('h3.card-title', {}, icon('users', { size: 16 }), 'Users'),
      search,
    ),
    host,
  );
}

function grantPlan(user, done) {
  const planSelect = el('select.select', {},
    ['trial', 'starter', 'basic', 'pro', 'business'].map((id) => el('option', { value: id }, id)),
  );
  const cycleSelect = el('select.select', {},
    ['monthly', 'biannual', 'yearly'].map((id) => el('option', { value: id }, id)),
  );

  modal({
    title: `Grant a plan to ${user.name}`, icon: 'gift',
    subtitle: 'Creates a zero-value invoice and activates the plan — for comps and support fixes.',
    body: el('div.stack', {},
      el('div.field', {}, el('span.label', {}, 'Plan'), planSelect),
      el('div.field', {}, el('span.label', {}, 'Cycle'), cycleSelect),
    ),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      {
        label: 'Grant', kind: 'primary',
        onClick: async () => {
          try {
            await api.post(`/admin/users/${user.id}/grant`, { planId: planSelect.value, cycle: cycleSelect.value });
            toast(`${planSelect.value} granted to ${user.name}`, 'ok', { icon: 'gift' });
            done();
          } catch (err) {
            toast(err.message, 'error');
            return false;
          }
        },
      },
    ],
  });
}

/* ── bots ──────────────────────────────────────────────────────────────── */

async function botsPanel() {
  const { bots } = await api.get('/admin/bots');

  if (!bots.length) return el('div.card.card-pad-lg', {}, empty('bot', 'No bots yet', 'They will appear here as customers deploy.'));

  return el('div.card', { style: { padding: '0', overflowX: 'auto' } },
    el('table.data-table', {},
      el('thead', {}, el('tr', {}, ['Bot', 'Owner', 'Platform', 'Status', 'Restarts', 'Updated'].map((h) => el('th', {}, h)))),
      el('tbody', {}, bots.map((bot) => el('tr', {},
        el('td', {}, el('div.row', {},
          el('div.bot-avatar.bot-avatar-sm', {}, botAvatar(bot.icon, { size: 22 })),
          el('div', {},
            el('div.small.strong', {}, bot.name),
            el('div.tiny.faint.mono', {}, bot.id),
          ),
        )),
        el('td.small.dim', {}, bot.owner.email),
        el('td.small', {}, bot.platformLabel),
        el('td', {}, statusChip(bot.status)),
        el('td', {}, `${bot.restart_count}`),
        el('td.small.dim', {}, timeAgo(bot.updated_at)),
      ))),
    ),
  );
}

/* ── invoices ──────────────────────────────────────────────────────────── */

async function invoicesPanel() {
  const { invoices } = await api.get('/admin/invoices');

  if (!invoices.length) return el('div.card.card-pad-lg', {}, empty('receipt', 'No invoices yet', 'Payments will show up here.'));

  const CHIP = { paid: 'chip-brand', pending: 'chip-warn', failed: 'chip-danger' };

  return el('div.card', { style: { padding: '0', overflowX: 'auto' } },
    el('table.data-table', {},
      el('thead', {}, el('tr', {}, ['Reference', 'Customer', 'Plan', 'Amount', 'Status', 'Date'].map((h) => el('th', {}, h)))),
      el('tbody', {}, invoices.map((invoice) => el('tr', {},
        el('td.mono.tiny', {}, invoice.provider_ref || invoice.id),
        el('td.small', {}, invoice.email),
        el('td.small', {}, `${invoice.plan_id} · ${invoice.cycle}`),
        el('td.small.strong', {}, invoice.amountDisplay),
        el('td', {}, el(`span.chip.${CHIP[invoice.status] || 'chip'}`, {}, invoice.status)),
        el('td.small.dim', {}, dateOf(invoice.paid_at || invoice.created_at)),
      ))),
    ),
  );
}

/* ── audit ─────────────────────────────────────────────────────────────── */

async function auditPanel() {
  const { entries } = await api.get('/admin/audit');

  if (!entries.length) return el('div.card.card-pad-lg', {}, empty('scroll', 'Nothing logged yet', 'Every meaningful action lands here.'));

  return el('div.card', {},
    el('h3.card-title', { style: { marginBottom: '13px' } }, icon('scroll', { size: 16 }), 'Recent activity'),
    el('div.timeline', {}, entries.map((entry) =>
      el('div.tl-item', {},
        el('div.tl-ico', {}, icon(iconForAction(entry.action), { size: 14 })),
        el('div.grow', {},
          el('div.small', {},
            el('span.mono', {}, entry.action),
            entry.target ? el('span.faint.tiny', {}, ` · ${entry.target}`) : null,
          ),
          el('div.tiny.faint', {}, `${entry.email || 'anonymous'} · ${timeAgo(entry.created_at)} · ${entry.ip || '—'}`),
        ),
      ),
    )),
  );
}

const ACTION_ICONS = [
  ['auth', 'key'], ['bot.create', 'sparkle'], ['bot.delete', 'trash'], ['bot.deploy', 'deploy'],
  ['bot.start', 'play'], ['bot.stop', 'stop'], ['bot.restart', 'restart'], ['bot.env', 'lock'],
  ['bot.file', 'folder'], ['billing', 'card'], ['admin', 'crown'],
];
const iconForAction = (action) => ACTION_ICONS.find(([prefix]) => action.startsWith(prefix))?.[1] || 'info';
