/**
 * Icon system — Lucide (ISC licence: free for commercial use, no attribution).
 *
 * Paths are inlined rather than fetched: our Content-Security-Policy blocks
 * external image hosts, and a self-hosted set means no third-party request on
 * any page load. Every icon is a 24×24 grid with a 2px stroke, so they stay
 * optically consistent from 14px to 48px.
 *
 *   icon('rocket')                 → <svg> element
 *   iconHTML('rocket', { size })   → string, for template contexts
 *   hydrateIcons(root)             → swaps [data-icon] placeholders in static HTML
 */

/**
 * Icons that ship as artwork rather than paths. Two kinds live here:
 *
 *   - brand marks (GitHub, WhatsApp, Telegram…), where the shape is the brand
 *     and redrawing it would be wrong;
 *   - the icons8 line set, which is black-on-transparent and therefore gets
 *     `filter: invert(1)` from `.ico-img` so it reads white on our surfaces.
 *
 * Everything else resolves to a Lucide path below. Every filename here is
 * checked against public/assets/img — a missing file renders a broken image,
 * so add the asset before adding the entry.
 */
const IMAGE_ICONS = {
  /* brand marks — full-colour artwork, left exactly as drawn */
  discord: 'icons8-discord-new-50.png',
  gmail: 'icons8-gmail-logo-50.png',
  gmailLogo: 'icons8-gmail-logo-50.png',
  telegram: 'icons8-telegram-50.png',
  whatsapp: 'icons8-whatsapp-logo-50.png',

  /* icons8 line set — black artwork, inverted to white by .ico-img.
     Full-colour icons8 pieces (done, edit-pencil, robot-emoji, sparkling-1)
     are deliberately absent: inverting them muddies the colour, and the
     Lucide path is the better mark on a monochrome surface. */
  github: 'icons8-github-50.png',
  githubLogo: 'icons8-github-50.png',
  card: 'icons8-card-payment-50.png',
  customerSupport: 'icons8-customer-support-50.png',
  customer: 'icons8-customer-support-50.png',
  support: 'icons8-customer-support-50.png',
  headset: 'icons8-customer-support-50.png',
  error: 'icons8-error-50.png',
  forgotPassword: 'icons8-forgot-password-50.png',
  history: 'icons8-activity-history-50.png',
  highPriority: 'icons8-high-priority-50.png',
  invoice: 'icons8-invoice-50.png',
  login: 'icons8-login-50.png',
  loginAttention: 'icons8-login-attention-50.png',
  loginRounded: 'icons8-login-rounded-50.png',
  logout: 'icons8-logout-50.png',
  notification: 'icons8-notification-50.png',
  onlinePayment: 'icons8-online-payment-50.png',
  payment: 'icons8-online-payment-50.png',
  settings: 'icons8-wrench-50.png',
  alarm: 'icons8-alarm-100.png',

  /* the control set — play, stop, restart share one visual family */
  play: 'icons8-circled-play-button-100.png',
  stop: 'icons8-stop-100.png',
  terminal: 'icons8-console-100.png',
  console: 'icons8-console-1-100.png',
  upload: 'icons8-upload-100.png',
  move: 'icons8-move-100.png',
  edit: 'icons8-edit-100.png',
  deleteArchive: 'icons8-delete-archive-100.png',

  /* archive formats, for the upload panel */
  zip: 'icons8-zip-100.png',
  rar: 'icons8-rar-100.png',
  tar: 'icons8-tar-100.png',

  dashboard: 'icons8-dashboard-64.png',
  close: 'icons8-close-100.png',

  /* billing cycles read as what they are: a month, six months, a year */
  calendar: 'icons8-calendar-31-100.png',
  calendarSix: 'icons8-calendar-6-100.png',
  year: 'icons8-year-100.png',
  yearPlus: 'icons8-plus-1-year-100.png',
  timeMachine: 'icons8-time-machine-100.png',

  /* environment + failure states */
  environment: 'icons8-environment-care-100.png',
  fail: 'icons8-fail-100.png',
  errorCircle: 'icons8-error-100.png',
  errorTriangle: 'icons8-error-2-100.png',
  ban: 'icons8-ban-100.png',
  chatMessage: 'icons8-chat-message-100.png',
  checkmark: 'icons8-checkmark-100.png',
  eye: 'icons8-eye-100.png',
  file: 'icons8-file-100.png',
  infoSquared: 'icons8-info-squared-100.png',
  logistics: 'icons8-logistics-100.png',
  maintenance: 'icons8-maintenance-100.png',
  noChat: 'icons8-no-chat-100.png',
  password: 'icons8-password-100.png',
  receipt: 'icons8-receipt-dollar-100.png',
  repository: 'icons8-repository-100.png',
  requestService: 'icons8-request-service-100.png',
  restart: 'icons8-restart-100.png',
  rocket: 'icons8-rocket-100.png',
  smartphoneRam: 'icons8-smartphone-ram-100.png',
  sparkle: 'icons8-sparkling-100.png',
  speed: 'icons8-speed-100.png',
  timer: 'icons8-timer-100.png',
  trash: 'icons8-trash-100.png',
  unavailable: 'icons8-unavailable-100.png',
};


const P = {
  /* ── brand & product ─────────────────────────────────────────────── */
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  server: '<rect width="20" height="8" x="2" y="2" rx="2"/><rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6 6h.01"/><path d="M6 18h.01"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
  memory: '<path d="M6 19v-3"/><path d="M10 19v-3"/><path d="M14 19v-3"/><path d="M18 19v-3"/><path d="M8 11V9"/><path d="M16 11V9"/><path d="M12 11V9"/><path d="M2 15h20"/><path d="M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1.1a2 2 0 0 0 0 3.837V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.1a2 2 0 0 0 0-3.837Z"/>',
  drive: '<path d="M22 12H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><path d="M6 16h.01"/><path d="M10 16h.01"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12.18a1 1 0 0 0 .6.9l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 .6-.91"/><path d="M2 17.18a1 1 0 0 0 .6.9l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 .6-.91"/>',

  /* ── actions ─────────────────────────────────────────────────────── */
  play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  stop: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
  restart: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  deploy: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  upload: '<path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  filter: '<path d="M3 6h18"/><path d="M7 12h10"/><path d="M10 18h4"/>',
  eraser: '<path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21"/><path d="m5.082 11.09 8.828 8.828"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',

  /* ── navigation ──────────────────────────────────────────────────── */
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  crown: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  menu: '<path d="M4 12h16"/><path d="M4 6h16"/><path d="M4 18h16"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  user: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="10" r="3"/><path d="M7 20.662V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.662"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',

  /* ── files & code ────────────────────────────────────────────────── */
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  git: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  branch: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M3 12h6"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',

  /* ── security ────────────────────────────────────────────────────── */
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  shieldCheck: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',

  /* ── status & feedback ───────────────────────────────────────────── */
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sparkle: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91 0z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  trending: '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  scroll: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',

  /* ── platforms & channels ────────────────────────────────────────── */
  gamepad: '<path d="M6 11h4"/><path d="M8 9v4"/><path d="M15 12h.01"/><path d="M18 10h.01"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.544-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="m16 3-2 18"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  headset: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
};

/** Brand marks keep their own colours; the rest of the PNG set is inverted. */
const BRAND_ICONS = new Set(['discord', 'gmail', 'gmailLogo', 'telegram', 'whatsapp']);

const SIZE_DEFAULT = 18;

function imageAssetHref(name) {
  const file = IMAGE_ICONS[name];
  if (!file) return null;
  return `/assets/img/${file}`;
}

/** @returns {SVGElement|HTMLImageElement} */
export function icon(name, { size = SIZE_DEFAULT, stroke = 2, className = '' } = {}) {
  const imageHref = imageAssetHref(name);
  if (imageHref) {
    const img = document.createElement('img');
    img.src = imageHref;
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.setAttribute('width', String(size));
    img.setAttribute('height', String(size));
    img.setAttribute('class', `ico ico-img ${BRAND_ICONS.has(name) ? 'ico-brand ' : ''}${className}`.trim());
    img.style.width = `${size}px`;
    img.style.height = `${size}px`;
    return img;
  }

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', stroke);
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ico ${className}`.trim());
  svg.innerHTML = P[name] || P.info;
  return svg;
}

export const iconHTML = (name, { size = SIZE_DEFAULT, stroke = 2, className = '' } = {}) => {
  const imageHref = imageAssetHref(name);
  if (imageHref) {
    const classes = `ico ico-img ${BRAND_ICONS.has(name) ? 'ico-brand ' : ''}${className}`.trim();
    return `<img src="${imageHref}" width="${size}" height="${size}" alt="" aria-hidden="true" class="${classes}" style="width:${size}px;height:${size}px;">`;
  }
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${`ico ${className}`.trim()}">${P[name] || P.info}</svg>`;
};

export const hasIcon = (name) => Object.hasOwn(P, name) || Boolean(imageAssetHref(name));

/** Swap `<span data-icon="rocket" data-size="20">` placeholders in static HTML. */
export function hydrateIcons(root = document) {
  for (const node of root.querySelectorAll('[data-icon]')) {
    const name = node.dataset.icon;
    if (!hasIcon(name)) continue;
    node.replaceChildren(icon(name, {
      size: Number(node.dataset.size) || SIZE_DEFAULT,
      stroke: Number(node.dataset.stroke) || 2,
    }));
    node.classList.add('ico-slot');
  }
}

/* ── the TimTech mark ──────────────────────────────────────────────── */

/**
 * The TimTech "T": a split monogram — two mirrored halves separated by a
 * hairline channel, with swept bar ends and an angled foot. Drawn as plain
 * paths on a 136×100 grid so it inherits `currentColor`, stays crisp at
 * favicon size, and works on black or on white without a second asset.
 */
export const LOGO_PATHS = [
  // left half: crown bar, shoulder bar, stem
  'M0 0h67v15H16C7.5 15 1.5 8.7 0 1.6Z',
  'M14 19h53v13H31c-9 0-15.4-6.1-17-13Z',
  'M52 0h15v100h-9.6L52 88.6Z',
  // right half (mirrored)
  'M69 0h67v1.6c-1.5 7.1-7.5 13.4-16 13.4H69Z',
  'M69 19h53c-1.6 6.9-8 13-17 13H69Z',
  'M69 0h15v88.6L78.6 100H69Z',
];

export const LOGO_SVG = `<svg viewBox="0 0 136 100" fill="currentColor" aria-hidden="true" class="logo-mark">${
  LOGO_PATHS.map((d) => `<path d="${d}"/>`).join('')
}</svg>`;

export function logo({ size = 26, className = '' } = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 136 100');
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `logo-mark ${className}`.trim());
  svg.innerHTML = LOGO_PATHS.map((d) => `<path d="${d}"/>`).join('');
  return svg;
}

/** Injects the mark into every `[data-logo]` slot in static HTML. */
export function hydrateLogos(root = document) {
  for (const node of root.querySelectorAll('[data-logo]')) {
    node.replaceChildren(logo({ size: Number(node.dataset.logo) || 26 }));
  }
}

export default icon;
