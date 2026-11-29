/**
 * Packages — the bot's declared dependencies.
 *
 * This edits the customer's own manifest on disk rather than a list we keep
 * separately, so what the panel shows and what `npm install` reads can never
 * drift apart. Nothing installs here: packages land at the next restart, and
 * the tab says so rather than implying otherwise.
 */
import { api, el, clear, toast, confirmDialog } from '../api.js';
import { icon } from '../icons.js';
import { empty } from './components.js';

export default async function packagesTab({ botId, bot, reloadTab }) {
  let data = await api.get(`/bots/${botId}/packages`);

  const list = el('div.card', { style: { padding: '0' } });
  const nameInput = el('input.input.mono', { placeholder: data.kind === 'pip' ? 'requests' : 'discord.js', maxlength: '214' });
  const rangeInput = el('input.input.mono', { placeholder: data.kind === 'pip' ? '==2.31.0' : '^14.15.3', maxlength: '40' });
  const devToggle = el('input', { type: 'checkbox' });

  /* ── a runtime with no manifest we can edit ── */

  if (!data.supported) {
    return el('div.stack', { style: { marginTop: '18px' } },
      el('div.card.card-pad-lg', {},
        empty('layers', 'No package manifest',
          `${bot.runtime} projects do not declare dependencies in a file we can edit. Anything vendored with your code is uploaded as-is.`),
      ),
    );
  }

  if (data.readOnly) {
    return el('div.stack', { style: { marginTop: '18px' } },
      el('div.card', {},
        el('h3.card-title', { style: { marginBottom: '4px' } }, icon('layers', { size: 16 }), data.manifest),
        el('p.small.dim', { style: { marginBottom: '14px' } },
          `We show ${data.manifest} but do not edit it — its format is easy to break and hard to round-trip safely. Edit it on the Files tab.`),
        el('pre.manifest-preview', {}, data.raw || ''),
      ),
    );
  }

  /* ── the list ── */

  function paint() {
    clear(list);

    if (!data.packages.length) {
      return list.append(el('div', { style: { padding: '16px 4px' } },
        empty('layers', 'No dependencies yet',
          data.exists
            ? `${data.manifest} is here but declares nothing. Add your first package below.`
            : `${data.manifest} will be created when you add your first package.`)));
    }

    const runtime = data.packages.filter((p) => !p.dev);
    const dev = data.packages.filter((p) => p.dev);

    const section = (label, rows) => rows.length
      ? [
          el('div.package-group', {}, label, el('span.tiny.faint', {}, `${rows.length}`)),
          ...rows.map(packageRow),
        ]
      : [];

    list.append(...section('Dependencies', runtime), ...section('Development', dev));
  }

  function packageRow(pkg) {
    return el('div.package-row', {},
      icon('layers', { size: 15 }),
      el('div.grow', { style: { minWidth: 0 } },
        el('div.small.strong.mono.truncate', {}, pkg.name),
        el('div.tiny.faint', {}, pkg.range || 'any version'),
      ),

      // "Declared but not installed" is exactly the state that explains a
      // crash on start, so it is worth naming.
      pkg.installed === false
        ? el('span.chip.chip-warn', { title: 'Declared here but not in node_modules yet — restart to install it' }, 'pending')
        : pkg.installed === true
          ? el('span.chip', { title: 'Installed' }, 'installed')
          : null,

      el('span.file-actions', {},
        el('a.icon-btn', {
          href: data.kind === 'pip'
            ? `https://pypi.org/project/${encodeURIComponent(pkg.name)}/`
            : `https://www.npmjs.com/package/${encodeURIComponent(pkg.name)}`,
          target: '_blank', rel: 'noopener',
          title: `View ${pkg.name} on ${data.kind === 'pip' ? 'PyPI' : 'npm'}`,
        }, icon('external', { size: 13 })),
        el('button.icon-btn.danger', {
          type: 'button',
          title: `Remove ${pkg.name}`,
          'aria-label': `Remove ${pkg.name}`,
          onclick: () => remove(pkg),
        }, icon('trash', { size: 13 })),
      ),
    );
  }

  /* ── add & remove ── */

  async function add() {
    const name = nameInput.value.trim();
    if (!name) return toast('Name the package first.', 'error');

    try {
      const result = await api.post(`/bots/${botId}/packages`, {
        name,
        range: rangeInput.value.trim() || undefined,
        dev: devToggle.checked,
      });
      data = result.packages;
      nameInput.value = '';
      rangeInput.value = '';
      nameInput.focus();
      paint();
      toast(`${result.name} added — restart to install it`, 'ok', { icon: 'layers' });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function remove(pkg) {
    const ok = await confirmDialog({
      title: `Remove ${pkg.name}?`,
      icon: 'trash',
      message: `It comes out of ${data.manifest}. The files already in node_modules stay until the next deploy, so your bot keeps running for now.`,
      confirmLabel: 'Remove',
    });
    if (!ok) return;

    try {
      const result = await api.del(`/bots/${botId}/packages/${encodeURIComponent(pkg.name)}`);
      data = result.packages;
      paint();
      toast(`${pkg.name} removed`, 'ok', { icon: 'trash' });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  rangeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });

  paint();

  const pending = data.packages.filter((p) => p.installed === false).length;

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.row-between.wrap-row', {},
      el('div', {},
        el('h3.card-title', {}, icon('layers', { size: 16 }), 'Packages'),
        el('p.small.dim', { style: { marginTop: '4px' } },
          `Declared in ${data.manifest}. They are installed automatically at every start, so changes take effect on the next restart.`),
      ),
      data.kind === 'npm' && data.meta?.name
        ? el('span.chip.mono', {}, `${data.meta.name}@${data.meta.version || '—'}`)
        : null,
    ),

    pending
      ? el('div.alert.alert-warn', { style: { alignItems: 'center' } },
          icon('hourglass', { size: 17 }),
          el('div.grow', {},
            el('div.strong', {}, `${pending} package${pending === 1 ? '' : 's'} waiting to install`),
            el('div.small', { style: { opacity: '.85', marginTop: '2px' } },
              'They are declared but not on disk yet. Restart the bot and they will be installed.'),
          ),
        )
      : null,

    el('div.card', {},
      el('h4.small.strong.row-tight', { style: { marginBottom: '12px' } },
        icon('plus', { size: 14 }), `Add a package from ${data.kind === 'pip' ? 'PyPI' : 'npm'}`),
      el('div.package-add', {},
        el('div.field.grow', {}, el('span.label', {}, 'Name'), nameInput),
        el('div.field', { style: { minWidth: '140px' } },
          el('span.label', {}, data.kind === 'pip' ? 'Specifier' : 'Version'),
          rangeInput,
        ),
        el('button.btn.btn-primary', { onclick: add }, icon('plus', { size: 15 }), 'Add'),
      ),
      data.kind === 'npm'
        ? el('label.switch', { style: { marginTop: '13px' } },
            devToggle, el('span.switch-track'),
            el('div', {},
              el('div.small.strong', {}, 'Add as a dev dependency'),
              el('div.tiny.dim', {}, 'Kept out of the production install, so it never ships with your bot.'),
            ),
          )
        : el('p.hint', { style: { marginTop: '11px' } },
            'Leave the specifier blank for the latest version, or use ==1.2.3 to pin one.'),
    ),

    list,
  );
}
