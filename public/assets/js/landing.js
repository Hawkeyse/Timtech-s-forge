import { api, session, $, $$, el, clear, money, currency, revealOnScroll } from './api.js';
import { icon, hydrateIcons, hydrateLogos } from './icons.js';
import { signalField, spotlight, countUp, shouldAnimate } from './background.js';
import { logo3d } from './logo3d.js';

/* ── static chrome ─────────────────────────────────────────────────────── */

hydrateIcons();
hydrateLogos();

const nav = $('#nav');
const onScroll = () => nav.classList.toggle('stuck', window.scrollY > 12);
onScroll();
addEventListener('scroll', onScroll, { passive: true });

const navToggle = $('#navToggle');
navToggle.addEventListener('click', () => {
  const open = $('#navLinks').classList.toggle('open');
  navToggle.setAttribute('aria-expanded', String(open));
});
$$('#navLinks a').forEach((a) => a.addEventListener('click', () => $('#navLinks').classList.remove('open')));

// Signed-in visitors get a dashboard link instead of "sign in / get started".
if (session.isSignedIn) {
  $$('[data-auth="out"]').forEach((n) => n.classList.add('hidden'));
  $$('[data-auth="in"]').forEach((n) => n.classList.remove('hidden'));
}

$('#year').textContent = new Date().getFullYear();

/* ── hero console: a scripted replay of a real deploy ──────────────────── */

const SCRIPT = [
  ['t', '$ timtech deploy music-bot'],
  ['info', 'Cloning github.com/you/music-bot (main)'],
  ['t', '  Receiving objects: 100% (247/247), done.'],
  ['info', 'Installing dependencies — npm install'],
  ['t', '  added 128 packages in 14s'],
  ['ok', 'Deploy finished'],
  ['ok', 'Starting — npm start'],
  ['t', '  discord.js v14.16.3'],
  ['ok', 'Logged in as MusicBot#4471'],
  ['info', 'Connected to 38 servers · 12,904 members'],
  ['t', '  /play requested in #general'],
  ['warn', 'Rate limited by API — backing off 2s'],
  ['ok', 'Now playing: track 1 of 12'],
  ['t', '  /queue requested in #general'],
];

const consoleBody = $('#consoleDemo');
let cursor = 0;

function pushLine() {
  const [kind, text] = SCRIPT[cursor % SCRIPT.length];
  const time = new Date().toLocaleTimeString('en-GB', { hour12: false });
  consoleBody.append(el(`div.console-line.${kind}`, {}, el('span.t', {}, `${time} `), text));
  while (consoleBody.children.length > 11) consoleBody.firstChild.remove();
  cursor++;
}

for (let i = 0; i < 7; i++) pushLine();
consoleBody.append(el('div.console-line', {}, el('span.caret')));

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  setInterval(() => {
    consoleBody.lastChild?.remove();
    pushLine();
    consoleBody.append(el('div.console-line', {}, el('span.caret')));
  }, 2300);

  // Drifting numbers read as a live process, not a screenshot.
  setInterval(() => {
    $('#statMem').textContent = `${Math.round(168 + Math.random() * 42)} MB`;
    $('#statCpu').textContent = `${(0.6 + Math.random() * 4).toFixed(1)}%`;
  }, 2600);
}

/* ── pricing ───────────────────────────────────────────────────────────── */

const state = { catalogue: null, cycle: 'monthly' };

const CYCLE_ICON = { monthly: 'calendar', biannual: 'calendarSix', yearly: 'yearPlus' };

async function loadPricing() {
  try {
    state.catalogue = await api.get('/billing/plans');
    currency.load(state.catalogue);

    // Show prices in money this visitor thinks in, unless they have already
    // chosen. The server's hint (from a proxy header) beats the browser's.
    currency.detect(state.siteHint);
  } catch {
    $('#planGrid').replaceChildren(
      el('div.alert.alert-error', {},
        icon('alert', { size: 17, className: 'alert-icon' }),
        el('span', {}, 'We could not load pricing just now. Refresh the page and it should come back.'),
      ),
    );
    return;
  }
  renderCurrencies();
  renderCycles();
  renderPlans();
  renderCompare();
  renderTrial();

  // The plan cards are built above, so their pointer tracking is attached
  // here rather than at boot.
  spotlight('.plan.spotlight');
}

function renderCurrencies() {
  const select = clear($('#currencySelect'));
  for (const c of state.catalogue.currencies) {
    select.append(el('option', { value: c.code, selected: c.code === currency.code || undefined },
      `${c.symbol} ${c.code}`));
  }
  select.onchange = () => {
    currency.set(select.value);
    renderPlans();
    renderTrial();
    renderCurrencyNote();
    spotlight('.plan.spotlight');
  };
  renderCurrencyNote();
}

function renderCurrencyNote() {
  const note = $('#currencyNote');
  if (currency.isBase) {
    note.textContent = 'Prices are charged in Ghana cedis (GHS). Mobile money and international cards accepted.';
    return;
  }
  const guessed = !currency.isChosen ? 'We guessed this from your region — change it any time. ' : '';
  note.textContent = `${guessed}Shown in ${currency.code} as a guide — you are billed the ${currency.base} amount, and your bank or wallet applies its own rate.`;
}

function renderCycles() {
  const host = clear($('#cycleToggle'));
  for (const cycle of state.catalogue.cycles) {
    host.append(el('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(cycle.id === state.cycle),
      onclick: () => { state.cycle = cycle.id; renderCycles(); renderPlans(); spotlight('.plan.spotlight'); },
    }, icon(CYCLE_ICON[cycle.id], { size: 14 }), cycle.label));
  }

  const best = state.catalogue.plans
    .map((p) => p.savings?.[state.cycle]?.percent || 0)
    .reduce((a, b) => Math.max(a, b), 0);

  $('#saveNote').replaceChildren(
    best
      ? el('span', {}, 'Save up to ', el('b', {}, `${best}%`), ' against paying monthly')
      : el('span', {}, 'Pay for 6 or 12 months and save up to 17%'),
  );
}

function renderPlans() {
  const host = clear($('#planGrid'));

  for (const plan of state.catalogue.plans.filter((p) => p.kind !== 'trial')) {
    const price = plan.prices[state.cycle];
    const savings = plan.savings?.[state.cycle];
    const cycleMeta = state.catalogue.cycles.find((c) => c.id === state.cycle);
    const perMonth = price ? Math.round(price / cycleMeta.months) : null;

    host.append(el(`article.plan${plan.popular ? '.plan-featured' : '.spotlight'}`, {},
      plan.popular ? el('span.plan-flag', {}, 'Most popular') : null,

      el('div.plan-head', {},
        el('div.plan-name', {}, icon(plan.icon, { size: 18 }), el('span', {}, plan.name)),
        el('p.plan-tagline', {}, plan.tagline),
      ),

      el('div.plan-price', {},
        el('div.plan-amount', {},
          el('b', {}, price == null ? '—' : money(price)),
          el('i', {}, cycleMeta.short),
        ),
        el('p.plan-sub', {},
          state.cycle === 'monthly'
            ? 'Billed monthly · cancel any time'
            : [`≈ ${money(perMonth)}/month · `, savings ? el('b', {}, `save ${money(savings.amount)}`) : 'billed once'],
        ),
      ),

      el('a.btn.btn-block' + (plan.popular ? '' : '.btn-ghost'), {
        href: `/register?plan=${plan.id}&cycle=${state.cycle}`,
      }, plan.popular ? 'Get started' : `Choose ${plan.name}`),

      el('ul.plan-features', {}, plan.features.map((f) =>
        el('li', {}, icon(f.icon, { size: 15 }), el('span', {}, f.text)),
      )),
    ));
  }
}

function renderTrial() {
  const trial = state.catalogue.plans.find((p) => p.kind === 'trial');
  if (!trial) return;

  $('#trialBanner').replaceChildren(
    el('div', {},
      el('h3', {}, icon('ticket', { size: 18 }), `${trial.name} — ${money(trial.prices.monthly)} once`),
      el('p.small.dim', { style: { marginTop: '6px' } },
        'Full access for seven days: 1 bot, 512 MB RAM, live console and auto-restart. One per account, no card stored.'),
    ),
    el('a.btn.btn-primary', { href: '/register?plan=trial&cycle=monthly' },
      'Try it for a week', icon('arrowRight', { size: 15 })),
  );
}

/* ── comparison table ──────────────────────────────────────────────────── */

// Plans size one bot, so there is no "how many bots" row — you buy a plan
// per bot and mix sizes freely.
const ROWS = [
  ['memory', 'RAM', (p) => (p.limits.ramMb >= 1024 ? `${p.limits.ramMb / 1024} GB` : `${p.limits.ramMb} MB`)],
  ['drive', 'Storage', (p) => (p.limits.diskMb >= 1024 ? `${p.limits.diskMb / 1024} GB` : `${p.limits.diskMb} MB`)],
  ['cpu', 'vCPU', (p) => (p.id === 'business' ? '2–4' : `${p.limits.cpu}`)],
  ['upload', 'Upload a ZIP', () => true],
  ['moon', '24/7 uptime', () => true],
  ['restart', 'Auto-restart', () => true],
  ['terminal', 'Live console', () => true],
  ['lock', 'Encrypted variables', () => true],
  ['git', 'Git auto-deploy', () => true],
  ['sparkle', 'Custom bot icon', (p) => p.tier >= 2],
  ['database', 'Automatic backups', (p) => p.limits.backups],
  ['trending', 'Priority resources', (p) => p.limits.priority],
  ['headset', 'Priority support', (p) => p.id === 'business'],
];

function renderCompare() {
  const plans = state.catalogue.plans.filter((p) => p.kind !== 'trial');
  const table = clear($('#compareTable'));

  table.append(
    el('thead', {}, el('tr', {},
      el('th', {}, 'Feature'),
      plans.map((p) => el('th', {}, el('span', {}, icon(p.icon, { size: 14 }), p.name))),
    )),
    el('tbody', {}, ROWS.map(([iconName, label, value]) =>
      el('tr', {},
        el('td', {}, el('span', {}, icon(iconName, { size: 15 }), label)),
        plans.map((plan) => {
          const result = value(plan);
          if (typeof result === 'boolean') {
            return el(`td.${result ? 'yes' : 'no'}`, {}, result ? icon('check', { size: 15 }) : '—');
          }
          return el('td', {}, result);
        }),
      ),
    )),
  );
}

/* ── support links come from the server, not hard-coded HTML ───────────── */

api.get('/site').then((site) => {
  // If the currency was guessed rather than chosen, and the server had a
  // better idea, re-render prices with it.
  if (!currency.isChosen && site.suggestedCurrency && site.suggestedCurrency !== currency.code) {
    currency.detect(site.suggestedCurrency);
    if (state.catalogue) { renderPlans(); renderTrial(); renderCurrencies(); renderCurrencyNote(); }
  }

  const whatsapp = $('#footerWhatsapp');
  const email = $('#footerEmail');
  whatsapp.href = `https://wa.me/${String(site.support.whatsapp).replace(/\D/g, '')}`;
  whatsapp.target = '_blank';
  whatsapp.rel = 'noopener';
  email.href = `mailto:${site.support.email}`;
}).catch(() => { /* the footer still reads fine without live links */ });

/* ── motion ────────────────────────────────────────────────────────────── */

/**
 * The node field is mounted rather than declared, so a device that should not
 * run it never even creates the canvas — no element, no compositing cost.
 */
if (shouldAnimate()) signalField($('#hero'), { opacity: 0.5 });

/**
 * The mark in three dimensions. It loads its own geometry, so this is fire
 * and forget: if WebGL is missing, the mesh fails to fetch, or motion is
 * reduced, the flat logo already in the markup is what stays on screen.
 */
if (shouldAnimate()) {
  logo3d($('#heroMark')).catch(() => { /* the flat mark is the fallback */ });
}

spotlight('.spotlight');
countUp('.count');

/* ── go ────────────────────────────────────────────────────────────────── */

loadPricing();
revealOnScroll();
revealOnScroll('.reveal-stagger');
