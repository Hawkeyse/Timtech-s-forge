/**
 * Avatar catalogue — the client half (labels + artwork).
 *
 * The server half lives in src/avatars.js and owns validation; this file owns
 * how an avatar looks. Keep the id lists in step.
 *
 *   botAvatar('bot4', { size: 40 })   → <img>
 *   avatarPicker({ … })               → a radio group of avatars
 */

import { el } from './api.js';

const IMG = '/assets/img';

/* ── bot avatars ───────────────────────────────────────────────────────── */

export const BOT_AVATARS = [
  { id: 'default', label: 'Classic', src: `${IMG}/defaultbot.png` },
  { id: 'bot2', label: 'Bolt', src: `${IMG}/bot2.png` },
  { id: 'bot3', label: 'Circuit', src: `${IMG}/bot3.png` },
  { id: 'bot4', label: 'Ember', src: `${IMG}/bot4.png` },
  { id: 'bot5', label: 'Slate', src: `${IMG}/bot5.png` },
  { id: 'bot6', label: 'Nova', src: `${IMG}/bot6.png` },
];

export const DEFAULT_BOT_AVATAR = 'default';

/** Avatars beyond the default are a Basic-and-up perk (plan tier 2+). */
export const canPickBotAvatar = (entitlements) => Boolean(entitlements?.canPickBotIcon);

const botEntry = (id) => BOT_AVATARS.find((a) => a.id === id) || BOT_AVATARS[0];

export const botAvatarSrc = (id) => botEntry(id).src;
export const botAvatarLabel = (id) => botEntry(id).label;

/** The bot's mark, framed the same way everywhere it appears. */
export function botAvatar(id, { size = 40, className = '' } = {}) {
  const entry = botEntry(id);
  return el(`img.avatar-img${className ? `.${className}` : ''}`, {
    src: entry.src,
    alt: '',
    width: String(size),
    height: String(size),
    loading: 'lazy',
    'aria-hidden': 'true',
    style: { width: `${size}px`, height: `${size}px` },
  });
}

/* ── account avatars ───────────────────────────────────────────────────── */

export const USER_AVATARS = [
  { id: 'profile', label: 'Profile', src: `${IMG}/icons8-profile-100.png` },
  { id: 'profile1', label: 'Profile 2', src: `${IMG}/icons8-profile-1-100.png` },
  { id: 'profile2', label: 'Profile 3', src: `${IMG}/icons8-profile-2-100.png` },
  { id: 'profile3', label: 'Profile 4', src: `${IMG}/icons8-profile-3-100.png` },
  { id: 'person', label: 'Person', src: `${IMG}/icons8-person-100.png` },
  { id: 'person1', label: 'Person 2', src: `${IMG}/icons8-person-1-100.png` },
  { id: 'member', label: 'Member', src: `${IMG}/icons8-member-100.png` },
  { id: 'name', label: 'Badge', src: `${IMG}/icons8-name-100.png` },
  { id: 'businessman', label: 'Suit', src: `${IMG}/icons8-businessman-100.png` },
  { id: 'businessman1', label: 'Suit 2', src: `${IMG}/icons8-businessman-1-100.png` },
  { id: 'businessman2', label: 'Suit 3', src: `${IMG}/icons8-businessman-2-100.png` },
  { id: 'businessman3', label: 'Suit 4', src: `${IMG}/icons8-businessman-3-100.png` },
  { id: 'businesswoman', label: 'Exec', src: `${IMG}/icons8-businesswoman-100.png` },
  { id: 'businesswoman1', label: 'Exec 2', src: `${IMG}/icons8-businesswoman-1-100.png` },
  { id: 'businesswoman2', label: 'Exec 3', src: `${IMG}/icons8-businesswoman-2-100.png` },
  { id: 'lady', label: 'Lady', src: `${IMG}/icons8-lady-100.png` },
  { id: 'customer', label: 'Customer', src: `${IMG}/icons8-customer-100.png` },
  { id: 'customer1', label: 'Customer 2', src: `${IMG}/icons8-customer-1-100.png` },
];

export const DEFAULT_USER_AVATAR = 'profile';

const userEntry = (id) => USER_AVATARS.find((a) => a.id === id) || USER_AVATARS[0];

export const userAvatarSrc = (id) => userEntry(id).src;

/**
 * Account avatars are black line art, so they are inverted to sit on the
 * dark surfaces of the app — same trick as `.ico-img` in theme.css.
 */
export function userAvatar(id, { size = 32 } = {}) {
  return el('img.avatar-img.avatar-line', {
    src: userEntry(id).src,
    alt: '',
    width: String(size),
    height: String(size),
    'aria-hidden': 'true',
    style: { width: `${size}px`, height: `${size}px` },
  });
}

/* ── picker ────────────────────────────────────────────────────────────── */

/**
 * A keyboard-navigable grid of avatars.
 *
 * @param {object}  spec
 * @param {Array}   spec.options   catalogue entries to offer
 * @param {string}  spec.value     currently selected id
 * @param {boolean} [spec.locked]  render read-only, with `lockedNote` beneath
 * @param {Node}    [spec.lockedNote]
 * @param {boolean} [spec.line]    invert the artwork (line-art sets)
 * @param {(id:string)=>void} spec.onPick
 * @returns {{ node: HTMLElement, value: () => string }}
 */
export function avatarPicker({ options, value, locked = false, lockedNote = null, line = false, onPick }) {
  let selected = value;

  const grid = el('div.avatar-grid', { role: 'radiogroup' });
  const node = el('div.stack-tight', {}, grid, locked && lockedNote ? lockedNote : null);

  const paint = () => {
    grid.replaceChildren(...options.map((option) => {
      const active = option.id === selected;
      return el('button.avatar-option', {
        type: 'button',
        role: 'radio',
        title: option.label,
        'aria-label': option.label,
        'aria-checked': String(active),
        // Only the selected tile stays tabbable, so the grid is one tab stop.
        tabindex: active ? '0' : '-1',
        disabled: locked && !active ? true : undefined,
        onclick: () => {
          if (locked) return;
          selected = option.id;
          paint();
          onPick?.(selected);
        },
      },
        el(`img.avatar-img${line ? '.avatar-line' : ''}`, {
          src: option.src, alt: '', 'aria-hidden': 'true', loading: 'lazy',
        }),
        el('span.avatar-name', {}, option.label),
      );
    }));
  };

  grid.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || locked) return;
    event.preventDefault();
    const index = options.findIndex((o) => o.id === selected);
    selected = options[(index + step + options.length) % options.length].id;
    paint();
    onPick?.(selected);
    grid.querySelector('[aria-checked="true"]')?.focus();
  });

  paint();
  if (locked) grid.classList.add('is-locked');

  return { node, value: () => selected };
}
