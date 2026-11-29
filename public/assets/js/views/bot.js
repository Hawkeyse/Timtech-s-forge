import { api, el, clear, toast, modal, confirmDialog, duration, timeAgo, dateOf, bytes, clockOf, debounce } from '../api.js';
import { icon } from '../icons.js';
import { botAvatar } from '../avatars.js';
import realtime from '../realtime.js';
import { statusChip, tile, empty, sparkline } from './components.js';
import { platformOf, avatarField } from './bots.js';
import { uploadPanel } from './upload.js';
import planTab from './plan.js';
import startupTab from './startup.js';
import packagesTab from './packages.js';
import networkTab from './network.js';

// Ordered the way somebody actually works: get the code in, watch it run,
// then configure how it runs, then the account-shaped things.
const TABS = [
  { id: 'files', label: 'Files', icon: 'folder' },
  { id: 'console', label: 'Console', icon: 'terminal' },
  { id: 'startup', label: 'Startup', icon: 'play' },
  { id: 'packages', label: 'Packages', icon: 'layers' },
  { id: 'env', label: 'Environment', icon: 'environment' },
  { id: 'network', label: 'Network', icon: 'wifi' },
  { id: 'metrics', label: 'Metrics', icon: 'activity' },
  { id: 'plan', label: 'Plan', icon: 'ticket' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export default async function botDetailView(ctx) {
  const botId = ctx.params.id;
  const personalMode = Boolean(ctx.store.site?.privateMode);
  const visibleTabs = personalMode ? TABS.filter((t) => t.id !== 'plan') : TABS;
  let detail = await api.get(`/bots/${botId}`);
  let bot = detail.bot;

  // A bot nobody has paid for cannot do anything until it has a plan, so that
  // is the tab it opens on; one with no code opens on Files.
  const landing = !bot.entitlement.active ? 'plan' : bot.hasCode ? 'console' : 'files';
  let tab = ctx.query.get('tab') || landing;
  if (!visibleTabs.some((t) => t.id === tab)) tab = landing;

  const headerSlot = el('div.detail-head');
  const noticeSlot = el('div');
  const tabBar = el('div.tabs', { role: 'tablist' });
  const panel = el('div');

  const page = el('div.stack', {},
    el('a.small.dim.row-tight', { href: '#/bots', style: { width: 'fit-content' } },
      icon('arrowLeft', { size: 14 }), 'All bots'),
    headerSlot,
    noticeSlot,
    tabBar,
    panel,
  );

  /* ── header ── */

  function paintHeader() {
    const running = bot.status === 'running';
    const platform = platformOf(bot.platform);
    const ent = bot.entitlement;

    headerSlot.replaceChildren(
      el('div.detail-avatar', {}, botAvatar(bot.icon, { size: 40 })),
      el('div.grow', { style: { minWidth: '220px' } },
        el('div.row.wrap-row', {},
          el('h2', { style: { fontSize: '1.4rem' } }, bot.name),
          ent.active
            ? statusChip(bot.status, { pending: bot.restartPending })
            : el('span.chip.chip-warn', {}, 'Needs a plan'),
        ),
        el('div.bot-meta', { style: { marginTop: '5px' } },
          el('span.row-tight', {}, icon(platform.icon, { size: 13 }), bot.platformLabel),
          el('span.bot-meta-dot'),
          el('span', {}, bot.stack === 'python' ? 'Python' : 'Node'),
          el('span.bot-meta-dot'),
          personalMode
            ? el('span.row-tight', {}, icon('bot', { size: 13 }), 'Personal')
            : ent.active
            ? el('a.row-tight', { href: `#/bots/${botId}?tab=plan` }, icon(ent.plan.icon, { size: 13 }), ent.plan.name)
            : el('a.row-tight', { href: `#/bots/${botId}?tab=plan` }, icon('ticket', { size: 13 }), 'no plan'),
          el('span.bot-meta-dot'),
          bot.source === 'git' && bot.repo_url
            ? el('a.row-tight', { href: bot.repo_url, target: '_blank', rel: 'noopener' },
                icon('git', { size: 13 }), repoName(bot.repo_url))
            : el('span.row-tight', {}, icon('upload', { size: 13 }), bot.archive_name || 'no files yet'),
          el('span.bot-meta-dot'),
          el('span.row-tight', {}, icon('clock', { size: 13 }),
            running ? `up ${duration(bot.uptimeMs)}` : `created ${timeAgo(bot.created_at)}`),
        ),
      ),
      // Play, restart, kill — the three controls that matter, always in the
      // same place, disabled with a reason rather than hidden.
      el('div.row.wrap-row', {},
        running
          ? button('play', 'Playing', 'ghost', () => {}, true, 'Already running')
          : button('play', 'Play', 'primary', () => act('start'), !ent.active || !bot.hasCode,
              !ent.active ? 'Choose a plan first' : !bot.hasCode ? 'Upload your bot files first' : ''),
        button('restart', 'Restart', 'ghost', () => act('restart'), !running, 'The bot is not running'),
        button('stop', 'Kill', 'danger', () => act('kill'), !running, 'The bot is not running'),
        bot.source === 'git'
          ? button('git', 'Sync', 'ghost', () => act('deploy'), !ent.active || !bot.repo_url, 'Connect a repository first')
          : null,
      ),
    );

    paintNotice();
  }

  /** The one thing standing between this bot and being online, if anything is. */
  function paintNotice() {
    const ent = bot.entitlement;
    clear(noticeSlot);

    if (!ent.active) {
      noticeSlot.append(el('div.alert.alert-warn', { style: { alignItems: 'center' } },
        icon('ticket', { size: 18 }),
        el('div.grow', {},
          el('div.strong', {}, 'This bot needs its own plan'),
          el('div.small', { style: { opacity: '.85', marginTop: '2px' } },
            'Every bot is billed separately, so you only pay for the size each one needs. Your files and variables are safe in the meantime.'),
        ),
        el('button.btn.btn-sm', { onclick: () => selectTab('plan') }, 'Choose a plan', icon('arrowRight', { size: 13 })),
      ));
      return;
    }

    if (!bot.hasCode) {
      noticeSlot.append(el('div.alert.alert-warn', { style: { alignItems: 'center' } },
        icon('upload', { size: 18 }),
        el('div.grow', {},
          el('div.strong', {}, 'No code uploaded yet'),
          el('div.small', { style: { opacity: '.85', marginTop: '2px' } },
            'Upload your bot as a ZIP (or RAR, TAR.GZ) and we will unpack it, install dependencies and work out how to start it.'),
        ),
        el('button.btn.btn-sm', { onclick: () => selectTab('files') }, 'Upload files', icon('arrowRight', { size: 13 })),
      ));
    }
  }

  async function act(action) {
    const labels = { start: 'Starting', kill: 'Killing', restart: 'Restarting', deploy: 'Syncing' };
    const pending = toast(`${labels[action] || action}…`, 'info', { icon: 'hourglass', timeout: 60_000 });
    if (action === 'deploy') selectTab('console');
    try {
      const { bot: updated } = await api.post(`/bots/${botId}/${action}`);
      bot = { ...bot, ...updated };
      paintHeader();
      pending.remove();
      toast(`${bot.name} — ${action === 'kill' ? 'killed' : action === 'deploy' ? 'synced' : `${action}ed`}`, 'ok');
    } catch (err) {
      pending.remove();
      toast(err.message, 'error');
      await refreshBot();
    }
  }

  async function refreshBot() {
    try {
      detail = await api.get(`/bots/${botId}`);
      bot = detail.bot;
      paintHeader();
    } catch { /* keep the last good state */ }
  }

  /* ── tabs ── */

  let disposeTab = () => {};

  async function selectTab(id) {
    disposeTab();
    disposeTab = () => {};
    tab = id;

    for (const button of tabBar.children) {
      button.setAttribute('aria-selected', String(button.dataset.tab === id));
    }
    history.replaceState(null, '', `#/bots/${botId}?tab=${id}`);

    clear(panel).append(el('div.skeleton', { style: { height: '320px' } }));

    const context = {
      bot,
      botId,
      ctx,
      detail,
      refreshBot,
      reloadTab: () => selectTab(tab),
      setBot: (next) => { bot = { ...bot, ...next }; paintHeader(); },
      onDispose: (fn) => { const previous = disposeTab; disposeTab = () => { previous(); fn(); }; },
    };

    const renderers = {
      console: consoleTab, env: envTab, files: filesTab, metrics: metricsTab,
      startup: startupTab, packages: packagesTab, network: networkTab,
      plan: planTab, settings: settingsTab,
    };
    try {
      clear(panel).append(await renderers[id](context));
    } catch (err) {
      clear(panel).append(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
    }
  }

  for (const t of visibleTabs) {
    tabBar.append(el('button.tab', {
      type: 'button', role: 'tab', dataset: { tab: t.id },
      'aria-selected': String(t.id === tab),
      onclick: () => selectTab(t.id),
    }, icon(t.icon, { size: 15 }), t.label));
  }

  /* ── live wiring ── */

  realtime.subscribe(botId);
  const offStatus = realtime.on('status', (payload) => {
    if (payload.botId !== botId) return;
    // A payload without a status tells us nothing; taking it would replace
    // what we already know with `undefined`.
    if (!payload.status) return;
    bot = {
      ...bot,
      status: payload.status,
      pid: payload.pid ?? bot.pid,
      uptimeMs: payload.uptimeMs ?? 0,
      restartPending: Boolean(payload.restartPending),
    };
    paintHeader();
  });
  const uptimeTimer = setInterval(() => {
    if (bot.status !== 'running') return;
    bot.uptimeMs += 1000;
    paintHeader();
  }, 1000);

  ctx.onLeave(() => {
    offStatus();
    clearInterval(uptimeTimer);
    realtime.unsubscribe(botId);
    disposeTab();
  });

  paintHeader();
  await selectTab(tab);

  // Arriving from "deploy now?" in the create flow.
  if (ctx.query.get('deploy') === '1') act('deploy');

  return page;
}

/* ══════════════════════════════════════════════════════════════════════
   Console
   ══════════════════════════════════════════════════════════════════════ */

async function consoleTab({ botId, bot, onDispose }) {
  const { lines } = await api.get(`/bots/${botId}/logs?limit=400`);

  const out = el('div.console-out', { id: 'consoleOut' });
  let autoscroll = true;
  let filter = '';

  const status = el('span.tiny.faint.row-tight', {},
    el(`span.dot.dot-${realtime.online ? 'running' : 'deploying'}`),
    realtime.online ? 'live' : 'reconnecting…');

  const appendLine = (entry) => {
    const node = el(`div.log-line.log-${entry.stream}`, {},
      el('span.log-time', {}, clockOf(entry.ts)),
      el('span.log-msg', {}, entry.message),
    );
    if (filter && entry.message.toLowerCase().includes(filter)) node.classList.add('match');
    if (filter && !entry.message.toLowerCase().includes(filter)) node.hidden = true;
    out.append(node);
    while (out.children.length > 1200) out.firstChild.remove();
    if (autoscroll) out.scrollTop = out.scrollHeight;
  };

  lines.forEach(appendLine);
  if (!lines.length) {
    out.append(el('div.log-line', {}, el('span.log-msg.faint', {},
      'No output yet. Deploy the bot and its logs will appear here, live.')));
  }

  // Turn autoscroll off the moment someone scrolls up to read something.
  out.addEventListener('scroll', () => {
    autoscroll = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    scrollToggle.querySelector('input').checked = autoscroll;
  });

  const search = el('input.input.console-search', { type: 'search', placeholder: 'Filter…' });
  search.addEventListener('input', debounce(() => {
    filter = search.value.trim().toLowerCase();
    for (const line of out.children) {
      const text = line.textContent.toLowerCase();
      const hit = !filter || text.includes(filter);
      line.hidden = !hit;
      line.classList.toggle('match', Boolean(filter) && hit);
    }
  }, 160));

  const scrollToggle = el('label.switch', {},
    el('input', { type: 'checkbox', checked: true, onchange: (e) => { autoscroll = e.target.checked; if (autoscroll) out.scrollTop = out.scrollHeight; } }),
    el('span.switch-track'),
    el('span.tiny.dim', {}, 'Follow'),
  );

  const off = realtime.on('log', ({ botId: id, entry }) => id === botId && appendLine(entry));
  const offReplay = realtime.on('log:replay', ({ botId: id, lines: replay }) => {
    if (id !== botId) return;
    clear(out);
    replay.forEach(appendLine);
  });
  const offConnection = realtime.on('connection', ({ online }) => {
    status.replaceChildren(
      el(`span.dot.dot-${online ? 'running' : 'deploying'}`),
      online ? 'live' : 'reconnecting…');
  });
  onDispose(() => { off(); offReplay(); offConnection(); });

  setTimeout(() => { out.scrollTop = out.scrollHeight; }, 0);

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.console', {},
      el('div.console-toolbar', {},
        el('span.small.strong.row-tight', {}, icon('terminal', { size: 14 }), 'Live console'),
        status,
        el('div.grow'),
        search,
        scrollToggle,
        el('button.btn.btn-ghost.btn-sm', {
          onclick: async () => {
            if (!(await confirmDialog({
              title: 'Clear console?', icon: 'eraser',
              message: 'This wipes the stored log history for this bot. New output keeps arriving as normal.',
              confirmLabel: 'Clear',
            }))) return;
            await api.del(`/bots/${botId}/logs`);
            clear(out);
            toast('Console cleared', 'ok', { icon: 'eraser' });
          },
        }, icon('eraser', { size: 14 }), 'Clear'),
      ),
      out,
    ),
    el('p.tiny.faint', {},
      bot.status === 'running'
        ? 'Output streams live over a WebSocket. Scroll up to pause following.'
        : 'The bot is not running — start it to see fresh output.'),
  );
}

/* ══════════════════════════════════════════════════════════════════════
   Environment
   ══════════════════════════════════════════════════════════════════════ */

async function envTab({ botId, bot }) {
  let revealed = false;
  const list = el('div.card', { style: { padding: '0' } });

  async function paint() {
    const { env } = await api.get(`/bots/${botId}/env${revealed ? '?reveal=1' : ''}`);
    clear(list);

    if (!env.length) {
      return list.append(el('div', { style: { padding: '20px' } },
        empty('key', 'No variables yet',
          `Most bots need at least one — for ${bot.platformLabel} that is usually ${platformOf(bot.platform).hint}.`)));
    }

    for (const item of env) {
      list.append(el('div.env-row', {},
        el('span.env-key', {}, item.key),
        el('span.env-val', {}, item.value || '(empty)'),
        el('div.row', { style: { gap: '5px' } },
          el('button.btn.btn-ghost.btn-icon', {
            title: 'Edit', onclick: () => openEditor(item),
          }, icon('edit', { size: 15 })),
          el('button.btn.btn-ghost.btn-icon', {
            title: 'Delete',
            onclick: async () => {
              if (!(await confirmDialog({
                title: `Delete ${item.key}?`, icon: 'trash',
                message: 'The bot will no longer see this variable after its next restart.',
                confirmLabel: 'Delete',
              }))) return;
              await api.del(`/bots/${botId}/env/${encodeURIComponent(item.key)}`);
              toast(`${item.key} removed`, 'ok');
              paint();
            },
          }, icon('trash', { size: 15 })),
        ),
      ));
    }
  }

  function openEditor(existing) {
    const keyInput = el('input.input', { value: existing?.key || '', placeholder: 'DISCORD_TOKEN', disabled: existing ? true : undefined });
    const valueInput = el('textarea.textarea', { placeholder: 'paste the value…', style: { minHeight: '86px' } });
    if (existing) valueInput.value = '';
    const error = el('div');

    modal({
      title: existing ? `Edit ${existing.key}` : 'Add variable',
      icon: 'key',
      subtitle: 'Values are encrypted with AES-256-GCM before they touch the disk.',
      body: el('div.stack', {},
        el('div.field', {}, el('span.label', {}, 'Name'), keyInput,
          el('span.hint', {}, 'Letters, numbers and underscores. Convention is SHOUTY_CASE.')),
        el('div.field', {}, el('span.label', {}, 'Value'), valueInput),
        error,
      ),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        {
          label: 'Save', kind: 'primary',
          onClick: async () => {
            try {
              await api.put(`/bots/${botId}/env`, {
                key: keyInput.value.trim(),
                value: valueInput.value,
                is_secret: true,
              });
              toast('Saved — restart the bot to apply it', 'ok', { icon: 'key' });
              paint();
            } catch (err) {
              error.replaceChildren(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
              return false;
            }
          },
        },
      ],
    });
  }

  function openImport() {
    const textarea = el('textarea.textarea', {
      placeholder: 'DISCORD_TOKEN=abc123\nPREFIX=!\nOWNER_ID=1234567890',
      style: { minHeight: '190px' },
    });
    const error = el('div');

    modal({
      title: 'Import a .env file', icon: 'upload',
      subtitle: 'Paste the whole file — comments and blank lines are ignored.',
      body: el('div.stack', {}, textarea, error),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        {
          label: 'Import', kind: 'primary',
          onClick: async () => {
            try {
              const result = await api.post(`/bots/${botId}/env/import`, { text: textarea.value });
              toast(`Imported ${result.imported} variable${result.imported === 1 ? '' : 's'}`, 'ok', { icon: 'upload' });
              paint();
            } catch (err) {
              error.replaceChildren(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
              return false;
            }
          },
        },
      ],
    });
  }

  await paint();

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.row-between.wrap-row', {},
      el('div', {},
        el('h3.card-title', {}, icon('key', { size: 16 }), 'Environment variables'),
        el('p.small.dim', { style: { marginTop: '4px' } }, 'Injected into your process at start-up. Encrypted at rest, masked here.'),
      ),
      el('div.row.wrap-row', {},
        el('label.switch', {},
          el('input', { type: 'checkbox', onchange: (e) => { revealed = e.target.checked; paint(); } }),
          el('span.switch-track'),
          el('span.tiny.dim', {}, 'Reveal'),
        ),
        el('button.btn.btn-ghost.btn-sm', { onclick: openImport }, icon('upload', { size: 14 }), 'Import .env'),
        el('button.btn.btn-primary.btn-sm', { onclick: () => openEditor(null) }, icon('plus', { size: 14 }), 'Add variable'),
      ),
    ),
    list,
  );
}

/* ══════════════════════════════════════════════════════════════════════
   Files
   ══════════════════════════════════════════════════════════════════════ */

async function filesTab({ botId, bot, detail, refreshBot, reloadTab, onDispose }) {
  const tree = el('div.card.file-tree');
  const editorPane = el('div.card');
  const toolbar = el('div.row.wrap-row');
  const usageSlot = el('div');

  let currentPath = '';
  let openFile = null;
  let entries = [];

  // Selection mode: off by default so the tree stays a plain list, and only
  // appears when somebody actually wants to clear several things out.
  let selecting = false;
  const selected = new Set();

  // The row currently being dragged, shared between the drag source and
  // whichever folder row is under the pointer.
  let dragging = null;

  // With nothing deployed, the whole tab is the drop target — that is the
  // only thing worth doing here, so it gets the whole space.
  if (!bot.hasCode) {
    return el('div.stack', { style: { marginTop: '18px' } },
      uploadPanel({
        botId,
        upload: detail.upload,
        onDone: async () => { await refreshBot(); reloadTab(); },
      }).node,
      el('div.card', {},
        el('h3.card-title', { style: { marginBottom: '10px' } }, icon('info', { size: 16 }), 'What we do with it'),
        el('div.stack', { style: { gap: '10px' } },
          step('1', 'Unpack the archive', 'ZIP, RAR, TAR or TAR.GZ. If everything sits inside one folder, we lift it out for you.'),
          step('2', 'Install dependencies', 'package.json runs npm install; requirements.txt runs pip install.'),
          step('3', 'Work out the start command', 'npm start, your package main, or main.py — you can override it in Settings.'),
        ),
      ),
    );
  }

  /* ── the tree ── */

  async function loadDir(path = '') {
    currentPath = path;
    selected.clear();
    clear(tree).append(el('div.skeleton', { style: { height: '160px' } }));

    let listing;
    try {
      listing = await api.get(`/bots/${botId}/files?path=${encodeURIComponent(path)}`);
    } catch (err) {
      return clear(tree).append(el('p.small.dim', { style: { padding: '12px' } }, err.message));
    }

    entries = listing.entries;
    paintTree(listing);
    paintToolbar();
  }

  function paintTree(listing) {
    clear(tree);

    tree.append(el('div.file-crumb', {},
      icon('folder', { size: 13 }),
      el('span.mono.truncate', {}, `/${listing.path || ''}`),
    ));

    if (listing.empty || (!entries.length && !currentPath)) {
      return tree.append(el('div', { style: { padding: '14px 4px' } },
        empty('inbox', 'Nothing here', 'Upload an archive above and your files appear here.')));
    }

    if (currentPath) {
      const parent = currentPath.split('/').slice(0, -1).join('/');
      const up = el('div.file-row.file-up', {
        onclick: () => loadDir(parent),
        // Dropping on "Back" moves the item up a level, which is the one
        // destination a folder row cannot offer.
        ondragover: (event) => {
          if (!dragging) return;
          event.preventDefault();
          up.classList.add('is-drop');
        },
        ondragleave: () => up.classList.remove('is-drop'),
        ondrop: (event) => {
          up.classList.remove('is-drop');
          if (!dragging) return;
          event.preventDefault();
          move([dragging.path], parent, parent ? `/${parent}` : 'the top level');
        },
      }, icon('arrowLeft', { size: 15 }), el('span', {}, 'Back'));
      tree.append(up);
    }

    if (!entries.length) {
      tree.append(el('p.small.dim', { style: { padding: '14px 11px' } }, 'This folder is empty.'));
    }

    for (const entry of entries) tree.append(fileRow(entry));
  }

  function fileRow(entry) {
    const isDir = entry.type === 'dir';
    const isSelected = selected.has(entry.path);

    const label = el('span.truncate.grow', {}, entry.name);

    const row = el(`div.file-row${openFile === entry.path ? '.active' : ''}${isSelected ? '.selected' : ''}`, {
      tabindex: '0',
      role: selecting ? 'checkbox' : 'button',
      'aria-checked': selecting ? String(isSelected) : undefined,
      // Only draggable outside selection mode, where a drag would fight the
      // click-to-select gesture.
      draggable: String(!selecting),
      onclick: (event) => {
        if (event.target.closest('.file-actions') || event.target.closest('input')) return;
        if (selecting) return toggle(entry.path);
        return isDir ? loadDir(entry.path) : loadFile(entry.path);
      },
      onkeydown: (event) => {
        if (event.target.tagName === 'INPUT') return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          row.click();
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          confirmDelete([entry.path]);
        } else if (event.key === 'F2') {
          event.preventDefault();
          beginRename(entry, label, row);
        }
      },

      /* ── drag to move ── */
      ondragstart: (event) => {
        dragging = entry;
        row.classList.add('is-dragging');
        event.dataTransfer.effectAllowed = 'move';
        // Firefox will not start a drag without data on the transfer.
        event.dataTransfer.setData('text/plain', entry.path);
      },
      ondragend: () => {
        dragging = null;
        row.classList.remove('is-dragging');
        tree.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
      },
      // Only folders can receive something, and never itself.
      ondragover: (event) => {
        if (!isDir || !dragging || dragging.path === entry.path) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        row.classList.add('is-drop');
      },
      ondragleave: () => row.classList.remove('is-drop'),
      ondrop: (event) => {
        row.classList.remove('is-drop');
        if (!isDir || !dragging || dragging.path === entry.path) return;
        event.preventDefault();
        move([dragging.path], entry.path, entry.name);
      },
    },
      selecting
        ? el(`span.file-check${isSelected ? '.is-on' : ''}`, {}, isSelected ? icon('check', { size: 12 }) : null)
        : icon(isDir ? 'folder' : iconFor(entry.name), { size: 15 }),

      label,

      !selecting && entry.type === 'file'
        ? el('span.file-size', {}, bytes(entry.size))
        : null,

      // Row actions stay hidden until hover or focus, so a list of forty
      // files does not read as eighty buttons.
      selecting
        ? null
        : el('span.file-actions', {},
            el('button.icon-btn', {
              type: 'button',
              title: `Rename ${entry.name}`,
              'aria-label': `Rename ${entry.name}`,
              onclick: () => beginRename(entry, label, row),
            }, icon('edit', { size: 13 })),
            el('button.icon-btn', {
              type: 'button',
              title: `Move ${entry.name}`,
              'aria-label': `Move ${entry.name}`,
              onclick: () => openMove([entry.path]),
            }, icon('move', { size: 13 })),
            el('button.icon-btn.danger', {
              type: 'button',
              title: `Delete ${entry.name}`,
              'aria-label': `Delete ${entry.name}`,
              onclick: () => confirmDelete([entry.path]),
            }, icon('trash', { size: 13 })),
          ),
    );

    return row;
  }

  /* ── rename, in place ── */

  /**
   * Renaming happens on the row itself rather than in a dialog — you are
   * changing one word, and a modal for that is a wall in the way. Enter
   * commits, Escape and blur abandon.
   */
  function beginRename(entry, label, row) {
    if (row.querySelector('input')) return;

    const input = el('input.file-rename', { value: entry.name, spellcheck: 'false' });
    label.replaceWith(input);
    row.draggable = false;
    input.focus();

    // Preselect the stem, so typing replaces the name but keeps ".js".
    const dot = entry.name.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : entry.name.length);

    let settled = false;

    const cancel = () => {
      if (settled) return;
      settled = true;
      input.replaceWith(label);
      row.draggable = true;
    };

    const commit = async () => {
      if (settled) return;
      const name = input.value.trim();
      if (!name || name === entry.name) return cancel();

      settled = true;
      input.disabled = true;

      try {
        const result = await api.post(`/bots/${botId}/files/rename`, { path: entry.path, name });

        // Renaming the file you are editing should not close the editor.
        if (openFile === entry.path) openFile = result.path;
        toast(`Renamed to ${result.name}`, 'ok', { icon: 'edit' });
        await loadDir(currentPath);
        if (openFile === result.path) loadFile(result.path);
      } catch (err) {
        toast(err.message, 'error');
        settled = false;
        input.disabled = false;
        input.focus();
      }
    };

    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); commit(); }
      else if (event.key === 'Escape') { event.preventDefault(); cancel(); }
    });
    input.addEventListener('blur', commit);
  }

  /* ── move ── */

  async function move(paths, to, label) {
    try {
      const result = await api.post(`/bots/${botId}/files/move`, { paths, to });
      if (!result.moved.length) return;

      // Anything open that travelled with the move is no longer where the
      // editor thinks it is, so let it go rather than show a stale path.
      if (openFile && paths.some((p) => openFile === p || openFile.startsWith(`${p}/`))) {
        openFile = null;
        clear(editorPane).append(empty('file', 'No file open', 'Pick a file from the list to edit it.'));
      }

      toast(`Moved ${result.moved.length === 1 ? result.moved[0] : `${result.moved.length} items`} to ${label || 'the top level'}`,
        'ok', { icon: 'folder' });

      if (selecting) setSelecting(false);
      paintUsage(result.usage);
      await loadDir(currentPath);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /** A picker for moving somewhere that is not on screen, and for keyboards. */
  async function openMove(paths) {
    let folders = [];
    try {
      ({ folders } = await api.get(`/bots/${botId}/files/folders`));
    } catch (err) {
      return toast(err.message, 'error');
    }

    // You cannot move something into itself or into where it already sits.
    const parents = paths.map((p) => p.split('/').slice(0, -1).join('/'));
    const blocked = (folderPath) =>
      paths.some((p) => folderPath === p || folderPath.startsWith(`${p}/`)) ||
      (paths.length === 1 && folderPath === parents[0]);

    let chosen = null;
    const list = el('div.move-list');

    const paint = () => list.replaceChildren(...folders.map((folder) => {
      const off = blocked(folder.path);
      return el(`button.move-option${chosen === folder.path ? '.is-on' : ''}`, {
        type: 'button',
        disabled: off || undefined,
        title: off ? 'Not a valid destination for this item' : `/${folder.path}`,
        style: { paddingLeft: `${11 + folder.depth * 15}px` },
        onclick: () => { chosen = folder.path; paint(); },
      },
        icon('folder', { size: 14 }),
        el('span.truncate', {}, folder.depth === 0 ? 'Workspace root' : folder.name),
        chosen === folder.path ? icon('check', { size: 13 }) : null,
      );
    }));
    paint();

    modal({
      title: paths.length === 1 ? `Move ${paths[0].split('/').pop()}` : `Move ${paths.length} items`,
      icon: 'move',
      subtitle: 'Choose where it should go.',
      body: el('div.stack', {},
        list,
        el('p.hint.row-tight', {}, icon('info', { size: 13 }),
          'You can also drag a row onto a folder.'),
      ),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        {
          label: 'Move here', kind: 'primary',
          onClick: async () => {
            if (chosen === null) { toast('Pick a destination folder.', 'error'); return false; }
            await move(paths, chosen, chosen ? `/${chosen}` : 'the top level');
          },
        },
      ],
    });
  }

  function toggle(path) {
    selected.has(path) ? selected.delete(path) : selected.add(path);
    paintTree({ path: currentPath, empty: false });
    paintToolbar();
  }

  function setSelecting(on) {
    selecting = on;
    selected.clear();
    paintTree({ path: currentPath, empty: false });
    paintToolbar();
  }

  /* ── toolbar: changes shape in selection mode ── */

  function paintToolbar() {
    clear(toolbar);

    if (!selecting) {
      toolbar.append(
        el('button.btn.btn-ghost.btn-sm', { onclick: newFolder }, icon('plus', { size: 14 }), 'New folder'),
        entries.length
          ? el('button.btn.btn-ghost.btn-sm', { onclick: () => setSelecting(true) },
              icon('check', { size: 14 }), 'Select')
          : null,
      );
      return;
    }

    const all = entries.length > 0 && selected.size === entries.length;

    toolbar.append(
      el('span.small.dim', { style: { marginRight: '4px' } },
        selected.size ? `${selected.size} selected` : 'Select items to delete'),
      el('button.btn.btn-ghost.btn-sm', {
        onclick: () => {
          all ? selected.clear() : entries.forEach((e) => selected.add(e.path));
          paintTree({ path: currentPath, empty: false });
          paintToolbar();
        },
      }, all ? 'Clear all' : 'Select all'),
      el('button.btn.btn-ghost.btn-sm', {
        disabled: !selected.size || undefined,
        onclick: () => openMove([...selected]),
      }, icon('move', { size: 14 }), 'Move to'),
      el('button.btn.btn-danger.btn-sm', {
        disabled: !selected.size || undefined,
        onclick: () => confirmDelete([...selected]),
      }, icon('trash', { size: 14 }), selected.size ? `Delete ${selected.size}` : 'Delete'),
      el('button.btn.btn-ghost.btn-sm', { onclick: () => setSelecting(false) }, 'Cancel'),
    );
  }

  // Escape leaves selection mode, the way it leaves every other mode here.
  const onEscape = (event) => {
    if (event.key === 'Escape' && selecting && !document.querySelector('.modal-backdrop')) setSelecting(false);
  };
  document.addEventListener('keydown', onEscape);
  onDispose(() => document.removeEventListener('keydown', onEscape));

  /* ── delete ── */

  /** Files the bot needs in order to start — worth naming before they go. */
  const CRITICAL = new Set(['package.json', 'requirements.txt', 'package-lock.json', 'index.js', 'main.py', 'bot.js', 'app.js']);

  async function confirmDelete(paths) {
    if (!paths.length) return;

    // Ask the server what is actually there, so the dialog states real
    // numbers rather than "this and everything in it".
    let infos = [];
    try {
      infos = await Promise.all(paths.map((path) =>
        api.get(`/bots/${botId}/files/info?path=${encodeURIComponent(path)}`)));
    } catch (err) {
      return toast(err.message, 'error');
    }

    const totals = infos.reduce((sum, i) => ({
      files: sum.files + i.files,
      folders: sum.folders + (i.type === 'dir' ? i.folders + 1 : 0),
      bytes: sum.bytes + i.bytes,
    }), { files: 0, folders: 0, bytes: 0 });

    const single = infos.length === 1 ? infos[0] : null;
    const critical = infos.filter((i) => CRITICAL.has(i.name) || i.type === 'dir');

    const body = el('div.stack', { style: { gap: '12px' } },
      el('p.dim', {},
        single
          ? single.type === 'dir'
            ? `“${single.name}” and everything inside it will be removed.`
            : `“${single.name}” will be removed from the workspace.`
          : `${infos.length} items will be removed from the workspace.`),

      // The count is the whole point of asking: a folder can hide a lot.
      (totals.folders || infos.length > 1)
        ? el('div.card', { style: { background: 'var(--bg-soft)', padding: '13px 15px' } },
            el('div.stack', { style: { gap: '7px' } },
              deleteLine('file', 'Files', `${totals.files}`),
              totals.folders ? deleteLine('folder', 'Folders', `${totals.folders}`) : null,
              deleteLine('drive', 'Frees up', bytes(totals.bytes)),
            ))
        : null,

      critical.some((i) => CRITICAL.has(i.name))
        ? el('div.alert.alert-warn', {},
            icon('alert', { size: 17 }),
            el('span', {}, `This includes ${critical.filter((i) => CRITICAL.has(i.name)).map((i) => i.name).join(', ')} — your bot may not start without it.`))
        : null,

      el('p.tiny.faint', {},
        bot.status === 'running'
          ? 'The bot keeps running on what it already loaded; the change takes effect on the next restart.'
          : 'There is no undo — re-upload your archive to bring files back.'),
    );

    const ok = await confirmDialog({
      title: single ? `Delete ${single.name}?` : `Delete ${infos.length} items?`,
      icon: 'trash',
      message: '',
      confirmLabel: single ? 'Delete' : `Delete ${infos.length} items`,
      body,
    });
    if (!ok) return;

    try {
      const result = await api.del(`/bots/${botId}/files`, { body: { paths } });

      // The open file may have just gone, either directly or with its folder.
      if (openFile && (paths.includes(openFile) || paths.some((p) => openFile.startsWith(`${p}/`)))) {
        openFile = null;
        clear(editorPane).append(empty('file', 'No file open', 'Pick a file from the list to edit it.'));
      }

      toast(describeRemoved(result.removed), 'ok', { icon: 'trash' });

      if (selecting) setSelecting(false);
      paintUsage(result.usage);
      await loadDir(currentPath);

      // Emptying the workspace changes what the bot can do, so the header and
      // its Play button need to hear about it.
      if (!result.hasCode) { await refreshBot(); reloadTab(); }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ── editor ── */

  async function loadFile(path) {
    openFile = path;
    clear(editorPane).append(el('div.skeleton', { style: { height: '380px' } }));

    let file;
    try {
      file = await api.get(`/bots/${botId}/files/content?path=${encodeURIComponent(path)}`);
    } catch (err) {
      return clear(editorPane).append(el('div.alert.alert-error', {}, icon('alert', { size: 16 }), err.message));
    }

    const textarea = el('textarea.editor', { spellcheck: 'false' });
    textarea.value = file.content;

    const saveButton = el('button.btn.btn-primary.btn-sm', {
      onclick: async () => {
        try {
          await api.put(`/bots/${botId}/files/content`, { path, content: textarea.value });
          toast('Saved — restart the bot to apply it', 'ok', { icon: 'save' });
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    }, icon('save', { size: 14 }), 'Save');

    // Ctrl/⌘+S saves, because muscle memory is real.
    textarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveButton.click(); }
    });

    clear(editorPane).append(
      el('div.row-between.wrap-row', { style: { marginBottom: '11px' } },
        el('div', { style: { minWidth: 0 } },
          el('span.small.strong.mono.truncate', {}, path),
          el('div.tiny.faint', {}, `${bytes(file.size)} · ⌘/Ctrl + S to save`),
        ),
        el('div.row', {},
          el('button.btn.btn-ghost.btn-sm', {
            title: 'Move this file',
            onclick: () => openMove([path]),
          }, icon('move', { size: 14 })),
          el('button.btn.btn-danger.btn-sm', {
            title: 'Delete this file',
            onclick: () => confirmDelete([path]),
          }, icon('trash', { size: 14 })),
          saveButton,
        ),
      ),
      textarea,
    );

    paintTree({ path: currentPath, empty: false });
  }

  /* ── new folder ── */

  async function newFolder() {
    const nameInput = el('input.input', { placeholder: 'handlers', maxlength: '80' });
    modal({
      title: 'New folder', icon: 'folder',
      subtitle: currentPath ? `Inside /${currentPath}` : 'At the top of the workspace',
      body: el('div.field', {}, el('span.label', {}, 'Name'), nameInput),
      actions: [
        { label: 'Cancel', kind: 'ghost' },
        {
          label: 'Create', kind: 'primary',
          onClick: async () => {
            const name = nameInput.value.trim();
            if (!name) return false;
            try {
              await api.post(`/bots/${botId}/files/folder`, { path: currentPath ? `${currentPath}/${name}` : name });
              await loadDir(currentPath);
            } catch (err) {
              toast(err.message, 'error');
              return false;
            }
          },
        },
      ],
    });
  }

  /* ── disk meter ── */

  function paintUsage(usage) {
    const used = usage?.usedBytes ?? 0;
    const budget = usage?.budgetBytes ?? 0;
    const pct = budget ? Math.min(100, Math.round((used / budget) * 100)) : 0;

    clear(usageSlot).append(
      el('div.row-between.wrap-row', { style: { marginBottom: '9px' } },
        el('span.tiny.dim', {}, `${bytes(used)} of ${bytes(budget)} used`),
        bot.archive_name
          ? el('span.tiny.faint.row-tight', {}, icon('file', { size: 12 }),
              `${bot.archive_name}${bot.deployed_at ? ` · ${timeAgo(bot.deployed_at)}` : ''}`)
          : null,
      ),
      el(`div.meter${pct >= 90 ? '.warn' : ''}`, {}, el('i', { style: { width: `${pct}%` } })),
    );
  }

  const uploader = uploadPanel({
    botId,
    upload: detail.upload,
    compact: true,
    onDone: async () => { await refreshBot(); reloadTab(); },
  });

  editorPane.append(empty('file', 'No file open', 'Pick a file on the left to view and edit it here.'));
  paintUsage(detail.usage);
  await loadDir('');

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.row-between.wrap-row', {},
      el('div', {},
        el('h3.card-title', {}, icon('folder', { size: 16 }), 'Workspace'),
        el('p.small.dim', { style: { marginTop: '4px' } },
          'Your deployed code. Edits and deletions save straight to disk and take effect on the next restart.'),
      ),
      toolbar,
    ),

    el('div.card', { style: { padding: '13px 15px' } },
      usageSlot,
      el('div', { style: { marginTop: '13px' } }, uploader.node),
      el('p.tiny.faint', { style: { marginTop: '9px' } },
        'Uploading replaces the workspace. Your environment variables are kept, and if the install fails we roll back to what was here before.'),
    ),

    el('div.files', {}, tree, editorPane),
  );
}

const deleteLine = (glyph, label, value) =>
  el('div.row-between', {},
    el('span.small.dim.row-tight', {}, icon(glyph, { size: 13 }), label),
    el('span.small.strong.mono', {}, value),
  );

const describeRemoved = ({ files, folders }) => {
  const parts = [];
  if (files) parts.push(`${files} file${files === 1 ? '' : 's'}`);
  if (folders) parts.push(`${folders} folder${folders === 1 ? '' : 's'}`);
  return parts.length ? `Deleted ${parts.join(' and ')}` : 'Deleted';
};

const step = (n, title, body) =>
  el('div.row', { style: { alignItems: 'flex-start' } },
    el('span.step-num', { style: { width: '26px', height: '26px', borderRadius: '8px', fontSize: '.75rem' } }, n),
    el('div', {},
      el('div.small.strong', {}, title),
      el('div.tiny.dim', {}, body),
    ),
  );

const FILE_ICONS = {
  js: 'code', mjs: 'code', ts: 'code', py: 'code',
  json: 'code', yml: 'settings', yaml: 'settings',
  md: 'scroll', txt: 'file', env: 'key', lock: 'lock',
};
const iconFor = (name) => (name.startsWith('.') ? 'settings' : FILE_ICONS[name.split('.').pop()] || 'file');

/* ══════════════════════════════════════════════════════════════════════
   Metrics
   ══════════════════════════════════════════════════════════════════════ */

async function metricsTab({ botId, bot, onDispose }) {
  const [{ points, summary }, { events }] = await Promise.all([
    api.get(`/bots/${botId}/metrics?window=3600000`),
    api.get(`/bots/${botId}/events`),
  ]);

  // The window the charts hold. Samples arrive every couple of seconds, so an
  // hour is capped rather than unbounded — old points fall off the left.
  const MAX_POINTS = 900;

  const series = {
    mem: points.map((p) => ({ value: p.memMb, ts: p.ts })),
    cpu: points.map((p) => ({ value: p.cpu, ts: p.ts })),
  };

  const memChart = el('div.chart-host');
  const cpuChart = el('div.chart-host');
  const memNow = el('b.metric-now', {}, '—');
  const cpuNow = el('b.metric-now', {}, '—');
  const memMeta = el('span.tiny.faint');
  const cpuMeta = el('span.tiny.faint');
  const liveChip = el('span.chip.row-tight');

  const stats = (values) => {
    if (!values.length) return { avg: 0, peak: 0 };
    const sum = values.reduce((a, b) => a + b, 0);
    return { avg: Math.round((sum / values.length) * 10) / 10, peak: Math.round(Math.max(...values) * 10) / 10 };
  };

  function paint() {
    const memValues = series.mem.map((p) => p.value);
    const cpuValues = series.cpu.map((p) => p.value);
    const memStats = stats(memValues);
    const cpuStats = stats(cpuValues);

    clear(memChart).append(sparkline(series.mem, { color: 'var(--hi)', format: (v) => `${Math.round(v)}M` }));
    clear(cpuChart).append(sparkline(series.cpu, { color: 'var(--text-dim)', format: (v) => `${v.toFixed(0)}%` }));

    memNow.textContent = memValues.length ? `${Math.round(memValues.at(-1))} MB` : '—';
    cpuNow.textContent = cpuValues.length ? `${cpuValues.at(-1).toFixed(1)}%` : '—';
    memMeta.textContent = `avg ${memStats.avg} MB · peak ${memStats.peak} MB`;
    cpuMeta.textContent = `avg ${cpuStats.avg}% · peak ${cpuStats.peak}%`;

    // Say what the reading actually is rather than quoting a fixed cadence.
    const live = bot.status === 'running';
    clear(liveChip).append(
      el(`span.dot.dot-${live ? 'running' : 'stopped'}`),
      live ? 'Live' : 'Not running',
    );
    liveChip.className = live ? 'chip chip-brand row-tight' : 'chip row-tight';
  }

  /**
   * Every sample the supervisor takes arrives here, so the graph moves as the
   * bot does rather than stepping once every ten seconds.
   */
  const offMetric = realtime.on('metric', (payload) => {
    if (payload.botId !== botId) return;

    series.mem.push({ value: payload.memMb, ts: payload.ts });
    series.cpu.push({ value: payload.cpu, ts: payload.ts });
    if (series.mem.length > MAX_POINTS) series.mem.shift();
    if (series.cpu.length > MAX_POINTS) series.cpu.shift();

    paint();
  });

  // A bot that stops should not leave the chart claiming to be live.
  const offStatus = realtime.on('status', (payload) => {
    if (payload.botId !== botId || !payload.status) return;
    bot = { ...bot, status: payload.status };
    paint();
  });

  onDispose(() => { offMetric(); offStatus(); });

  paint();

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.tiles', {},
      tile('Status', bot.status === 'running' ? 'Running' : 'Offline',
        bot.status === 'running' ? `up ${duration(bot.uptimeMs)}` : `last exit ${bot.last_exit_code ?? '—'}`,
        bot.status === 'running' ? 'activity' : 'moon'),
      tile('Memory', `${summary.memAvg} MB`, `peak ${summary.memPeak} MB`, 'memory'),
      tile('CPU', `${summary.cpuAvg}%`, `peak ${summary.cpuPeak}%`, 'cpu'),
      tile('Restarts', `${bot.restart_count}`, `total uptime ${duration(bot.total_uptime_ms)}`, 'restart'),
    ),

    el('div.card', {},
      el('div.row-between.wrap-row', { style: { marginBottom: '13px' } },
        el('div.row', {},
          el('h3.card-title', {}, icon('memory', { size: 15 }), 'Memory'),
          liveChip,
        ),
        el('div.metric-readout', {}, memNow, memMeta),
      ),
      memChart,
    ),

    el('div.card', {},
      el('div.row-between.wrap-row', { style: { marginBottom: '13px' } },
        el('h3.card-title', {}, icon('cpu', { size: 15 }), 'CPU'),
        el('div.metric-readout', {}, cpuNow, cpuMeta),
      ),
      cpuChart,
    ),

    el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '11px' } }, icon('timeMachine', { size: 15 }), 'Activity'),
      events.length
        ? el('div.timeline', {}, events.map((e) =>
            el('div.tl-item', {},
              el('div.tl-ico', {}, icon(e.icon || 'info', { size: 14 })),
              el('div.grow', {},
                el('div.small', {}, e.message),
                el('div.tiny.faint', {}, `${timeAgo(e.created_at)} · ${dateOf(e.created_at)}`),
              ),
            )))
        : empty('history', 'No activity yet', 'Deploys, starts, stops and crashes all show up here.'),
    ),
  );
}

/* ══════════════════════════════════════════════════════════════════════
   Settings
   ══════════════════════════════════════════════════════════════════════ */

async function settingsTab({ botId, bot, ctx, detail, setBot, refreshBot, reloadTab }) {
  const nameInput = el('input.input', { value: bot.name, maxlength: '60' });
  const installInput = el('input.input', { value: bot.install_cmd || '', placeholder: 'npm install --omit=dev  (auto-detected)' });
  const startInput = el('input.input', { value: bot.start_cmd || '', placeholder: 'npm start  (auto-detected)' });
  const stackSelect = el('select.select', {},
    el('option', { value: 'node', selected: bot.stack === 'node' || undefined }, 'Node.js'),
    el('option', { value: 'python', selected: bot.stack === 'python' || undefined }, 'Python'),
  );
  const autoRestart = el('input', { type: 'checkbox', checked: bot.auto_restart || undefined });
  const avatar = avatarField(bot.entitlement, bot.iconChoice || bot.icon);

  /* ── where the code comes from ── */

  const source = { id: bot.source || 'upload' };
  const repoInput = el('input.input', { value: bot.repo_url || '', placeholder: 'https://github.com/you/your-bot' });
  const branchInput = el('input.input', { value: bot.branch || 'main', placeholder: 'main' });
  const autoDeploy = el('input', { type: 'checkbox', checked: bot.auto_deploy !== false || undefined });

  const sourceRow = el('div.choice-row');
  const sourceBody = el('div', { style: { marginTop: '14px' } });

  const paintSource = () => {
    sourceRow.replaceChildren(
      sourceOption('upload', 'upload', 'Upload', 'Send a ZIP whenever you change something'),
      sourceOption('git', 'git', 'Git repository', 'We redeploy automatically when you push'),
    );
    clear(sourceBody).append(source.id === 'upload' ? uploadBody() : gitBody());
  };

  const sourceOption = (id, glyph, label, hint) =>
    el('button.source-option' + (source.id === id ? '.is-on' : ''), {
      type: 'button',
      'aria-pressed': String(source.id === id),
      onclick: () => { source.id = id; paintSource(); },
    },
      el('div.row-tight', {}, icon(glyph, { size: 15 }), el('b.small', {}, label)),
      el('span.tiny.dim', {}, hint),
    );

  const uploadBody = () => el('div.stack', {},
    el('p.small.dim', {},
      'Your bot lives on whatever you last uploaded. Drop a new archive on the Files tab to replace it — ' +
      'we keep your environment variables, and roll back if the install fails.'),
    el('div.row.wrap-row', {},
      el('button.btn.btn-ghost.btn-sm', { onclick: () => ctx.navigate(`/bots/${botId}?tab=files`) },
        icon('upload', { size: 14 }), 'Go to Files'),
      bot.archive_name
        ? el('span.tiny.faint.row-tight', {}, icon('file', { size: 12 }),
            `Last upload: ${bot.archive_name}${bot.deployed_at ? ` · ${timeAgo(bot.deployed_at)}` : ''}`)
        : null,
    ),
  );

  const gitBody = () => {
    const hook = detail.webhook;

    return el('div.stack', {},
      el('p.small.dim', {},
        'Connect a repository and this bot follows it: every push to the branch below is pulled, ' +
        'installed and restarted. You never upload anything by hand again.'),
      el('div.field', {}, el('span.label', {}, 'Repository URL'), repoInput,
        el('span.hint', {}, 'Public HTTPS URL from GitHub, GitLab or Bitbucket.')),
      el('div.field', {}, el('span.label', {}, 'Branch'), branchInput),
      el('label.switch', {},
        autoDeploy, el('span.switch-track'),
        el('div', {},
          el('div.small.strong', {}, 'Redeploy on push'),
          el('div.tiny.dim', {}, 'Turn this off to pull only when you press Sync.'),
        ),
      ),

      hook
        ? el('div.card', { style: { background: 'var(--bg-soft)' } },
            el('h4.small.strong.row-tight', { style: { marginBottom: '10px' } },
              icon('git', { size: 14 }), 'Webhook — add this to your repository'),
            el('p.tiny.dim', { style: { marginBottom: '11px' } },
              'GitHub → Settings → Webhooks → Add webhook. Content type: application/json.'),
            copyRow('Payload URL', hook.url),
            copyRow('Secret', hook.secret, { secret: true }),
          )
        : el('p.hint.row-tight', {}, icon('info', { size: 13 }),
            'Save the repository first and the webhook details appear here.'),
    );
  };

  paintSource();

  /* ── save ── */

  const save = async () => {
    try {
      const payload = {
        name: nameInput.value.trim(),
        icon: avatar.value(),
        install_cmd: installInput.value.trim(),
        start_cmd: startInput.value.trim(),
        stack: stackSelect.value,
        auto_restart: autoRestart.checked,
        source: source.id,
      };
      if (source.id === 'git') {
        payload.repo_url = repoInput.value.trim() || undefined;
        payload.branch = branchInput.value.trim() || 'main';
        payload.auto_deploy = autoDeploy.checked;
      }

      const { bot: updated } = await api.patch(`/bots/${botId}`, payload);
      setBot(updated);
      toast('Settings saved', 'ok', { icon: 'save' });
      await refreshBot();
      reloadTab();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.card', {},
      el('h3.card-title', {}, icon('settings', { size: 16 }), 'General'),
      el('div.stack', {},
        el('div.field', {}, el('span.label', {}, 'Name'), nameInput),
        avatar.node,
        el('div.field', {}, el('span.label', {}, 'Runtime'), stackSelect),
        el('label.switch', { style: { marginTop: '4px' } },
          autoRestart, el('span.switch-track'),
          el('div', {},
            el('div.small.strong', {}, 'Auto-restart on crash'),
            el('div.tiny.dim', {}, 'Retries with backoff, and pauses if the bot crash-loops.'),
          ),
        ),
      ),
    ),

    el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '4px' } }, icon('deploy', { size: 16 }), 'Where the code comes from'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'Most people upload an archive. Connect a repository instead if you want pushes to deploy themselves.'),
      sourceRow,
      sourceBody,
    ),

    el('div.card', {},
      el('h3.card-title', {}, icon('terminal', { size: 16 }), 'Commands'),
      el('div.stack', {},
        el('div.field', {}, el('span.label', {}, 'Install command'), installInput,
          el('span.hint', {}, 'Leave blank and we detect it from package.json or requirements.txt.')),
        el('div.field', {}, el('span.label', {}, 'Start command'), startInput,
          el('span.hint', {}, 'Leave blank and we use npm start, your package main, or main.py.')),
      ),
    ),

    el('div.row.wrap-row', {},
      el('button.btn.btn-primary', { onclick: save }, icon('save', { size: 15 }), 'Save changes'),
      el('button.btn.btn-ghost', { onclick: reloadTab }, icon('undo', { size: 15 }), 'Discard'),
    ),

    el('div.card', { style: { borderColor: 'rgba(244,63,94,.28)' } },
      el('h3.card-title', {}, icon('alert', { size: 16 }), 'Danger zone'),
      el('p.small.dim', { style: { margin: '8px 0 14px' } },
        'Deleting a bot stops it, removes its files, environment variables and logs, and cancels its plan. This cannot be undone.'),
      el('button.btn.btn-danger', {
        onclick: async () => {
          if (!(await confirmDialog({
            title: `Delete ${bot.name}?`, icon: 'trash',
            message: 'Everything for this bot is removed — code, environment variables and log history. There is no undo.',
            confirmLabel: 'Delete permanently',
          }))) return;
          await api.del(`/bots/${botId}`);
          toast(`${bot.name} deleted`, 'ok', { icon: 'trash' });
          await ctx.refreshMe();
          ctx.navigate('/bots');
        },
      }, icon('trash', { size: 15 }), 'Delete this bot'),
    ),
  );
}

/** A read-only value with a copy button — for webhook URLs and secrets. */
function copyRow(label, value, { secret = false } = {}) {
  let shown = !secret;
  const field = el('input.input.mono', {
    readonly: true,
    value: shown ? value : '•'.repeat(Math.min(40, value.length)),
    style: { fontSize: '.76rem' },
  });

  const reveal = el('button.btn.btn-ghost.btn-sm', {
    type: 'button',
    onclick: () => { shown = !shown; field.value = shown ? value : '•'.repeat(Math.min(40, value.length)); },
    title: 'Show or hide',
  }, icon('eye', { size: 14 }));

  return el('div.field', { style: { marginBottom: '11px' } },
    el('span.label', {}, label),
    el('div.row', { style: { gap: '7px' } },
      field,
      secret ? reveal : null,
      el('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast(`${label} copied`, 'ok', { icon: 'copy' });
          } catch {
            // Clipboard access needs a secure context; select it instead so
            // Ctrl+C still works.
            field.value = value;
            field.select();
            toast('Press Ctrl+C to copy', 'info', { icon: 'copy' });
          }
        },
      }, icon('copy', { size: 14 })),
    ),
  );
}

/* ── helpers ───────────────────────────────────────────────────────────── */

const button = (glyph, label, kind, onclick, disabled = false, why = '') =>
  el(`button.btn.btn-${kind}`, {
    type: 'button', onclick,
    disabled: disabled || undefined,
    title: disabled && why ? why : undefined,
  }, icon(glyph, { size: 15 }), label);

const repoName = (url) => String(url).replace(/^https?:\/\/(www\.)?[^/]+\//, '').replace(/\.git\/?$/, '');
