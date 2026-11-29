import { el, duration } from '../api.js';
import { icon } from '../icons.js';

/** Shared pieces used across dashboard views. */

export const STATUS = {
  running: { label: 'Running', chip: 'chip-brand' },
  stopped: { label: 'Stopped', chip: '' },
  crashed: { label: 'Crashed', chip: 'chip-danger' },
  failed: { label: 'Failed', chip: 'chip-danger' },
  deploying: { label: 'Deploying', chip: 'chip-warn' },
  created: { label: 'Not deployed', chip: '' },
};

export function statusChip(status, { pending = false } = {}) {
  const meta = STATUS[status] || STATUS.stopped;
  return el(meta.chip ? `span.chip.${meta.chip}` : 'span.chip', {},
    el(`span.dot.dot-${status}`),
    pending && status !== 'running' ? 'Restarting…' : meta.label,
  );
}

export const sectionHead = (title, subtitle, ...actions) =>
  el('div.page-head', {},
    el('div', {},
      el('h2', {}, title),
      subtitle ? el('p.dim.small', { style: { marginTop: '5px' } }, subtitle) : null,
    ),
    actions.length ? el('div.row.wrap-row', {}, actions) : null,
  );

/** `glyph` is an icon name from icons.js. */
export const tile = (label, value, sub, glyph) =>
  el('div.tile', {},
    el('div.tile-label', {}, glyph ? icon(glyph, { size: 13 }) : null, label),
    el('div.tile-value', {}, value),
    sub ? el('div.tile-sub', {}, sub) : null,
  );

export const empty = (glyph, title, message, action) =>
  el('div.empty', {},
    el('div.empty-icon', {}, icon(glyph, { size: 26 })),
    el('h3', {}, title),
    message ? el('p.dim', { style: { maxWidth: '46ch' } }, message) : null,
    action || null,
  );

export const uptime = (bot) => (bot.status === 'running' ? duration(bot.uptimeMs) : '—');

/**
 * A small area chart drawn as inline SVG. No chart library for two series —
 * this is 40 lines and themes itself.
 */
export function sparkline(points, { color = 'var(--hi)', height = 160, format = (v) => v } = {}) {
  const width = 600;
  const pad = { top: 12, right: 8, bottom: 20, left: 42 };

  const svg = (tag, attrs = {}, ...kids) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    kids.forEach((kid) => node.append(kid));
    return node;
  };

  const root = svg('svg', {
    class: 'chart', viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'none', style: `height:${height}px`, role: 'img',
  });

  if (points.length < 2) {
    root.append(svg('text', {
      x: width / 2, y: height / 2, 'text-anchor': 'middle',
      fill: 'var(--text-faint)', 'font-size': '13', 'font-family': 'var(--font)',
    }));
    root.lastChild.textContent = 'Collecting data…';
    return root;
  }

  const values = points.map((p) => p.value);
  const peak = Math.max(...values, 0.001);
  const top = peak * 1.18;

  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (i) => pad.left + (i / (points.length - 1)) * plotW;
  const y = (v) => pad.top + plotH - (v / top) * plotH;

  // Horizontal guides, labelled with real values.
  for (let i = 0; i <= 2; i++) {
    const value = (top / 2) * i;
    const gy = y(value);
    root.append(svg('line', { class: 'chart-grid', x1: pad.left, x2: width - pad.right, y1: gy, y2: gy }));
    const label = svg('text', {
      x: pad.left - 7, y: gy + 4, 'text-anchor': 'end',
      fill: 'var(--text-faint)', 'font-size': '10', 'font-family': 'var(--mono)',
    });
    label.textContent = format(value);
    root.append(label);
  }

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  root.append(
    svg('path', { class: 'chart-area', d: `${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`, fill: color }),
    svg('path', { class: 'chart-line', d: line, stroke: color }),
    svg('circle', { cx: x(points.length - 1), cy: y(values.at(-1)), r: 3.5, fill: color }),
  );

  return root;
}
