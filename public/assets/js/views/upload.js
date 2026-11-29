/**
 * Archive upload.
 *
 * The file is sent as the raw request body rather than multipart form data —
 * there is only ever one file, and XHR gives us a real progress event for it,
 * which `fetch` still cannot do for uploads.
 */
import { el, session, bytes as formatBytes, toast } from '../api.js';
import { icon } from '../icons.js';

/**
 * @param {string} botId
 * @param {File} file
 * @param {(fraction:number)=>void} onProgress
 * @returns {Promise<object>} the deploy result
 */
export function uploadArchive(botId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/bots/${botId}/upload`);
    xhr.setRequestHeader('Authorization', `Bearer ${session.token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Filename', file.name.replace(/[^\x20-\x7E]/g, '_'));

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    });

    xhr.addEventListener('load', () => {
      let payload = {};
      try { payload = JSON.parse(xhr.responseText); } catch { /* handled below */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(payload);
      reject(new Error(payload.error?.message || `Upload failed (${xhr.status})`));
    });
    xhr.addEventListener('error', () => reject(new Error('The connection dropped during upload.')));
    xhr.addEventListener('abort', () => reject(new Error('Upload cancelled.')));

    xhr.send(file);
  });
}

const ACCEPT = '.zip,.rar,.7z,.tar,.gz,.tgz';

/**
 * A drop target plus a file picker, sharing one progress bar.
 *
 * @param {object} spec
 * @param {string} spec.botId
 * @param {object} spec.upload   the server's `upload` block: accepts, formats, maxBytes
 * @param {() => void} spec.onDone  called after a successful deploy
 * @param {boolean} [spec.compact] a slimmer version for the files toolbar
 */
export function uploadPanel({ botId, upload, onDone, compact = false }) {
  const input = el('input', { type: 'file', accept: ACCEPT, hidden: true });
  const bar = el('i');
  const meter = el('div.meter', { hidden: true }, bar);
  const statusLine = el('p.tiny.dim');

  let busy = false;

  const setBusy = (on) => {
    busy = on;
    zone.classList.toggle('is-busy', on);
    meter.hidden = !on;
    pickButton.disabled = on || undefined;
  };

  async function send(file) {
    if (busy || !file) return;

    if (upload?.maxBytes && file.size > upload.maxBytes) {
      return void toast(`${file.name} is ${formatBytes(file.size)} — this bot's plan allows ${formatBytes(upload.maxBytes)}.`, 'error');
    }

    setBusy(true);
    bar.style.width = '0%';
    statusLine.textContent = `Uploading ${file.name}…`;

    try {
      const result = await uploadArchive(botId, file, (fraction) => {
        bar.style.width = `${Math.round(fraction * 100)}%`;
        // The server still has to unpack and install after the bytes land.
        statusLine.textContent = fraction >= 1
          ? 'Unpacking and installing…'
          : `Uploading ${file.name} — ${Math.round(fraction * 100)}%`;
      });

      statusLine.textContent = '';
      toast(`Unpacked ${result.files} file${result.files === 1 ? '' : 's'} — start command: ${result.startCmd}`, 'ok', { icon: 'checkCircle' });
      onDone?.(result);
    } catch (err) {
      statusLine.textContent = '';
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      input.value = '';
    }
  }

  input.addEventListener('change', () => send(input.files?.[0]));

  const pickButton = el('button.btn.btn-primary' + (compact ? '.btn-sm' : ''), {
    type: 'button',
    onclick: () => input.click(),
  }, icon('upload', { size: compact ? 14 : 15 }), compact ? 'Upload' : 'Choose a file');

  const zone = el(`div.dropzone${compact ? '.dropzone-compact' : ''}`, {
    onclick: (e) => { if (!e.target.closest('button')) input.click(); },
  });

  // dragover must be cancelled or the browser opens the file instead.
  let depth = 0;
  zone.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; zone.classList.add('is-over'); });
  zone.addEventListener('dragover', (e) => e.preventDefault());
  zone.addEventListener('dragleave', () => { if (--depth <= 0) zone.classList.remove('is-over'); });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    zone.classList.remove('is-over');
    send(e.dataTransfer?.files?.[0]);
  });

  const formats = upload?.formats || {};
  const unavailable = ['rar', '7z'].filter((f) => formats[f] === false);

  /**
   * The formats this host can actually open, named as badges. Saying "ZIP,
   * RAR, TAR" as three marks is quicker to read than a sentence, and it makes
   * the unsupported one visibly absent rather than silently missing.
   */
  const badges = el('div.format-badges', {},
    ['zip', 'tar', 'rar'].map((f) => {
      const ok = formats[f] !== false && formats[f === 'tar' ? 'tar' : f] !== false;
      return el(`span.format-badge${ok ? '' : '.is-off'}`, { title: ok ? `${f.toUpperCase()} supported` : `${f.toUpperCase()} needs an extractor this server does not have` },
        icon(f, { size: 15 }), f.toUpperCase());
    }),
  );

  zone.append(
    input,
    compact
      ? el('div.row', {}, icon('upload', { size: 15 }), el('span.small', {}, 'Drop an archive here'), el('div.grow'), pickButton)
      : el('div.stack', { style: { justifyItems: 'center', gap: '10px' } },
          el('div.empty-icon', {}, icon('upload', { size: 24 })),
          el('h3', { style: { fontSize: '1.05rem' } }, 'Drop your bot here'),
          el('p.small.dim', { style: { maxWidth: '44ch', textAlign: 'center' } },
            'An archive of your project. We unpack it, install dependencies, and work out the start command.'),
          pickButton,
          badges,
          upload?.maxBytes
            ? el('p.tiny.faint', {}, `Up to ${formatBytes(upload.maxBytes)} on this bot's plan`)
            : null,
          unavailable.length
            ? el('p.tiny.faint.row-tight', {}, icon('info', { size: 12 }),
                `${unavailable.join(' and ').toUpperCase()} needs an extractor this server does not have — use ZIP instead.`)
            : null,
        ),
    meter,
    statusLine,
  );

  return { node: zone, send };
}
