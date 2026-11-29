import { Router } from 'express';
import config from '../config.js';
import { all, run, one } from '../db/index.js';
import { authenticate } from '../middleware/auth.js';
import { PLATFORMS } from '../services/bot.service.js';
import supervisor from '../runtime/supervisor.js';
import { currencies, BASE, countryFromRequest, currencyForCountry } from '../currency.js';

const router = Router();
const startedAt = Date.now();

/** Public site config — keeps contact details out of the HTML. */
router.get('/site', (req, res) => {
  // If the proxy in front of us already knows the country, use it. We never
  // look an IP up ourselves — see currency.js for why.
  const country = countryFromRequest(req);

  res.json({
    name: 'TimTech',
    tagline: 'Bot hosting for builders, everywhere.',
    baseCurrency: BASE,
    defaultCurrency: config.defaultCurrency,
    country,
    suggestedCurrency: currencyForCountry(country),
    currencies: currencies(),
    support: config.support,
    platforms: PLATFORMS,
    privateMode: config.privateMode,
    runtime: { driver: supervisor.driver.id, isolation: supervisor.driver.isolation },
  });
});

/** For uptime monitors. Cheap, no auth, no database writes. */
router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    runningBots: supervisor.procs.size,
    version: '1.0.0',
  });
});

router.get('/notifications', authenticate, (req, res) => {
  res.json({
    notifications: all(
      `SELECT id, icon, title, body, read, created_at FROM notifications
        WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`,
      req.user.id,
    ),
    unread: one(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0`, req.user.id).n,
  });
});

router.post('/notifications/read', authenticate, (req, res) => {
  run(`UPDATE notifications SET read = 1 WHERE user_id = ?`, req.user.id);
  res.json({ ok: true });
});

export default router;
