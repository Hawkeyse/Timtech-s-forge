/**
 * TimTech plan catalogue — the single source of truth.
 *
 * A plan sizes ONE bot. Every bot carries its own subscription, so somebody
 * running three bots holds three subscriptions and can put each on whatever
 * plan that bot actually needs — a heavy Discord bot on Pro, a small
 * scheduler on Starter — instead of buying one bundle sized for the largest.
 *
 * Prices are in PESEWAS (₵1 = 100p) because Ghana cedis are the settlement
 * currency; every other currency on the site is a display conversion of these
 * numbers (see src/currency.js). Integer minor units mean no float ever
 * touches a price.
 *
 * `icon` values are Lucide icon names resolved by the client icon set.
 */

const c = (cedis) => Math.round(cedis * 100);

export const CYCLES = {
  monthly: { id: 'monthly', label: 'Monthly', short: '/mo', months: 1 },
  biannual: { id: 'biannual', label: '6 Months', short: '/6mo', months: 6 },
  yearly: { id: 'yearly', label: '1 Year', short: '/yr', months: 12 },
};

export const PLANS = [
  {
    id: 'trial',
    name: '7-Day Trial',
    icon: 'ticket',
    tier: 0,
    tagline: 'Try one bot for a week before you commit.',
    kind: 'trial',
    popular: false,
    sort: 0,
    limits: { ramMb: 512, cpu: 1, diskMb: 1024, backups: false, priority: false },
    prices: { monthly: c(10), biannual: null, yearly: null },
    trialDays: 7,
    features: [
      { icon: 'memory', text: '512 MB RAM' },
      { icon: 'drive', text: '1 GB storage' },
      { icon: 'clock', text: '7 days of full access' },
      { icon: 'upload', text: 'Upload a ZIP and go' },
      { icon: 'restart', text: 'Auto-restart on crash' },
      { icon: 'terminal', text: 'Live console & logs' },
    ],
  },
  {
    id: 'starter',
    name: 'Starter',
    icon: 'bot',
    tier: 1,
    tagline: 'One small bot, online around the clock.',
    kind: 'standard',
    popular: false,
    sort: 1,
    limits: { ramMb: 512, cpu: 1, diskMb: 1024, backups: false, priority: false },
    prices: { monthly: c(15), biannual: c(80), yearly: c(150) },
    features: [
      { icon: 'memory', text: '512 MB RAM' },
      { icon: 'drive', text: '1 GB storage' },
      { icon: 'cpu', text: '1 vCPU (shared)' },
      { icon: 'moon', text: '24/7 uptime' },
      { icon: 'restart', text: 'Auto-restart' },
      { icon: 'terminal', text: 'Console & logs' },
      { icon: 'lock', text: 'Encrypted environment variables' },
    ],
  },
  {
    id: 'basic',
    name: 'Basic',
    icon: 'layers',
    tier: 2,
    tagline: 'The sweet spot — where most bots live.',
    kind: 'standard',
    popular: true,
    sort: 2,
    limits: { ramMb: 1024, cpu: 1, diskMb: 3072, backups: false, priority: false },
    prices: { monthly: c(25), biannual: c(135), yearly: c(250) },
    features: [
      { icon: 'memory', text: '1 GB RAM' },
      { icon: 'drive', text: '3 GB storage' },
      { icon: 'sparkle', text: 'Custom bot icons' },
      { icon: 'cpu', text: '1 vCPU' },
      { icon: 'moon', text: '24/7 uptime' },
      { icon: 'restart', text: 'Auto-restart' },
      { icon: 'terminal', text: 'Live console streaming' },
      { icon: 'lock', text: 'Encrypted environment variables' },
      { icon: 'git', text: 'Git deployment' },
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    icon: 'gauge',
    tier: 3,
    tagline: 'A serious bot carrying real traffic.',
    kind: 'standard',
    popular: false,
    sort: 3,
    limits: { ramMb: 2048, cpu: 2, diskMb: 5120, backups: true, priority: true },
    prices: { monthly: c(40), biannual: c(210), yearly: c(400) },
    features: [
      { icon: 'memory', text: '2 GB RAM' },
      { icon: 'drive', text: '5 GB storage' },
      { icon: 'cpu', text: '2 vCPU' },
      { icon: 'trending', text: 'Priority resources' },
      { icon: 'restart', text: 'Auto-restart' },
      { icon: 'terminal', text: 'Live logs & history' },
      { icon: 'git', text: 'Git deployment' },
      { icon: 'database', text: 'Automatic backups' },
      { icon: 'activity', text: 'Advanced monitoring' },
    ],
  },
  {
    id: 'business',
    name: 'Business',
    icon: 'server',
    tier: 4,
    tagline: 'The big one. Everything we can give a single bot.',
    kind: 'standard',
    popular: false,
    sort: 4,
    limits: { ramMb: 4096, cpu: 4, diskMb: 10240, backups: true, priority: true },
    prices: { monthly: c(60), biannual: c(320), yearly: c(600) },
    features: [
      { icon: 'memory', text: '4 GB RAM' },
      { icon: 'drive', text: '10 GB storage' },
      { icon: 'cpu', text: '2–4 vCPU' },
      { icon: 'trending', text: 'Priority resources' },
      { icon: 'database', text: 'Automatic backups' },
      { icon: 'activity', text: 'Advanced monitoring' },
      { icon: 'headset', text: 'Priority support' },
      { icon: 'gauge', text: 'Higher CPU limits' },
    ],
  },
];

export const getPlan = (id) => PLANS.find((p) => p.id === id) || null;

/**
 * What a bot with no active subscription gets: no CPU or memory (it cannot
 * run at all), and just enough disk to upload its code and look around before
 * paying. Deliberately small — an account may hold a few unpaid drafts, and
 * they should not add up to real storage.
 */
export const NO_PLAN_LIMITS = { ramMb: 0, cpu: 0, diskMb: 64, backups: false, priority: false };

/** Price for a plan+cycle in pesewas, or null when that cycle isn't offered. */
export function priceOf(planId, cycle) {
  const plan = getPlan(planId);
  if (!plan) return null;
  return plan.prices[cycle] ?? null;
}

/** How much a longer cycle saves against paying monthly, as { amount, percent }. */
export function savingsOf(plan, cycle) {
  const months = CYCLES[cycle]?.months ?? 1;
  const price = plan.prices[cycle];
  if (!price || months === 1) return null;
  const full = plan.prices.monthly * months;
  const amount = full - price;
  if (amount <= 0) return null;
  return { amount, percent: Math.round((amount / full) * 100) };
}

export default PLANS;
