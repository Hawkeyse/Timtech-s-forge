import { api, el, toast, modal, duration } from '../api.js';
import { icon } from '../icons.js';
import { BOT_AVATARS, DEFAULT_BOT_AVATAR, avatarPicker, botAvatar } from '../avatars.js';
import realtime from '../realtime.js';
import { statusChip, sectionHead, empty } from './components.js';

const PLATFORMS = [
  { id: 'discord', label: 'Discord', icon: 'discord', hint: 'DISCORD_TOKEN' },
  { id: 'whatsapp', label: 'WhatsApp', icon: 'whatsapp', hint: 'SESSION_ID' },
  { id: 'telegram', label: 'Telegram', icon: 'telegram', hint: 'BOT_TOKEN' },
];

export const platformOf = (id) => PLATFORMS.find((p) => p.id === id) || PLATFORMS[0];
export { PLATFORMS };

/* ── list view ─────────────────────────────────────────────────────────── */

export default async function botsView(ctx) {
  const { bots } = await api.get('/bots');
  const personalMode = Boolean(ctx.store.site?.privateMode);

  const running = bots.filter((b) => b.status === 'running').length;
  const unpaid = bots.filter((b) => !b.entitlement.active).length;

  const grid = el('div.bot-grid');
  const page = el('div.stack', {},
    sectionHead(
      'My bots',
      bots.length
        ? `${running} of ${bots.length} running${personalMode ? ' · Personal instance' : unpaid ? ` · ${unpaid} waiting for a plan` : ''}`
        : 'Nothing hosted yet',
      el('button.btn.btn-primary', { onclick: () => openCreate(ctx) }, icon('plus', { size: 15 }), 'New bot'),
    ),
    grid,
  );

  if (!bots.length) {
    grid.append(el('div.card.card-pad-lg', { style: { gridColumn: '1/-1' } },
      empty('bot', 'No bots yet',
        personalMode
          ? 'Create a bot, upload your code as a ZIP, and press play.'
          : 'Create one, upload your code as a ZIP, pick a plan, and press play.',
        el('button.btn.btn-primary', { onclick: () => openCreate(ctx) }, icon('plus', { size: 15 }), 'Create your first bot')),
    ));
    return page;
  }

  const cards = new Map();
  for (const bot of bots) {
    const card = botCard(bot, ctx);
    cards.set(bot.id, card);
    grid.append(card.node);
    realtime.subscribe(bot.id);
  }

  // Live status without a refresh: the card repaints when the supervisor speaks.
  const offStatus = realtime.on('status', ({ botId }) => cards.get(botId)?.refresh());
  const offMetric = realtime.on('metric', ({ botId, cpu, memMb }) => cards.get(botId)?.setMetrics({ cpu, memMb }));
  const timer = setInterval(() => cards.forEach((c) => c.tickUptime()), 1000);

  ctx.onLeave(() => {
    offStatus(); offMetric(); clearInterval(timer);
    bots.forEach((b) => realtime.unsubscribe(b.id));
  });

  return page;
}

/* ── card ──────────────────────────────────────────────────────────────── */

function botCard(bot, ctx) {
  let current = bot;

  const statusSlot = el('div');
  const avatarSlot = el('div.bot-avatar');
  const planSlot = el('div.bot-meta');
  const memValue = el('b', {}, current.metrics ? `${Math.round(current.metrics.memMb)}M` : '—');
  const cpuValue = el('b', {}, current.metrics ? `${current.metrics.cpu}%` : '—');
  const upValue = el('b', {}, current.status === 'running' ? duration(current.uptimeMs) : '—');
  const actionSlot = el('div.bot-actions');

  const node = el('article.bot-card', {
    onclick: (event) => {
      if (event.target.closest('button')) return;
      ctx.navigate(`/bots/${current.id}`);
    },
  },
    el('div.bot-top', {},
      avatarSlot,
      el('div.grow', {},
        el('div.bot-name', {}, current.name),
        planSlot,
      ),
      statusSlot,
    ),
    el('div.bot-stats', {},
      el('div', {}, el('span', {}, 'Memory'), memValue),
      el('div', {}, el('span', {}, 'CPU'), cpuValue),
      el('div', {}, el('span', {}, 'Uptime'), upValue),
    ),
    actionSlot,
  );

  function paint() {
    const ent = current.entitlement;
    const running = current.status === 'running';

    avatarSlot.replaceChildren(botAvatar(current.icon, { size: 30 }));
    node.classList.toggle('is-unpaid', !ent.active);

    planSlot.replaceChildren(
      el('span.row-tight', {}, icon(platformOf(current.platform).icon, { size: 13 }), current.platformLabel),
      el('span.bot-meta-dot'),
      el('span', {}, current.stack === 'python' ? 'Python' : 'Node'),
      el('span.bot-meta-dot'),
      ent.active
        ? el('span.row-tight', {}, icon(ent.plan.icon, { size: 13 }), ent.plan.name)
        : el('span.row-tight', {}, icon('ticket', { size: 13 }), 'No plan'),
    );

    statusSlot.replaceChildren(
      ent.active
        ? statusChip(current.status, { pending: current.restartPending })
        : el('span.chip.chip-warn', {}, 'Needs a plan'),
    );

    // A bot nobody has paid for has exactly one useful action.
    if (!ent.active) {
      actionSlot.replaceChildren(
        el('button.btn.btn-primary.btn-sm', {
          type: 'button',
          onclick: () => ctx.navigate(`/bots/${current.id}?tab=plan`),
        }, icon('ticket', { size: 14 }), 'Choose a plan'),
        openLink(current.id),
      );
    } else {
      actionSlot.replaceChildren(
        running
          ? actionButton('stop', 'Kill', 'ghost', () => act('kill'))
          : actionButton('play', 'Play', 'primary', () => act('start'), !current.hasCode),
        actionButton('restart', 'Restart', 'ghost', () => act('restart'), !running),
        openLink(current.id),
      );
    }

    upValue.textContent = running ? duration(current.uptimeMs) : '—';
    if (!running) { memValue.textContent = '—'; cpuValue.textContent = '—'; }
  }

  async function act(action) {
    const labels = { start: 'Starting', kill: 'Killing', restart: 'Restarting' };
    const done = { start: 'started', kill: 'killed', restart: 'restarted' };
    const dismiss = toast(`${labels[action]} ${current.name}…`, 'info', { icon: 'hourglass', timeout: 20_000 });
    try {
      const { bot: updated } = await api.post(`/bots/${current.id}/${action}`);
      current = { ...current, ...updated };
      paint();
      dismiss.remove();
      toast(`${current.name} — ${done[action]}`, 'ok');
    } catch (err) {
      dismiss.remove();
      toast(err.message, 'error');
    }
  }

  paint();

  return {
    node,
    async refresh() {
      try {
        const { bot: fresh } = await api.get(`/bots/${current.id}`);
        current = fresh;
        paint();
      } catch { /* the card keeps its last known state */ }
    },
    setMetrics({ cpu, memMb }) {
      memValue.textContent = `${Math.round(memMb)}M`;
      cpuValue.textContent = `${cpu}%`;
    },
    tickUptime() {
      if (current.status !== 'running') return;
      current.uptimeMs += 1000;
      upValue.textContent = duration(current.uptimeMs);
    },
  };
}

const openLink = (id) =>
  el('a.btn.btn-ghost.btn-sm', { href: `#/bots/${id}`, style: { marginLeft: 'auto' } },
    'Open', icon('arrowRight', { size: 14 }));

const actionButton = (glyph, label, kind, onclick, disabled = false) =>
  el(`button.btn.btn-${kind}.btn-sm`, {
    onclick, type: 'button',
    disabled: disabled || undefined,
    title: disabled ? 'Upload your bot files first' : undefined,
  }, icon(glyph, { size: 14 }), label);

/* ── the icon field, shared with the bot's settings tab ────────────────── */

/**
 * The choice is always stored; whether it is *shown* depends on the bot's own
 * plan, which is resolved server-side. So the picker stays usable even before
 * a plan is chosen — with a note about when the choice takes effect.
 */
export function avatarField(entitlement, value) {
  const unlocked = Boolean(entitlement?.canPickBotIcon);

  const picker = avatarPicker({
    options: BOT_AVATARS,
    value: value || DEFAULT_BOT_AVATAR,
    onPick: () => {},
  });

  return {
    node: el('div.field', {},
      el('span.label', {}, 'Icon'),
      picker.node,
      unlocked
        ? null
        : el('p.hint.row-tight', {},
            icon('lock', { size: 13 }),
            el('span', {}, 'Saved either way — custom icons appear once this bot is on Basic or higher.'),
          ),
    ),
    value: () => picker.value(),
  };
}

/* ── create ────────────────────────────────────────────────────────────── */

export function openCreate(ctx) {
  const state = { platform: 'discord' };

  const nameInput = el('input.input', { id: 'botName', placeholder: 'Accra Music Bot', maxlength: '60' });
  const stackSelect = el('select.select', {},
    el('option', { value: 'node' }, 'Node.js'),
    el('option', { value: 'python' }, 'Python'),
  );

  const avatar = avatarField(null, DEFAULT_BOT_AVATAR);

  const platformRow = el('div.choice-row');
  const paintPlatforms = () => platformRow.replaceChildren(...PLATFORMS.map((p) =>
    el('button.choice' + (p.id === state.platform ? '.is-on' : ''), {
      type: 'button',
      'aria-pressed': String(p.id === state.platform),
      onclick: () => { state.platform = p.id; paintPlatforms(); },
    }, icon(p.icon, { size: 15 }), p.label),
  ));
  paintPlatforms();

  const error = el('div');

  modal({
    title: 'New bot', icon: 'sparkle',
    subtitle: 'Next you will upload your code and pick a plan for this bot.',
    body: el('div.stack', {},
      el('div.field', {}, el('label.label', { for: 'botName' }, 'Name'), nameInput),
      el('div.field', {}, el('span.label', {}, 'Platform'), platformRow),
      el('div.field', {}, el('span.label', {}, 'Runtime'), stackSelect),
      avatar.node,
      error,
    ),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      {
        label: 'Create bot',
        kind: 'primary',
        onClick: async () => {
          error.replaceChildren();
          const name = nameInput.value.trim();
          if (name.length < 2) {
            error.replaceChildren(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), 'Give your bot a name.'));
            return false;
          }

          try {
            const { bot } = await api.post('/bots', {
              name,
              platform: state.platform,
              icon: avatar.value(),
              stack: stackSelect.value,
              source: 'upload',
            });
            toast(`${bot.name} created — upload your files next`, 'ok');
            await ctx.refreshMe();
            ctx.navigate(`/bots/${bot.id}?tab=files`);
          } catch (err) {
            error.replaceChildren(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
            return false;
          }
        },
      },
    ],
  });
}
