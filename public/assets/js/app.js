import { api, session, $, $$, el, clear, toast, timeAgo, cedis } from './api.js';
import { icon, hydrateIcons, hydrateLogos } from './icons.js';
import { userAvatar } from './avatars.js';
import realtime from './realtime.js';

import overviewView from './views/overview.js';
import botsView from './views/bots.js';
import botDetailView from './views/bot.js';
import billingView from './views/billing.js';
import accountView from './views/account.js';
import adminView from './views/admin.js';

/* ── guard ─────────────────────────────────────────────────────────────── */

if (!session.isSignedIn) location.replace('/login');

// The shell's icons and wordmark live in app.html as placeholders.
hydrateIcons();
hydrateLogos();

/**
 * Shared app state. Views read it; `refreshMe()` is the only thing that
 * writes the user and entitlements, so there is one source of truth.
 */
export const store = {
  user: session.user,
  // Billing is per bot, so the account level is a summary of them rather than
  // a single plan: how many bots, how many are paid for, what renews next.
  account: null,
  site: null,
};

export async function refreshMe() {
  const { user, account } = await api.get('/auth/me');
  store.user = user;
  store.account = account;
  session.save({ user });
  renderChrome();
  return store;
}

/* ── routes ────────────────────────────────────────────────────────────── */

const ROUTES = [
  { path: '/', title: 'Overview', icon: 'dashboard', label: 'Overview', view: overviewView, nav: 'main' },
  { path: '/bots', title: 'My bots', icon: 'bot', label: 'My bots', view: botsView, nav: 'main' },
  { path: '/bots/:id', title: 'Bot', icon: 'bot', view: botDetailView },
  { path: '/billing', title: 'Billing & plan', icon: 'card', label: 'Billing', view: billingView, nav: 'main' },
  { path: '/account', title: 'Account', icon: 'settings', label: 'Account', view: accountView, nav: 'main' },
  { path: '/admin', title: 'Admin', icon: 'crown', label: 'Admin', view: adminView, nav: 'admin', adminOnly: true },
];

function matchRoute(path) {
  for (const route of ROUTES) {
    const routeParts = route.path.split('/').filter(Boolean);
    const pathParts = path.split('/').filter(Boolean);
    if (routeParts.length !== pathParts.length) continue;

    const params = {};
    const matched = routeParts.every((part, i) =>
      part.startsWith(':') ? ((params[part.slice(1)] = decodeURIComponent(pathParts[i])), true) : part === pathParts[i],
    );
    if (matched) return { route, params };
  }
  return { route: ROUTES[0], params: {} };
}

/** `#/bots/abc?tab=console` → { path, params, query } */
function parseHash() {
  const raw = location.hash.slice(1) || '/';
  const [path, search = ''] = raw.split('?');
  return { path: path || '/', query: new URLSearchParams(search) };
}

export const navigate = (to) => { location.hash = to.startsWith('#') ? to.slice(1) : to; };

/* ── view lifecycle ────────────────────────────────────────────────────── */

let leaving = [];

async function renderRoute() {
  // Let the previous view tear down its timers and subscriptions.
  for (const fn of leaving) { try { fn(); } catch { /* keep unmounting */ } }
  leaving = [];

  const { path, query } = parseHash();
  const { route, params } = matchRoute(path);

  if (store.site?.privateMode && ['/billing', '/admin'].includes(route.path)) return navigate('/');
  if (route.adminOnly && store.user?.role !== 'admin') return navigate('/');

  $('#pageTitle').textContent = route.title;
  document.title = `${route.title} · TimTech`;
  markActiveNav(path);
  $('#side').classList.remove('open');
  $('.side-scrim')?.remove();

  const host = clear($('#view'));
  host.append(el('div.skeleton', { style: { height: '110px' } }), el('div.skeleton', { style: { height: '260px' } }));

  const context = {
    params,
    query,
    store,
    navigate,
    reload: renderRoute,
    refreshMe,
    onLeave: (fn) => leaving.push(fn),
  };

  try {
    const node = await route.view(context);
    clear(host).append(node);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } catch (err) {
    clear(host).append(
      el('div.card.card-pad-lg.stack', {},
        el('div.empty', {},
          el('div.empty-icon', {}, icon('alert', { size: 26 })),
          el('h3', {}, 'This page could not load'),
          el('p.dim', {}, err.message),
          el('button.btn.btn-ghost', { onclick: renderRoute }, icon('restart', { size: 15 }), 'Try again'),
        ),
      ),
    );
  }
}

/* ── chrome: sidebar, plan card, avatar ────────────────────────────────── */

function renderChrome() {
  const nav = clear($('#sideNav'));
  const privateMode = Boolean(store.site?.privateMode);

  nav.append(el('div.side-section', {}, 'Workspace'));
  for (const route of ROUTES.filter((r) => r.nav === 'main' && !(privateMode && r.path === '/billing'))) {
    nav.append(navLink(route));
  }

  if (store.user?.role === 'admin' && !privateMode) {
    nav.append(el('div.side-section', {}, 'Staff'));
    for (const route of ROUTES.filter((r) => r.nav === 'admin')) nav.append(navLink(route));
  }

  $('#avatar').replaceChildren(userAvatar(store.user?.avatar, { size: 20 }));
  $('#avatar').title = store.user?.name || 'Account';

  renderPlanCard();
  markActiveNav(parseHash().path);
}

function navLink(route) {
  const link = el('a.side-link', { href: `#${route.path}`, dataset: { path: route.path } },
    el('span.side-ico', {}, icon(route.icon, { size: 17 })),
    el('span', {}, route.label),
  );
  if (route.path === '/bots' && store.account) {
    link.append(el('span.side-badge', {}, String(store.account.bots)));
  }
  return link;
}

function markActiveNav(path) {
  const top = `/${path.split('/').filter(Boolean)[0] || ''}`;
  $$('.side-link[data-path]').forEach((link) => {
    link.classList.toggle('active', link.dataset.path === top || (top === '/' && link.dataset.path === '/'));
  });
}

function renderPlanCard() {
  const host = $('#planCard');
  if (store.site?.privateMode) return host.replaceChildren();
  const account = store.account;
  if (!account) return host.replaceChildren();

  if (!account.bots) {
    return host.replaceChildren(
      el('a.plan-card', { href: '#/bots' },
        el('div.row', {}, icon('bot', { size: 15 }), el('b.small', {}, 'No bots yet')),
        el('p.tiny.dim', {}, 'Create one, upload your code, and pick a plan for it.'),
        el('span.btn.btn-primary.btn-sm.btn-block', {}, 'Create a bot'),
      ),
    );
  }

  if (account.unpaid) {
    return host.replaceChildren(
      el('a.plan-card', { href: '#/billing' },
        el('div.row', {}, icon('ticket', { size: 15 }),
          el('b.small', {}, `${account.unpaid} bot${account.unpaid === 1 ? '' : 's'} need a plan`)),
        el('p.tiny.dim', {}, 'Each bot carries its own plan. Pick one and it comes online.'),
        el('span.btn.btn-primary.btn-sm.btn-block', {}, 'Choose plans'),
      ),
    );
  }

  const pct = account.bots ? Math.round((account.paid / account.bots) * 100) : 0;

  host.replaceChildren(
    el('a.plan-card', { href: '#/billing' },
      el('div.row-between', {},
        el('b.small.row', {}, icon('card', { size: 14 }), `${cedis(account.monthlySpend)}/mo`),
        account.expiringSoon
          ? el('span.chip.chip-warn', { style: { fontSize: '.68rem', padding: '2px 8px' } }, `${account.expiringSoon} due`)
          : el('span.chip.chip-brand', { style: { fontSize: '.68rem', padding: '2px 8px' } }, 'all active'),
      ),
      el('div', {},
        el('div.tiny.dim', { style: { marginBottom: '5px' } },
          `${account.paid} of ${account.bots} bot${account.bots === 1 ? '' : 's'} on a plan`),
        el(`div.meter${account.unpaid ? '.warn' : ''}`, {}, el('i', { style: { width: `${pct}%` } })),
      ),
    ),
  );
}

/* ── notifications ─────────────────────────────────────────────────────── */

let notifOpen = false;

async function toggleNotifications() {
  $('.popover')?.remove();
  if (notifOpen) { notifOpen = false; return; }
  notifOpen = true;

  const { notifications } = await api.get('/notifications').catch(() => ({ notifications: [] }));

  const popover = el('div.popover', {},
    el('div.popover-head', {},
      el('b.small.row', {}, icon('bell', { size: 14 }), 'Notifications'),
      notifications.length
        ? el('button.btn.btn-ghost.btn-sm', { onclick: markAllRead }, 'Mark all read')
        : null,
    ),
    el('div.popover-list', {},
      notifications.length
        ? notifications.map((n) => el(`div.notif${n.read ? '' : '.unread'}`, {},
            el('span.notif-ico', {}, icon(n.icon || 'bell', { size: 16 })),
            el('div', {},
              el('div.small.strong', {}, n.title),
              n.body ? el('div.tiny.dim', { style: { marginTop: '2px' } }, n.body) : null,
              el('div.tiny.faint', { style: { marginTop: '4px' } }, timeAgo(n.created_at)),
            ),
          ))
        : el('div.empty', {}, el('div.empty-icon', {}, icon('inbox', { size: 24 })), el('p.small', {}, 'Nothing here yet.')),
    ),
  );

  $('#bellWrap').append(popover);

  // One outside-click listener, removed as soon as it fires.
  setTimeout(() => document.addEventListener('click', function away(e) {
    if (popover.contains(e.target) || $('#bell').contains(e.target)) return;
    popover.remove();
    notifOpen = false;
    document.removeEventListener('click', away);
  }), 0);
}

async function markAllRead() {
  await api.post('/notifications/read').catch(() => {});
  $('.popover')?.remove();
  notifOpen = false;
  $('.bell-dot')?.remove();
}

async function pollNotifications() {
  try {
    const { unread } = await api.get('/notifications');
    const existing = $('.bell-dot');
    if (unread > 0 && !existing) $('#bell').append(el('span.bell-dot'));
    if (!unread && existing) existing.remove();
  } catch { /* transient — try again next tick */ }
}

/* ── wiring ────────────────────────────────────────────────────────────── */

$('#bell').addEventListener('click', toggleNotifications);
$('#avatar').addEventListener('click', () => navigate('/account'));

$('#burger').addEventListener('click', () => {
  const side = $('#side');
  side.classList.add('open');
  const scrim = el('div.side-scrim', { onclick: () => { side.classList.remove('open'); scrim.remove(); } });
  document.body.append(scrim);
});

$('#signOut').addEventListener('click', () => {
  realtime.disconnect();
  session.clear();
  location.replace(store.site?.privateMode ? '/login' : '/');
});

addEventListener('hashchange', renderRoute);

// A crashed bot should surface even when you are looking at another page.
realtime.on('event', ({ icon, message, type }) => {
  if (type === 'crash') toast(message, 'error', { icon });
});

/* ── boot ──────────────────────────────────────────────────────────────── */

(async function boot() {
  try {
    store.site = await api.get('/site');
  } catch {
    store.site = { privateMode: false };
  }

  try {
    await refreshMe();
  } catch {
    session.clear();
    return location.replace('/login');
  }

  realtime.connect();
  await renderRoute();

  pollNotifications();
  const poll = setInterval(pollNotifications, 45_000);
  addEventListener('beforeunload', () => clearInterval(poll));
})();
