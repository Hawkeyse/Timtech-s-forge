import { Router } from 'express';
import { one } from '../db/index.js';
import { wrap } from '../lib/errors.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { createLogger } from '../lib/logger.js';
import { syncFromGit, verifyWebhook } from '../services/deploy.service.js';
import { activeSubscriptionForBot } from '../services/billing.service.js';
import logStore from '../runtime/logStore.js';

const log = createLogger('hooks');
const router = Router();

/**
 * Git push callback.
 *
 * This is what a connected repository is *for*: somebody pushes, and the bot
 * that subscribes to that repo pulls the change and redeploys. It is the only
 * unauthenticated route in the API, so it proves itself with an HMAC over the
 * raw body using the bot's own webhook secret, and does nothing at all if the
 * signature does not match.
 */
router.post(
  '/git/:botId',
  rateLimit({ windowMs: 60_000, max: 30, key: (req) => req.params.botId, message: 'Too many push events.' }),
  wrap(async (req, res) => {
    const bot = one(`SELECT * FROM bots WHERE id = ?`, req.params.botId);

    // Same answer whether the bot is missing or the signature is wrong, so
    // this cannot be used to discover which bot ids exist.
    const signature = req.get('x-hub-signature-256') || req.get('x-gitlab-token') || '';
    if (!bot || !verifyWebhook(bot.webhook_secret, req.rawBody || '', signature)) {
      log.warn(`rejected push hook for ${req.params.botId}`);
      return res.status(401).json({ error: { code: 'bad_signature', message: 'Invalid signature.' } });
    }

    // Answer the provider immediately — a deploy takes far longer than the
    // few seconds GitHub waits before calling the delivery a failure.
    res.json({ received: true });

    if (bot.source !== 'git' || !bot.auto_deploy) {
      logStore.system(bot.id, 'Push received, but auto-deploy is off for this bot');
      return;
    }
    if (!activeSubscriptionForBot(bot.id)) {
      logStore.system(bot.id, 'Push received, but this bot has no active plan');
      return;
    }

    // Only the branch this bot follows.
    const ref = req.body?.ref;
    if (ref && ref !== `refs/heads/${bot.branch}`) {
      logStore.system(bot.id, `Push to ${ref.replace('refs/heads/', '')} ignored — this bot follows ${bot.branch}`);
      return;
    }

    const pusher = req.body?.pusher?.name || req.body?.sender?.login || 'someone';
    const message = req.body?.head_commit?.message?.split('\n')[0];

    log.info(`push hook: redeploying ${bot.id} (${bot.branch})`);
    syncFromGit(bot.id, { start: true, reason: `push by ${pusher}${message ? ` — ${message}` : ''}` })
      .catch((err) => log.error(`push deploy ${bot.id}: ${err.message}`));
  }),
);

export default router;
