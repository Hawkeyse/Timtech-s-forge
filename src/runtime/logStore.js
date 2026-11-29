import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import config from '../config.js';

/**
 * Logs live in two places at once:
 *  • an in-memory ring buffer (fast replay when the console opens)
 *  • an append-only file per bot (survives restarts, rotates at 5 MB)
 * Subscribers — WebSocket clients — get lines pushed as they happen.
 */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

class LogStore extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.buffers = new Map(); // botId -> line[]
  }

  dir(botId) {
    const d = path.join(config.runtime.botDir, botId, 'logs');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  file(botId) {
    return path.join(this.dir(botId), 'output.log');
  }

  /** @param {'stdout'|'stderr'|'system'} stream */
  append(botId, stream, text) {
    const ts = Date.now();
    const lines = String(text).replace(/\r\n/g, '\n').split('\n').filter((l) => l.length);

    for (const message of lines) {
      const entry = { ts, stream, message: message.slice(0, 4000) };

      const buf = this.buffers.get(botId) || [];
      buf.push(entry);
      if (buf.length > config.runtime.logBufferLines) buf.splice(0, buf.length - config.runtime.logBufferLines);
      this.buffers.set(botId, buf);

      this.emit(`log:${botId}`, entry);
      this.emit('log', botId, entry);
    }

    if (lines.length) this.#persist(botId, lines.map((l) => `${new Date(ts).toISOString()} [${stream}] ${l}`).join('\n') + '\n');
  }

  system(botId, message) {
    this.append(botId, 'system', message);
  }

  #persist(botId, chunk) {
    try {
      const file = this.file(botId);
      const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
      if (size > MAX_FILE_BYTES) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, chunk);
    } catch {
      /* logging must never take the platform down */
    }
  }

  /** Recent lines: memory first, falling back to the file after a restart. */
  tail(botId, limit = 200) {
    const buf = this.buffers.get(botId);
    if (buf?.length) return buf.slice(-limit);

    try {
      const raw = fs.readFileSync(this.file(botId), 'utf8');
      return raw
        .split('\n')
        .filter(Boolean)
        .slice(-limit)
        .map((line) => {
          const m = line.match(/^(\S+) \[(\w+)\] ([\s\S]*)$/);
          return m
            ? { ts: Date.parse(m[1]) || Date.now(), stream: m[2], message: m[3] }
            : { ts: Date.now(), stream: 'stdout', message: line };
        });
    } catch {
      return [];
    }
  }

  clear(botId) {
    this.buffers.delete(botId);
    try { fs.rmSync(this.file(botId), { force: true }); } catch { /* ignore */ }
  }

  subscribe(botId, handler) {
    this.on(`log:${botId}`, handler);
    return () => this.off(`log:${botId}`, handler);
  }
}

export const logStore = new LogStore();
export default logStore;
