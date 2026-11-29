/**
 * TimTech client core — the only place that talks to the server, plus the
 * handful of DOM helpers every page shares.
 */
import { icon as svgIcon } from './icons.js';

const TOKEN_KEY = 'timtech.token';
const USER_KEY = 'timtech.user';

export const session = {
  get token() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  get user() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; }
  },
  get isSignedIn() { return Boolean(this.token); },

  save({ token, user }) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch { /* private browsing — the session simply won't persist */ }
  },

  clear() {
    try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch { /* ignore */ }
  },
};

export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Where the API lives.
 *
 * Same origin by default. A static deploy (the marketing site on a CDN, the
 * platform on a VPS) sets `window.TIMTECH_API` to the platform's origin and
 * everything else here is unchanged.
 */
export const apiBase = () => {
  const override = typeof window !== 'undefined' ? window.TIMTECH_API : null;
  return override ? `${String(override).replace(/\/+$/, '')}/api` : '/api';
};

/**
 * Read-only payloads that were baked out at build time. When the platform is
 * not reachable — a static host with no backend — the marketing pages still
 * render real prices instead of an error.
 */
const STATIC_FALLBACK = {
  '/billing/plans': '/assets/data/plans.json',
  '/site': '/assets/data/site.json',
};

async function staticFallback(path) {
  const file = STATIC_FALLBACK[path.split('?')[0]];
  if (!file) return null;
  try {
    const res = await fetch(file);
    return res.ok ? res.json() : null;
  } catch {
    return null;
  }
}

async function request(method, path, body, options = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session.token) headers.Authorization = `Bearer ${session.token}`;

  let res;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: options.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;

    // No platform behind this page. For the handful of read-only payloads we
    // baked out at build time, serve those rather than failing.
    if (method === 'GET') {
      const fallback = await staticFallback(path);
      if (fallback) return fallback;
    }
    throw new ApiError('Network unreachable — check your connection.', { status: 0, code: 'offline' });
  }

  const payload = res.status === 204 ? {} : await res.json().catch(() => ({}));

  if (!res.ok) {
    // A static host answers /api/* with its own 404 page, not an API error.
    if (method === 'GET' && (res.status === 404 || res.status === 405)) {
      const fallback = await staticFallback(path);
      if (fallback) return fallback;
    }

    // An expired token should land you on the sign-in page, not in a dead UI.
    if (res.status === 401 && session.isSignedIn && !options.quiet) {
      session.clear();
      location.href = '/login?expired=1';
    }
    // A 404 on an API call from a page served by a static host means there is
    // no platform behind it. "Request failed (404)" would send somebody
    // hunting for a bug that is really a missing backend.
    const message = payload.error?.message
      || (res.status === 404 && !payload.error
        ? 'The TimTech platform is not reachable from here. This is the public site; sign in on your platform URL.'
        : `Request failed (${res.status})`);

    throw new ApiError(message, {
      status: res.status,
      code: payload.error?.code || (res.status === 404 ? 'no_backend' : undefined),
      details: payload.error?.details,
    });
  }
  return payload;
}

export const api = {
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, body, options) => request('POST', path, body ?? {}, options),
  put: (path, body, options) => request('PUT', path, body ?? {}, options),
  patch: (path, body, options) => request('PATCH', path, body ?? {}, options),
  // DELETE carries a body for batch operations (deleting several paths).
  del: (path, options) => request('DELETE', path, options?.body, options),
};

/* ── DOM helpers ───────────────────────────────────────────────────────── */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny hyperscript: el('div.card', { onclick }, child, child). */
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');

  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = [node.className, value].filter(Boolean).join(' ');
    else if (key === 'style' && typeof value === 'object') {
      // setProperty, not Object.assign — custom properties (--accent) need it.
      for (const [prop, val] of Object.entries(value)) {
        prop.startsWith('--') ? node.style.setProperty(prop, val) : (node.style[prop] = val);
      }
    }
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : value);
  }

  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); return node; };

/* ── formatting ────────────────────────────────────────────────────────── */

/**
 * Money. Prices are pesewas (₵1 = 100p) and GHS is the settlement currency;
 * every other currency here is a display conversion with an explicit note at
 * checkout, so nobody is surprised by what they are actually charged.
 */
const CURRENCY_KEY = 'timtech.currency';

export const currency = {
  base: 'GHS',
  table: { GHS: { code: 'GHS', symbol: '₵', rate: 1, round: 1, locale: 'en-GH', name: 'Ghana Cedi' } },

  /** Seed the rate table from /billing/plans or /site. */
  load({ base, currencies }) {
    if (base) this.base = base;
    if (currencies?.length) this.table = Object.fromEntries(currencies.map((c) => [c.code, c]));
    return this;
  },

  get list() { return Object.values(this.table); },

  get code() {
    try {
      const chosen = localStorage.getItem(CURRENCY_KEY);
      if (chosen && this.table[chosen]) return chosen;
    } catch { /* private browsing — fall through to the guess */ }
    return this.guessed && this.table[this.guessed] ? this.guessed : this.base;
  },

  /** Did the visitor pick this, or did we guess it? */
  get isChosen() {
    try { return Boolean(this.table[localStorage.getItem(CURRENCY_KEY)]); } catch { return false; }
  },

  set(code) {
    if (!this.table[code]) return;
    try { localStorage.setItem(CURRENCY_KEY, code); } catch { /* session-only */ }
  },

  /**
   * Work out which currency this visitor probably thinks in.
   *
   * No IP lookup: the browser's own timezone already says which country it is
   * in, and it costs nothing, works offline, and never sends anyone's address
   * to a third party. `hint` is whatever the server's proxy already knew, and
   * wins when present because it is the more reliable of the two.
   *
   * An explicit choice always beats a guess — this only fills a blank.
   */
  detect(hint) {
    if (hint && this.table[hint]) { this.guessed = hint; return this.guessed; }

    const country = countryFromBrowser();
    const guess = country ? COUNTRY_CURRENCY[country] : null;
    this.guessed = guess && this.table[guess] ? guess : null;
    return this.guessed;
  },

  guessed: null,

  get isBase() { return this.code === this.base; },
};

/**
 * The same country → currency table the server keeps, for the case where no
 * proxy told us. Canada maps to USD deliberately: there is no CAD rate, and a
 * dollar figure reads better to a Canadian than cedis do.
 */
const COUNTRY_CURRENCY = {
  GH: 'GHS',
  NG: 'NGN',
  KE: 'KES',
  ZA: 'ZAR',
  US: 'USD', CA: 'USD', AU: 'USD', NZ: 'USD', SG: 'USD', AE: 'USD', IN: 'USD',
  GB: 'GBP',
  IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR',
  PT: 'EUR', AT: 'EUR', FI: 'EUR', GR: 'EUR',
};

/** A few timezones are worth naming directly; the rest come from the locale. */
const ZONE_COUNTRY = {
  'Africa/Accra': 'GH', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE',
  'Africa/Johannesburg': 'ZA', 'Europe/London': 'GB', 'Europe/Dublin': 'IE',
};

function countryFromBrowser() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (ZONE_COUNTRY[zone]) return ZONE_COUNTRY[zone];

    // `America/Toronto` and friends: the region prefix narrows it, and the
    // browser's locale finishes the job (`en-CA` → CA).
    const locale = navigator.languages?.[0] || navigator.language || '';
    const region = locale.split('-')[1];
    if (region && region.length === 2) return region.toUpperCase();

    if (zone?.startsWith('America/')) return 'US';
    if (zone?.startsWith('Europe/')) return 'IE';
  } catch { /* Intl is missing or blocked — the base currency is fine */ }
  return null;
}

/** Format pesewas in the viewer's chosen currency. */
export function money(pesewas, { code = currency.code, decimals = 'auto' } = {}) {
  const meta = currency.table[code] || currency.table[currency.base];
  const raw = ((pesewas || 0) / 100) * (meta.rate ?? 1);
  const value = code === currency.base ? raw : Math.round(raw / (meta.round || 1)) * (meta.round || 1);
  const dp = decimals === 'auto' ? !Number.isInteger(value) : decimals;
  return `${meta.symbol}${value.toLocaleString(meta.locale || 'en-GB', {
    minimumFractionDigits: dp ? 2 : 0,
    maximumFractionDigits: dp ? 2 : 0,
  })}`;
}

/** Always the real, billed amount — used wherever we must not paraphrase. */
export const cedis = (pesewas) => money(pesewas, { code: currency.base });

export function duration(ms) {
  if (!ms || ms < 1000) return '—';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${String(h).padStart(2, '0')}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${s}s`;
}

export function timeAgo(ts) {
  if (!ts) return 'never';
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'just now';
  const table = [[86_400_000, 'd'], [3_600_000, 'h'], [60_000, 'm']];
  for (const [unit, suffix] of table) {
    if (diff >= unit) return `${Math.floor(diff / unit)}${suffix} ago`;
  }
  return 'just now';
}

// Dates follow the reader's own locale — this is not a Ghana-only product.
export const dateOf = (ts) =>
  ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const clockOf = (ts) =>
  new Date(ts).toLocaleTimeString('en-GB', { hour12: false });

export const bytes = (n) => {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
};

/* ── toasts ────────────────────────────────────────────────────────────── */

let toastHost;

export function toast(message, kind = 'ok', { icon, timeout = 4200 } = {}) {
  if (!toastHost) {
    toastHost = el('div.toasts', { role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const fallback = { ok: 'checkCircle', error: 'alert', info: 'info' };
  const node = el(`div.toast.toast-${kind}`, {},
    svgIcon(icon || fallback[kind] || 'info', { size: 16 }),
    el('span.grow', {}, message),
  );
  toastHost.append(node);

  const dismiss = () => {
    node.classList.add('out');
    node.addEventListener('animationend', () => node.remove(), { once: true });
  };
  node.addEventListener('click', dismiss);
  setTimeout(dismiss, timeout);
  return node;
}

/* ── modal ─────────────────────────────────────────────────────────────── */

/**
 * @param {{title:string, icon?:string, body:Node, actions:Array, wide?:boolean}} spec
 * `icon` is an icon name from icons.js, rendered beside the title.
 * Actions are { label, kind, onClick } — return false from onClick to keep it open.
 */
export function modal({ title, icon, subtitle, body, actions = [], wide = false }) {
  const backdrop = el('div.modal-backdrop');
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    removeEventListener('hashchange', close);
  };
  const onKey = (e) => e.key === 'Escape' && close();

  // A link inside the dialog ("see plans") changes the route; the dialog must
  // not be left floating over the page it navigated to.
  addEventListener('hashchange', close);

  const buttons = actions.map((action) =>
    el(`button.btn${action.kind ? `.btn-${action.kind}` : ''}`, {
      type: 'button',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.setAttribute('aria-busy', 'true');
        button.disabled = true;
        try {
          if ((await action.onClick?.(close)) !== false) close();
        } finally {
          button.removeAttribute('aria-busy');
          button.disabled = false;
        }
      },
    }, action.label),
  );

  backdrop.append(
    el(`div.modal${wide ? '.modal-wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div.modal-head', {},
        icon ? el('span.modal-ico', {}, svgIcon(icon, { size: 18 })) : null,
        el('div.grow', {},
          el('h3', {}, title),
          subtitle && el('p.small.dim', { style: { marginTop: '5px' } }, subtitle),
        ),
        el('button.btn.btn-ghost.btn-icon', { type: 'button', 'aria-label': 'Close', onclick: close },
          svgIcon('close', { size: 15 })),
      ),
      el('div.modal-body', {}, body),
      buttons.length ? el('div.modal-foot', {}, buttons) : null,
    ),
  );

  backdrop.addEventListener('click', (e) => e.target === backdrop && close());
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  setTimeout(() => backdrop.querySelector('input, textarea, select, button')?.focus(), 60);
  return { close, node: backdrop };
}

/** `body` takes precedence over `message` when the question needs detail. */
export const confirmDialog = ({ title, message, body, confirmLabel = 'Confirm', icon = 'alert', danger = true }) =>
  new Promise((resolve) => {
    let decided = false;
    const settle = (answer) => { if (!decided) { decided = true; resolve(answer); } };

    const dialog = modal({
      title, icon,
      body: body || el('p.dim', {}, message),
      actions: [
        { label: 'Cancel', kind: 'ghost', onClick: () => settle(false) },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => settle(true) },
      ],
    });

    // Dismissing with Escape, the close button or the backdrop all count as "no".
    const observer = new MutationObserver(() => {
      if (document.body.contains(dialog.node)) return;
      observer.disconnect();
      settle(false);
    });
    observer.observe(document.body, { childList: true });
  });

/* ── misc ──────────────────────────────────────────────────────────────── */

/** Fires once when an element scrolls into view — used for section reveals. */
export function revealOnScroll(selector = '.reveal') {
  const nodes = $$(selector);
  if (!('IntersectionObserver' in window)) return nodes.forEach((n) => n.classList.add('in'));

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -80px 0px', threshold: 0.05 });

  nodes.forEach((n) => observer.observe(n));
}

export const debounce = (fn, ms = 250) => {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
};
