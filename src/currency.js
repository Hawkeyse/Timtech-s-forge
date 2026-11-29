/**
 * Display currencies.
 *
 * TimTech settles in Ghana cedis — that is the currency Paystack charges and
 * the only number that is ever billed. Everything here is presentation: it
 * lets someone in Lagos, Nairobi or London read the price in money they think
 * in, with an explicit "billed in GHS" note so nobody is surprised at checkout.
 *
 * `rate` is units of that currency per 1 GHS. These are indicative and drift —
 * override them with the CURRENCY_RATES env var (JSON) or edit them here, and
 * see README for how to wire a live rate feed.
 */

const DEFAULT_RATES = {
  GHS: 1,
  USD: 0.068,
  NGN: 105,
  KES: 8.8,
  ZAR: 1.22,
  EUR: 0.062,
  GBP: 0.053,
};

const META = {
  GHS: { symbol: '₵', name: 'Ghana Cedi', locale: 'en-GH', round: 1 },
  USD: { symbol: '$', name: 'US Dollar', locale: 'en-US', round: 1 },
  NGN: { symbol: '₦', name: 'Nigerian Naira', locale: 'en-NG', round: 100 },
  KES: { symbol: 'KSh', name: 'Kenyan Shilling', locale: 'en-KE', round: 10 },
  ZAR: { symbol: 'R', name: 'South African Rand', locale: 'en-ZA', round: 1 },
  EUR: { symbol: '€', name: 'Euro', locale: 'en-IE', round: 1 },
  GBP: { symbol: '£', name: 'Pound Sterling', locale: 'en-GB', round: 1 },
};

function loadRates() {
  if (!process.env.CURRENCY_RATES) return DEFAULT_RATES;
  try {
    return { ...DEFAULT_RATES, ...JSON.parse(process.env.CURRENCY_RATES), GHS: 1 };
  } catch {
    return DEFAULT_RATES; // a malformed override must not take pricing down
  }
}

const RATES = loadRates();

export const BASE = 'GHS';

/** The catalogue the client renders its currency switcher from. */
export const currencies = () =>
  Object.entries(META).map(([code, meta]) => ({
    code,
    symbol: meta.symbol,
    name: meta.name,
    locale: meta.locale,
    round: meta.round,
    rate: RATES[code] ?? 1,
    base: code === BASE,
  }));

/**
 * Convert pesewas → the target currency's major unit, rounded to something a
 * human would actually see on a price tag (₦2,600 not ₦2,587.41).
 */
export function convert(pesewas, code = BASE) {
  const rate = RATES[code] ?? 1;
  const meta = META[code] || META[BASE];
  const value = (pesewas / 100) * rate;
  if (code === BASE) return value;
  return Math.round(value / meta.round) * meta.round;
}

export function format(pesewas, code = BASE) {
  const meta = META[code] || META[BASE];
  const value = convert(pesewas, code);
  const decimals = code === BASE ? !Number.isInteger(value) : meta.round < 1;
  return `${meta.symbol}${value.toLocaleString(meta.locale, {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  })}`;
}

export const isSupported = (code) => Object.hasOwn(META, code);

/* ── guessing the visitor's currency ───────────────────────────────────── */

/**
 * Country → the currency somebody there most likely thinks in. Only the
 * currencies we actually list can be guessed; anywhere else falls back to the
 * settlement currency, which is always correct if not always familiar.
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

/**
 * Which currency to show someone in `country`, or null if we have no better
 * idea than the default.
 *
 * Canada is deliberately mapped to USD rather than CAD: we do not carry a CAD
 * rate, and showing a Canadian a dollar figure they can reason about beats
 * showing them cedis. The checkout note always says what is really charged.
 */
export function currencyForCountry(country) {
  const code = COUNTRY_CURRENCY[String(country || '').toUpperCase()];
  return code && isSupported(code) ? code : null;
}

/**
 * The visitor's country, taken from whatever the proxy in front of us already
 * knows. We deliberately do not call a geolocation API: that would mean
 * handing every visitor's IP address to a third party, for a currency label.
 * Behind Cloudflare (or Vercel, or Fly) the country arrives free in a header;
 * without one, the browser works it out from its own timezone instead.
 */
export function countryFromRequest(req) {
  const header = (name) => req.get?.(name) || req.headers?.[name.toLowerCase()];
  const country =
    header('cf-ipcountry') ||          // Cloudflare
    header('x-vercel-ip-country') ||   // Vercel
    header('fly-client-country') ||    // Fly.io
    header('x-country-code') ||        // generic proxies
    header('x-appengine-country');     // Google

  if (!country || country === 'XX' || country === 'T1') return null;
  return String(country).toUpperCase().slice(0, 2);
}
