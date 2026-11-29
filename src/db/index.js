import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import config from '../config.js';
import { migrate } from './migrate.js';

fs.mkdirSync(path.dirname(config.db.file), { recursive: true });

export const db = new Database(config.db.file);

// WAL keeps reads fast while the supervisor writes logs and metrics.
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

migrate(db);

/** Small helpers so routes read like sentences. */
export const one = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);
export const tx = (fn) => db.transaction(fn);

export default db;
