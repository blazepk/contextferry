// The single local database. Everything contextferry remembers is in this file.
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clean } from './text.js'

export const home = () => process.env.CONTEXTFERRY_HOME || path.join(os.homedir(), '.contextferry')

export function readConfig() {
  const file = path.join(home(), 'config.json')
  const defaults = { ignoreProjects: [], ignoreTemp: true, ignoreHeadless: true, ollamaUrl: 'http://127.0.0.1:11434', embedModel: 'nomic-embed-text' }
  return fs.existsSync(file) ? { ...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8')) } : defaults
}

export function writeConfig(changes) {
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 })
  const config = { ...readConfig(), ...changes }
  fs.writeFileSync(path.join(home(), 'config.json'), JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  return config
}

const normal = p => {
  const full = path.resolve(p)
  return process.platform === 'win32' ? full.toLowerCase() : full
}
export function isInside(child, parent) {
  const c = normal(child), p = normal(parent)
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep)
}

export function isIgnored(project, config) {
  if (!project) return false
  // Scripts often run AI tools headlessly from temp folders. That is not the user talking.
  return (config.ignoreTemp && isInside(project, os.tmpdir())) || config.ignoreProjects.some(p => isInside(project, p))
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  app TEXT NOT NULL,
  session TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'note')),
  text TEXT NOT NULL,
  project TEXT NOT NULL DEFAULT '',
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_session ON messages (session, ts, id);
CREATE INDEX IF NOT EXISTS messages_ts ON messages (ts);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5 (text, content='messages', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS messages_added AFTER INSERT ON messages BEGIN
  INSERT INTO fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS messages_removed AFTER DELETE ON messages BEGIN
  INSERT INTO fts (fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TABLE IF NOT EXISTS vectors (
  message_id INTEGER PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  vec BLOB NOT NULL
);
-- What was already recalled into a session, so it is not repeated every turn.
CREATE TABLE IF NOT EXISTS served (
  session TEXT NOT NULL,
  message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  PRIMARY KEY (session, message_id)
);`

export function open() {
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path.join(home(), 'context.sqlite'))
  // busy_timeout comes first: several apps may open the file at the same moment.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON')
  if (db.prepare('PRAGMA user_version').get().user_version < 1) {
    transaction(db, () => {
      db.exec(SCHEMA)
      db.exec(`INSERT INTO fts (fts, rank) VALUES ('secure-delete', 1); PRAGMA user_version = 1`)
    })
  }
  return db
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Cleans and stores one message. Returns true when it is new. */
export function add(db, { app, session, role, text, project = '', ts = Date.now() }) {
  const stored = clean(text)
  if (!stored || !session) return false
  const key = createHash('sha256').update([app, session, role, stored].join('\0')).digest('hex')
  const result = db
    .prepare('INSERT OR IGNORE INTO messages (key, app, session, role, text, project, ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(key, app, session, role, stored, project, Number.isFinite(ts) ? Math.round(ts) : Date.now())
  return result.changes === 1
}

export const conversation = (db, session, limit = 200) =>
  db.prepare('SELECT * FROM (SELECT * FROM messages WHERE session = ? ORDER BY ts DESC, id DESC LIMIT ?) ORDER BY ts, id').all(session, limit)

export const stats = db =>
  db.prepare(`SELECT app, count(DISTINCT session) AS conversations, count(*) AS messages, max(ts) AS latest
              FROM messages GROUP BY app ORDER BY messages DESC`).all()

/** Deletes by session, by project folder, or everything. Returns the number of messages removed. */
export function forget(db, { session, project, all }) {
  let removed = 0
  transaction(db, () => {
    if (all) removed = db.prepare('DELETE FROM messages').run().changes
    else if (session) removed = db.prepare('DELETE FROM messages WHERE session = ?').run(session).changes
    else if (project) {
      const inside = db.prepare(`SELECT DISTINCT project FROM messages WHERE project <> ''`).all().filter(r => isInside(r.project, project))
      for (const r of inside) removed += db.prepare('DELETE FROM messages WHERE project = ?').run(r.project).changes
    }
  })
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  return Number(removed)
}
