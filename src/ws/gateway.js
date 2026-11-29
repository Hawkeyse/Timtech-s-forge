import { WebSocketServer } from 'ws';
import { one } from '../db/index.js';
import { verifyToken } from '../lib/jwt.js';
import { createLogger } from '../lib/logger.js';
import logStore from '../runtime/logStore.js';
import supervisor from '../runtime/supervisor.js';

const log = createLogger('ws');

/**
 * One socket per dashboard tab. The client subscribes to the bots it is
 * looking at; we push log lines, status changes, lifecycle events and metric
 * samples. Ownership is checked on subscribe, so a token for account A can
 * never tail account B's console.
 */
export function attachGateway(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (socket, req) => {
    const url = new URL(req.url, 'http://localhost');
    const claims = verifyToken(url.searchParams.get('token'));
    if (!claims) return socket.close(4001, 'unauthorised');

    const user = one(`SELECT id, role, status FROM users WHERE id = ?`, claims.sub);
    if (!user || user.status === 'suspended') return socket.close(4003, 'forbidden');

    const subscriptions = new Map(); // botId -> unsubscribe()
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });

    const send = (type, payload) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type, ...payload }));
    };

    const owns = (botId) => {
      const bot = one(`SELECT user_id FROM bots WHERE id = ?`, botId);
      return bot && (bot.user_id === user.id || user.role === 'admin');
    };

    const subscribe = (botId, { replay = 200 } = {}) => {
      if (subscriptions.has(botId) || !owns(botId)) return;
      const off = logStore.subscribe(botId, (entry) => send('log', { botId, entry }));
      subscriptions.set(botId, off);
      send('log:replay', { botId, lines: logStore.tail(botId, replay) });
      // The acknowledgement has to carry a real status. Sending only
      // `info()` here left every client setting `status: undefined` the
      // moment it subscribed, which made a running bot look stopped.
      send('status', supervisor.statusPayload(botId));
    };

    const unsubscribe = (botId) => {
      subscriptions.get(botId)?.();
      subscriptions.delete(botId);
    };

    // Platform-wide events, filtered down to what this socket cares about.
    const onStatus = (payload) => subscriptions.has(payload.botId) && send('status', payload);
    const onEvent = (payload) => subscriptions.has(payload.botId) && send('event', payload);
    const onMetric = (payload) => subscriptions.has(payload.botId) && send('metric', payload);

    supervisor.on('status', onStatus);
    supervisor.on('event', onEvent);
    supervisor.on('metric', onMetric);

    socket.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      switch (msg.type) {
        case 'subscribe': return subscribe(String(msg.botId), { replay: Math.min(msg.replay || 200, 500) });
        case 'unsubscribe': return unsubscribe(String(msg.botId));
        case 'ping': return send('pong', { t: Date.now() });
      }
    });

    socket.on('close', () => {
      for (const off of subscriptions.values()) off();
      subscriptions.clear();
      supervisor.off('status', onStatus);
      supervisor.off('event', onEvent);
      supervisor.off('metric', onMetric);
    });

    send('ready', { userId: user.id, t: Date.now() });
  });

  // Drop sockets that stopped answering — laptops close lids.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) { socket.terminate(); continue; }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30_000);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));
  log.info('websocket gateway listening on /ws');
  return wss;
}
