/**
 * Network — the address this bot listens on.
 *
 * Every bot is given one port for its lifetime and told about it through
 * SERVER_PORT. Most bots never listen on anything and can ignore it; the ones
 * that do (a dashboard, a webhook receiver, a small API) need a stable
 * address, so the number never moves once allocated.
 */
import { api, el, clear, toast } from '../api.js';
import { icon } from '../icons.js';
import { tile } from './components.js';

const SNIPPETS = {
  node: `const port = process.env.SERVER_PORT || 3000;\napp.listen(port);`,
  bun: `const port = process.env.SERVER_PORT || 3000;\nBun.serve({ port, fetch: handler });`,
  nodemon: `const port = process.env.SERVER_PORT || 3000;\napp.listen(port);`,
  python: `import os\nport = int(os.environ.get("SERVER_PORT", 8000))\nuvicorn.run(app, port=port)`,
  go: `port := os.Getenv("SERVER_PORT")\nhttp.ListenAndServe(":"+port, nil)`,
  java: `int port = Integer.parseInt(System.getenv().getOrDefault("SERVER_PORT", "8080"));`,
  php: `$port = getenv('SERVER_PORT') ?: 8080;`,
  rust: `let port: u16 = std::env::var("SERVER_PORT")\n    .unwrap_or("8080".into()).parse()?;`,
  lua: `local port = os.getenv("SERVER_PORT") or 8080`,
};

export default async function networkTab({ botId, bot, reloadTab }) {
  const { network } = await api.get(`/bots/${botId}/network`);

  const statusSlot = el('div');

  const paintStatus = () => clear(statusSlot).append(
    network.listening
      ? el('span.chip.chip-brand.row-tight', {}, el('span.dot.dot-running'), 'Something is listening')
      : el('span.chip.row-tight', {}, el('span.dot.dot-stopped'), 'Nothing listening'),
  );
  paintStatus();

  const snippet = SNIPPETS[bot.runtime] || SNIPPETS.node;

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.row-between.wrap-row', {},
      el('div', {},
        el('h3.card-title', {}, icon('wifi', { size: 16 }), 'Network'),
        el('p.small.dim', { style: { marginTop: '4px' } },
          'The address people reach this bot on. Copy it, or read the port from the environment.'),
      ),
      el('button.btn.btn-ghost.btn-sm', { onclick: reloadTab }, icon('restart', { size: 14 }), 'Refresh'),
    ),

    el('div.tiles', {},
      tile('Port', String(network.port), 'yours for the life of this bot', 'wifi'),
      tile('Host', network.host, 'this server', 'globe'),
      tile('Variable', network.envVar, 'read it from the environment', 'key'),
      tile('Status', network.listening ? 'Listening' : 'Idle',
        network.listening ? 'accepting connections' : 'no socket open', network.listening ? 'activity' : 'moon'),
    ),

    /* ── the address, front and centre ── */

    el('div.card', {},
      el('div.row-between.wrap-row', { style: { marginBottom: '13px' } },
        el('h4.small.strong.row-tight', {}, icon('globe', { size: 14 }), 'Primary address'),
        statusSlot,
      ),
      el('div.address-row', {},
        el('code.address', {}, network.address),
        el('button.btn.btn-ghost.btn-sm', {
          onclick: () => copy(network.address, 'Address'),
        }, icon('copy', { size: 14 }), 'Copy'),
      ),
      el('p.tiny.faint', { style: { marginTop: '11px' } },
        `Bind to 0.0.0.0 and port ${network.port} — or better, read ${network.envVar} from the environment so the number can never go stale.`),
    ),

    /* ── how to use it ── */

    el('div.card', {},
      el('h4.small.strong.row-tight', { style: { marginBottom: '5px' } },
        icon('code', { size: 14 }), 'Listening on the right port'),
      el('p.small.dim', { style: { marginBottom: '12px' } },
        `We set ${network.envVar} in your bot's environment at start-up. PORT is set to the same value, for libraries that expect it.`),
      el('div.snippet', {},
        el('pre', {}, el('code', {}, snippet)),
        el('button.icon-btn', {
          type: 'button', title: 'Copy this snippet',
          onclick: () => copy(snippet, 'Snippet'),
        }, icon('copy', { size: 13 })),
      ),
    ),

    /* ── extra ports: honest about what the plan includes ── */

    el('div.card', {},
      el('div.row-between.wrap-row', { style: { marginBottom: '10px' } },
        el('h4.small.strong.row-tight', {}, icon('layers', { size: 14 }), 'Additional ports'),
        el('span.chip', {}, `${network.extraPorts.length} of ${network.maxExtraPorts}`),
      ),
      network.maxExtraPorts
        ? el('p.small.dim', {},
            `${bot.entitlement.plan?.name || 'This plan'} can open up to ${network.maxExtraPorts} more ports alongside the primary one. ` +
            'Ask support and we will assign them — self-service is coming.')
        : el('div.stack', { style: { gap: '11px' } },
            el('p.small.dim', {},
              'Your plan exposes the primary port only. Pro and Business can open up to four more.'),
            el('a.btn.btn-ghost.btn-sm', { href: `#/bots/${botId}?tab=plan`, style: { justifySelf: 'start' } },
              icon('ticket', { size: 14 }), 'See plans'),
          ),
    ),
  );
}

/**
 * Clipboard access needs a secure context, which a plain-HTTP install will not
 * have. Falling back to a selected field keeps Ctrl+C working there.
 */
async function copy(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label} copied`, 'ok', { icon: 'copy' });
  } catch {
    const field = el('textarea', { style: { position: 'fixed', opacity: '0', pointerEvents: 'none' } });
    field.value = text;
    document.body.append(field);
    field.select();
    const worked = document.execCommand?.('copy');
    field.remove();
    toast(worked ? `${label} copied` : 'Select the text and press Ctrl+C', worked ? 'ok' : 'info', { icon: 'copy' });
  }
}
