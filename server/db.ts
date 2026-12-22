import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Draft, Item } from '../shared/protocol.ts'

export type User = { id: number; name: string; admin: number; banned: number; pass: string }

export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      pass TEXT NOT NULL,
      admin INTEGER NOT NULL DEFAULT 0,
      banned INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY,
      owner INTEGER NOT NULL REFERENCES users(id),
      created INTEGER NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reports (
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      reporter INTEGER NOT NULL REFERENCES users(id),
      PRIMARY KEY (item_id, reporter)
    );
  `)

  const nameKey = (name: string) => name.normalize('NFKC').toLowerCase()
  const q = {
    addUser: db.prepare('INSERT INTO users (name, name_key, pass, created) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING *'),
    byName: db.prepare('SELECT * FROM users WHERE name_key = ?'),
    addSession: db.prepare('INSERT INTO sessions VALUES (?, ?, ?)'),
    session: db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ? AND u.banned = 0'),
    dropSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    dropExpired: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
    dropSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    ban: db.prepare('UPDATE users SET banned = 1 WHERE id = ? AND admin = 0'),
    makeAdmin: db.prepare('UPDATE users SET admin = 1 WHERE name_key = ?'),
    items: db.prepare('SELECT i.id, i.owner, i.data, u.name FROM items i JOIN users u ON u.id = i.owner ORDER BY i.id'),
    putItem: db.prepare('INSERT INTO items VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data'),
    dropItem: db.prepare('DELETE FROM items WHERE id = ?'),
    report: db.prepare('INSERT INTO reports VALUES (?, ?) ON CONFLICT DO NOTHING'),
    reports: db.prepare('SELECT item_id AS id, COUNT(*) AS count FROM reports GROUP BY item_id ORDER BY count DESC LIMIT 100'),
  }
  q.dropExpired.run(Date.now())

  return {
    addUser: (name: string, pass: string) => q.addUser.get(name, nameKey(name), pass, Date.now()) as User | undefined,
    userByName: (name: string) => q.byName.get(nameKey(name)) as User | undefined,
    addSession: (hash: string, user: number, expires: number) => void q.addSession.run(hash, user, expires),
    sessionUser: (hash: string) => q.session.get(hash, Date.now()) as User | undefined,
    dropSession: (hash: string) => void q.dropSession.run(hash),
    makeAdmin: (name: string) => q.makeAdmin.run(nameKey(name)).changes === 1,
    /** Returns false for admins and unknown users. */
    ban(user: number) {
      if (q.ban.run(user).changes !== 1) return false
      q.dropSessions.run(user)
      return true
    },
    loadItems: () =>
      (q.items.all() as { id: number; owner: number; data: string; name: string }[]).map(
        (r): Item => ({ ...(JSON.parse(r.data) as Draft), id: r.id, owner: r.owner, by: r.name }),
      ),
    save(changed: Iterable<Item>, removed: Iterable<number>) {
      db.exec('BEGIN')
      for (const { id, owner, by: _by, ...draft } of changed) q.putItem.run(id, owner, Date.now(), JSON.stringify(draft))
      for (const id of removed) q.dropItem.run(id)
      db.exec('COMMIT')
    },
    report: (item: number, user: number) => void q.report.run(item, user),
    reports: () => q.reports.all() as { id: number; count: number }[],
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof openDb>
