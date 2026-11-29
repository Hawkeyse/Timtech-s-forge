/**
 * Avatar catalogue — the server half.
 *
 * The client keeps the matching half in public/assets/js/avatars.js: it owns
 * the labels and file paths (presentation), this file owns the ids and the
 * rule about who may change them (validation). Keep the id lists in step.
 *
 * Bot avatars are the six illustrations in public/assets/img: defaultbot.png
 * plus bot2…bot6.
 */

export const BOT_AVATAR_IDS = ['default', 'bot2', 'bot3', 'bot4', 'bot5', 'bot6'];

export const DEFAULT_BOT_AVATAR = 'default';

export const isBotAvatar = (id) => BOT_AVATAR_IDS.includes(id);

/**
 * Choosing an avatar is a paid perk. Trial (tier 0) and Starter (tier 1) run
 * the default mark; Basic and up may pick any of the six.
 */
export const canPickBotAvatar = (plan) => Boolean(plan) && plan.tier >= 2;

/**
 * Coerce whatever arrived to something we are willing to store. Anything
 * unknown — or any choice the plan does not cover — becomes the default.
 */
export function resolveBotAvatar(requested, plan, current = DEFAULT_BOT_AVATAR) {
  if (!canPickBotAvatar(plan)) return DEFAULT_BOT_AVATAR;
  if (requested === undefined) return isBotAvatar(current) ? current : DEFAULT_BOT_AVATAR;
  return isBotAvatar(requested) ? requested : DEFAULT_BOT_AVATAR;
}

/* ── account avatars (the icons8 person set) ───────────────────────────── */

export const USER_AVATAR_IDS = [
  'profile', 'profile1', 'profile2', 'profile3',
  'person', 'person1', 'member', 'name',
  'businessman', 'businessman1', 'businessman2', 'businessman3',
  'businesswoman', 'businesswoman1', 'businesswoman2', 'lady',
  'customer', 'customer1',
];

export const DEFAULT_USER_AVATAR = 'profile';

export const isUserAvatar = (id) => USER_AVATAR_IDS.includes(id);
