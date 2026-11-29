import { api, session, $, $$, el, cedis, toast } from './api.js';
import { icon, hydrateIcons, hydrateLogos } from './icons.js';
import { signalField, shouldAnimate } from './background.js';

// The sign-in page's mark and feature icons are placeholders in auth.html.
hydrateIcons();
hydrateLogos();

// The reassurance rail carries the same ambient field as the landing hero.
const aside = $('#authAside');
if (aside && shouldAnimate()) signalField(aside, { opacity: 0.4 });

const params = new URLSearchParams(location.search);
const site = await api.get('/site').catch(() => ({}));
const privateMode = Boolean(site.privateMode);

// Already signed in? Straight through.
if (session.isSignedIn && !params.has('expired')) location.replace('/app');
if (privateMode && location.pathname.includes('register')) location.replace('/login');

/* The plan someone clicked on the pricing table follows them through signup. */
const intent = {
  plan: params.get('plan'),
  cycle: params.get('cycle') || 'monthly',
};

let mode = !privateMode && (location.pathname.includes('register') || params.has('plan')) ? 'register' : 'login';

const form = $('#authForm');
const notice = $('#authNotice');

/* ── copy per mode ─────────────────────────────────────────────────────── */

const COPY = {
  login: {
    title: 'Welcome back',
    subtitle: 'Sign in to manage your bots.',
    submit: 'Sign in',
    switch: ['New here?', 'Create an account', 'register'],
  },
  register: {
    title: 'Create your account',
    subtitle: 'Two fields and you are in. No card needed yet.',
    submit: 'Create account',
    switch: ['Already have an account?', 'Sign in', 'login'],
  },
};

function render() {
  const copy = COPY[mode];
  $('#authTabs').hidden = privateMode;
  $('#formTitle').textContent = copy.title;
  $('#formSubtitle').textContent = copy.subtitle;
  $('#submitBtn').textContent = copy.submit;

  $('#nameField').hidden = mode === 'login';
  $('#phoneField').hidden = mode === 'login';
  $('#passwordHint').hidden = mode === 'login';
  $('#name').required = mode === 'register';
  $('#password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';

  $$('#authTabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));

  const switchHint = $('#switchHint');
  switchHint.hidden = privateMode;
  if (privateMode) {
    switchHint.replaceChildren();
  } else {
    const [lead, action, target] = copy.switch;
    switchHint.replaceChildren(
      document.createTextNode(`${lead} `),
      el('a', { href: '#', style: { color: 'var(--hi)', fontWeight: '600' }, onclick: (e) => { e.preventDefault(); switchTo(target); } }, action),
    );
  }

  document.title = `${mode === 'login' ? 'Sign in' : 'Create account'} · TimTech`;
}

function switchTo(next) {
  if (privateMode) return;
  const card = $('#authCard');
  if (card) card.classList.remove('switching');

  mode = next;
  const shell = $('.auth-shell');
  if (shell) {
    shell.classList.remove('login-mode', 'register-mode');
    shell.classList.add(`${mode}-mode`);
  }

  notice.replaceChildren();
  render();

  if (card) {
    card.classList.remove('switching');
    void card.offsetWidth;
    card.classList.add('switching');
  }

  $(mode === 'register' ? '#name' : '#email').focus();
}

$$('#authTabs button').forEach((b) => b.addEventListener('click', () => switchTo(b.dataset.mode)));

/* ── messages ──────────────────────────────────────────────────────────── */

function showNotice(message, kind = 'error', glyph = 'alert') {
  notice.replaceChildren(el(`div.alert.alert-${kind}`, {},
    icon(glyph, { size: 17 }),
    el('span', {}, message),
  ));
}

if (params.has('expired')) showNotice('Your session expired. Sign in again to pick up where you left off.', 'warn', 'hourglass');

if (privateMode) {
  const title = $('#authAside h2');
  if (title) title.textContent = 'Your private bot dashboard.';
  $('#authAside .sell-item:last-child')?.remove();
  const note = $('#authAside > p.tiny.faint');
  if (note) note.textContent = 'Single-admin access · Private bot dashboard';
}

/* ── the plan the visitor picked, echoed back so it feels continuous ───── */

if (intent.plan && !privateMode) {
  api.get('/billing/plans').then(({ plans, cycles }) => {
    const plan = plans.find((p) => p.id === intent.plan);
    if (!plan) return;
    const cycle = cycles.find((c) => c.id === intent.cycle) || cycles[0];
    const price = plan.prices[cycle.id] ?? plan.prices.monthly;

    $('#planPreview').replaceChildren(
      el('div.card.plan-preview', { style: { padding: '15px 18px' } },
        el('div.row-between', {},
          el('div', {},
            el('div.small.faint', {}, 'You picked'),
            el('div.row-tight', { style: { fontWeight: '650' } },
              icon(plan.icon, { size: 15 }),
              `${plan.name} — ${cedis(price)}${cycle.short}`),
          ),
          el('span.chip.chip-brand', {}, 'Ready at checkout'),
        ),
      ),
    );
  }).catch(() => { /* the preview is a nicety, not a requirement */ });
}

/* ── submit ────────────────────────────────────────────────────────────── */

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#submitBtn');
  const data = Object.fromEntries(new FormData(form));

  if (mode === 'register' && (data.password || '').length < 8) {
    return showNotice('Use at least 8 characters for your password.');
  }

  button.disabled = true;
  button.replaceChildren(el('span.spinner'), document.createTextNode(mode === 'login' ? ' Signing in…' : ' Creating…'));

  try {
    const payload = mode === 'login'
      ? { email: data.email, password: data.password }
      : { name: data.name, email: data.email, password: data.password, phone: data.phone || undefined };

    const result = await api.post(`/auth/${mode}`, payload, { quiet: true });
    session.save(result);

    toast(mode === 'login' ? `Welcome back, ${result.user.name.split(' ')[0]}!` : 'Account created', 'ok');

    // Land people straight on checkout when they arrived from a pricing card.
    const next = intent.plan ? `/app#/billing?plan=${intent.plan}&cycle=${intent.cycle}` : '/app';
    setTimeout(() => location.replace(next), 350);
  } catch (err) {
    showNotice(err.message);
    button.disabled = false;
    button.textContent = COPY[mode].submit;
    $('#password').select();
  }
});

render();
$(mode === 'register' ? '#name' : '#email').focus();
