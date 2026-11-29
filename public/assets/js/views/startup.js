/**
 * Startup — the runtime, the entry file, and the command that launches them.
 *
 * The whole tab is built around one promise: whatever the resolved command
 * says at the bottom is exactly what runs. So the preview updates as you
 * type, before you save, and the variables are substituted live.
 */
import { api, el, clear, toast } from '../api.js';
import { icon } from '../icons.js';

export default async function startupTab({ botId, bot, refreshBot, reloadTab }) {
  const data = await api.get(`/bots/${botId}/startup`);

  const state = {
    runtime: data.current.runtime,
    version: data.current.version || '',
    entryFile: data.current.entryFile,
    startTemplate: data.current.startTemplate,
    installCommand: data.current.installCommand || '',
  };

  const runtimeOf = (id) => data.runtimes.find((r) => r.id === id) || data.runtimes[0];

  /* ── runtime picker ── */

  const runtimeGrid = el('div.runtime-grid');
  const versionField = el('div.field');
  const preview = el('div.command-preview');

  const paintRuntimes = () => {
    runtimeGrid.replaceChildren(...data.runtimes.map((runtime) => {
      const on = runtime.id === state.runtime;
      return el(`button.runtime-option${on ? '.is-on' : ''}${runtime.available ? '' : '.is-off'}`, {
        type: 'button',
        disabled: !runtime.available || undefined,
        'aria-pressed': String(on),
        title: runtime.available
          ? `${runtime.label}${runtime.hostVersion ? ` ${runtime.hostVersion}` : ''} on this server`
          : `${runtime.label} is not installed on this server`,
        onclick: () => {
          state.runtime = runtime.id;
          // A new runtime means a new default command; keeping the old one
          // would leave `python main.py` running under Node.
          state.startTemplate = runtime.defaultStart;
          state.entryFile = runtime.entryDefaults[0];
          state.version = runtime.versions[0] || '';
          paintAll();
        },
      },
        icon(runtime.icon, { size: 17 }),
        el('span.runtime-name', {}, runtime.label),
        runtime.available
          ? el('span.tiny.faint', {}, runtime.hostVersion || 'installed')
          : el('span.tiny.faint', {}, 'not installed'),
      );
    }));
  };

  const paintVersion = () => {
    const runtime = runtimeOf(state.runtime);
    const select = el('select.select', {
      onchange: (e) => { state.version = e.target.value; paintPreview(); },
    },
      el('option', { value: '', selected: !state.version || undefined }, 'Host default'),
      runtime.versions.map((v) =>
        el('option', { value: v, selected: state.version === v || undefined }, v)),
    );

    clear(versionField).append(
      el('span.label', {}, 'Version'),
      select,
      el('span.hint', {},
        runtime.hostVersion
          ? `This server runs ${runtime.label} ${runtime.hostVersion}. Your choice is passed to the start command as $\{RUNTIME_VERSION}.`
          : 'Passed to the start command as $\{RUNTIME_VERSION}.'),
    );
  };

  /* ── entry file ── */

  const entryInput = el('input.input.mono', {
    value: state.entryFile,
    list: 'entryOptions',
    placeholder: runtimeOf(state.runtime).entryDefaults[0],
    oninput: (e) => { state.entryFile = e.target.value; paintPreview(); },
  });

  const entryList = el('datalist', { id: 'entryOptions' },
    data.entryCandidates.map((f) => el('option', { value: f })));

  // Files we can actually see, so nobody has to remember the path.
  const entryChips = data.entryCandidates.length
    ? el('div.chip-row', {}, data.entryCandidates.slice(0, 8).map((file) =>
        el('button.chip.chip-pick', {
          type: 'button',
          onclick: () => { state.entryFile = file; entryInput.value = file; paintPreview(); },
        }, file)))
    : null;

  /* ── commands ── */

  const startInput = el('input.input.mono', {
    value: state.startTemplate,
    oninput: (e) => { state.startTemplate = e.target.value; paintPreview(); },
  });

  const installInput = el('input.input.mono', {
    value: state.installCommand,
    placeholder: runtimeOf(state.runtime).defaultInstall || 'nothing to install',
    oninput: (e) => { state.installCommand = e.target.value; },
  });

  /** Substitute the variables exactly the way the server does. */
  const resolve = () => state.startTemplate
    .replaceAll('${STARTUP_FILE}', state.entryFile)
    .replaceAll('$STARTUP_FILE', state.entryFile)
    .replaceAll('${RUNTIME_VERSION}', state.version)
    .replaceAll('$RUNTIME_VERSION', state.version)
    .trim();

  const paintPreview = () => {
    const resolved = resolve();
    clear(preview).append(
      el('div.tiny.faint.row-tight', { style: { marginBottom: '7px' } },
        icon('terminal', { size: 12 }), 'This is what runs'),
      el('code.command-line', {}, resolved || '—'),
      !resolved
        ? el('p.hint.row-tight', {}, icon('alert', { size: 13 }), 'The command is empty — your bot cannot start.')
        : null,
    );
  };

  const paintAll = () => {
    paintRuntimes();
    paintVersion();
    entryInput.value = state.entryFile;
    entryInput.placeholder = runtimeOf(state.runtime).entryDefaults[0];
    startInput.value = state.startTemplate;
    installInput.placeholder = runtimeOf(state.runtime).defaultInstall || 'nothing to install';
    paintPreview();
  };
  paintAll();

  /* ── save ── */

  const save = async () => {
    if (!state.startTemplate.trim()) return toast('Give it a start command.', 'error');
    try {
      await api.patch(`/bots/${botId}`, {
        stack: state.runtime,
        runtime_version: state.version || undefined,
        entry_file: state.entryFile.trim(),
        start_template: state.startTemplate.trim(),
        install_cmd: state.installCommand.trim(),
      });
      toast(bot.status === 'running'
        ? 'Saved — restart the bot to run the new command'
        : 'Startup saved', 'ok', { icon: 'save' });
      await refreshBot();
      reloadTab();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const unavailable = data.runtimes.filter((r) => !r.available);

  return el('div.stack', { style: { marginTop: '18px' } },
    el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '4px' } }, icon('code', { size: 16 }), 'Runtime'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'What your bot is executed with. Only runtimes this server actually has are selectable.'),
      runtimeGrid,
      unavailable.length
        ? el('p.hint.row-tight', { style: { marginTop: '12px' } }, icon('info', { size: 13 }),
            `${unavailable.map((r) => r.label).join(', ')} would need installing on the server first — ask support if you need one.`)
        : null,
      el('div', { style: { marginTop: '16px' } }, versionField),
    ),

    el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '4px' } }, icon('file', { size: 16 }), 'Entry file'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'The file your bot starts from. Available in the start command as ${STARTUP_FILE}.'),
      el('div.field', {},
        entryInput,
        entryList,
        el('span.hint', {}, 'Relative to the top of your workspace.'),
      ),
      entryChips
        ? el('div', { style: { marginTop: '12px' } },
            el('div.tiny.faint', { style: { marginBottom: '7px' } }, 'Found in your files:'),
            entryChips)
        : null,
    ),

    el('div.card', {},
      el('h3.card-title', { style: { marginBottom: '4px' } }, icon('terminal', { size: 16 }), 'Commands'),
      el('p.small.dim', { style: { marginBottom: '14px' } },
        'Both accept ${STARTUP_FILE} and ${RUNTIME_VERSION}, substituted when the bot starts.'),
      el('div.stack', {},
        el('div.field', {},
          el('span.label', {}, 'Start command'),
          startInput,
          el('span.hint', {}, 'Runs every time the bot starts.'),
        ),
        el('div.field', {},
          el('span.label', {}, 'Install command'),
          installInput,
          el('span.hint', {},
            `Runs on deploy. Leave blank for the default${runtimeOf(state.runtime).defaultInstall ? ` — ${runtimeOf(state.runtime).defaultInstall}` : ''}.`),
        ),
      ),
      el('div', { style: { marginTop: '15px' } }, preview),
    ),

    el('div.row.wrap-row', {},
      el('button.btn.btn-primary', { onclick: save }, icon('save', { size: 15 }), 'Save startup'),
      el('button.btn.btn-ghost', { onclick: reloadTab }, icon('undo', { size: 15 }), 'Discard'),
      bot.status === 'running'
        ? el('span.tiny.faint.row-tight', { style: { marginLeft: '4px' } },
            icon('info', { size: 12 }), 'The bot is running — changes apply on the next restart.')
        : null,
    ),
  );
}
