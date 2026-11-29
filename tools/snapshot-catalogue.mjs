/**
 * Freeze the plan catalogue and site config into static JSON.
 *
 * The landing page reads pricing from the API. On a static deploy there is no
 * API, so it would show an error where the prices should be. This writes the
 * same payloads to disk at build time and the client falls back to them, which
 * means the marketing site is fully readable with no backend at all — and
 * still picks up live prices the moment one is reachable.
 *
 *   node tools/snapshot-catalogue.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const { catalogue } = await import('../src/services/billing.service.js');
const { PLATFORMS } = await import('../src/services/bot.service.js');
const { currencies, BASE } = await import('../src/currency.js');

const out = path.resolve('public/assets/data');
fs.mkdirSync(out, { recursive: true });

const plans = catalogue();
fs.writeFileSync(path.join(out, 'plans.json'), JSON.stringify(plans, null, 2));

fs.writeFileSync(path.join(out, 'site.json'), JSON.stringify({
  name: 'TimTech',
  tagline: 'Bot hosting for builders, everywhere.',
  baseCurrency: BASE,
  defaultCurrency: process.env.DEFAULT_CURRENCY || 'GHS',
  currencies: currencies(),
  support: {
    whatsapp: process.env.SUPPORT_WHATSAPP || '+233000000000',
    email: process.env.SUPPORT_EMAIL || 'support@timtech.io',
  },
  platforms: PLATFORMS,
  // A static snapshot cannot know the visitor's country; the browser works it
  // out from its own timezone instead.
  country: null,
  suggestedCurrency: null,
  static: true,
}, null, 2));

console.log(`wrote plans.json (${plans.plans.length} plans) and site.json to ${out}`);
process.exit(0);
