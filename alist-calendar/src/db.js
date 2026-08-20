import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(path.join(dataDir, 'alist.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL UNIQUE,
    name TEXT,
    state TEXT NOT NULL DEFAULT 'awaiting_password',
    linked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    movie TEXT NOT NULL,
    showtime TEXT NOT NULL,
    showtime_iso TEXT,
    theatre TEXT,
    seat TEXT,
    dedupe_key TEXT NOT NULL UNIQUE,
    raw_text TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE INDEX IF NOT EXISTS idx_events_showtime ON events(showtime_iso);
  CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
`);

export function getUserByPhone(phone) {
  return db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
}

export function createUser(phone) {
  const result = db
    .prepare("INSERT INTO users (phone, state) VALUES (?, 'awaiting_password')")
    .run(phone);
  return getUserByPhone(phone) ?? { id: result.lastInsertRowid, phone, state: 'awaiting_password' };
}

export function updateUserState(phone, state, name = null) {
  if (name) {
    db.prepare(
      "UPDATE users SET state = ?, name = ?, linked_at = datetime('now') WHERE phone = ?"
    ).run(state, name, phone);
  } else {
    db.prepare('UPDATE users SET state = ? WHERE phone = ?').run(state, phone);
  }
  return getUserByPhone(phone);
}

export function insertEvent({ userId, movie, showtime, showtimeIso, theatre, seat, dedupeKey, rawText }) {
  try {
    const result = db
      .prepare(
        `INSERT INTO events (user_id, movie, showtime, showtime_iso, theatre, seat, dedupe_key, raw_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(userId, movie, showtime, showtimeIso ?? null, theatre ?? null, seat ?? null, dedupeKey, rawText ?? null);
    return { id: result.lastInsertRowid, duplicate: false };
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return { duplicate: true };
    }
    throw err;
  }
}

export function listEvents() {
  return db
    .prepare(
      `SELECT e.*, u.name AS user_name
       FROM events e
       JOIN users u ON u.id = e.user_id
       ORDER BY COALESCE(e.showtime_iso, e.showtime) ASC, e.created_at ASC`
    )
    .all();
}

export function deleteEvent(id) {
  return db.prepare('DELETE FROM events WHERE id = ?').run(id);
}

export default db;
