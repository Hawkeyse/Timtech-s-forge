import { session, apiBase } from './api.js';

/**
 * One WebSocket for the whole dashboard. Views subscribe to a bot and get
 * `log`, `status`, `event` and `metric` messages; the socket reconnects on
 * its own and re-subscribes to whatever was open.
 */
class Realtime extends EventTarget {
  constructor() {
    super();
    this.socket = null;
    this.subscribed = new Set();
    this.attempt = 0;
    this.closedByUs = false;
  }

  connect() {
    if (!session.token || this.socket) return;
    this.closedByUs = false;

    // Follow whatever origin the API is on, so a split deploy (static site
    // here, platform elsewhere) still finds the socket.
    const base = apiBase().replace(/\/api$/, '');
    const origin = base.startsWith('http') ? base : location.origin;
    const url = new URL('/ws', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', session.token);

    const socket = new WebSocket(url);
    this.socket = socket;

    socket.addEventListener('open', () => {
      this.attempt = 0;
      this.emit('connection', { online: true });
      for (const botId of this.subscribed) this.send({ type: 'subscribe', botId });
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      this.emit(msg.type, msg);
    });

    socket.addEventListener('close', () => {
      this.socket = null;
      this.emit('connection', { online: false });
      if (this.closedByUs) return;
      // Back off, but never longer than 15s — people stare at this screen.
      const delay = Math.min(1000 * 2 ** this.attempt++, 15_000);
      setTimeout(() => this.connect(), delay);
    });

    socket.addEventListener('error', () => socket.close());
  }

  disconnect() {
    this.closedByUs = true;
    this.subscribed.clear();
    this.socket?.close();
    this.socket = null;
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  subscribe(botId) {
    this.subscribed.add(botId);
    this.send({ type: 'subscribe', botId });
  }

  unsubscribe(botId) {
    this.subscribed.delete(botId);
    this.send({ type: 'unsubscribe', botId });
  }

  /** `on(type, handler)` returns its own unsubscribe function. */
  on(type, handler) {
    const listener = (event) => handler(event.detail);
    this.addEventListener(type, listener);
    return () => this.removeEventListener(type, listener);
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  get online() {
    return this.socket?.readyState === WebSocket.OPEN;
  }
}

export const realtime = new Realtime();
export default realtime;
