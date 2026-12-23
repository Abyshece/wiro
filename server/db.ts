import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Draft, Item } from '../shared/protocol.ts'
import type { StoredCorner } from './corners.ts'

export type User = { id: number; name: string; admin: number; banned: number; pass: string; created: number }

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
    CREATE TABLE IF NOT EXISTS corners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner INTEGER NOT NULL UNIQUE REFERENCES users(id),
      name TEXT NOT NULL,
      open INTEGER NOT NULL,
      x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
      key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS corner_people (
      corner_id INTEGER NOT NULL REFERENCES corners(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      blocked INTEGER NOT NULL,
      PRIMARY KEY (corner_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS corner_reports (
      corner_id INTEGER NOT NULL REFERENCES corners(id) ON DELETE CASCADE,
      reporter INTEGER NOT NULL REFERENCES users(id),
      dismissed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (corner_id, reporter)
    );
  `)
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version < 1)
    db.exec(`
      BEGIN;
      ALTER TABLE reports ADD COLUMN trusted INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reports ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 1;
      COMMIT;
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
    report: db.prepare('INSERT INTO reports (item_id, reporter, trusted) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    reports: db.prepare('SELECT item_id AS id, COUNT(*) AS count, SUM(trusted) AS trusted FROM reports WHERE dismissed = 0 GROUP BY item_id ORDER BY count DESC'),
    trusted: db.prepare('SELECT COUNT(*) AS n FROM reports WHERE item_id = ? AND trusted = 1 AND dismissed = 0'),
    dismiss: db.prepare('UPDATE reports SET dismissed = 1 WHERE item_id = ?'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    corners: db.prepare('SELECT c.*, u.name AS by FROM corners c JOIN users u ON u.id = c.owner ORDER BY c.id'),
    cornerPeople: db.prepare('SELECT p.corner_id, p.blocked, u.id, u.name FROM corner_people p JOIN users u ON u.id = p.user_id'),
    addCorner: db.prepare('INSERT INTO corners (owner, name, open, x, y, w, h, key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    updateCorner: db.prepare('UPDATE corners SET name = ?, open = ?, key = ? WHERE id = ?'),
    dropCorner: db.prepare('DELETE FROM corners WHERE id = ?'),
    setPerson: db.prepare('INSERT INTO corner_people VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET blocked = excluded.blocked'),
    dropPerson: db.prepare('DELETE FROM corner_people WHERE corner_id = ? AND user_id = ?'),
    reportCorner: db.prepare('INSERT INTO corner_reports (corner_id, reporter) VALUES (?, ?) ON CONFLICT DO NOTHING'),
    cornerReports: db.prepare('SELECT corner_id AS id, COUNT(*) AS count FROM corner_reports WHERE dismissed = 0 GROUP BY corner_id ORDER BY count DESC'),
    dismissCorner: db.prepare('UPDATE corner_reports SET dismissed = 1 WHERE corner_id = ?'),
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
    userById: (id: number) => q.byId.get(id) as User | undefined,
    /** Returns how many trusted people have now reported it. */
    report(item: number, user: number, trusted: boolean) {
      q.report.run(item, user, Number(trusted))
      return (q.trusted.get(item) as { n: number }).n
    },
    reports: () => q.reports.all() as { id: number; count: number; trusted: number }[],
    /** Keeps the rows, so the same people can't report the same thing again. */
    dismissReports: (item: number) => void q.dismiss.run(item),

    loadCorners() {
      const people = q.cornerPeople.all() as { corner_id: number; blocked: number; id: number; name: string }[]
      return (q.corners.all() as (Omit<StoredCorner, 'open' | 'people'> & { open: number })[]).map((c): StoredCorner => ({
        ...c,
        open: !!c.open,
        people: new Map(people.filter((p) => p.corner_id === c.id).map((p) => [p.id, { id: p.id, name: p.name, blocked: !!p.blocked }])),
      }))
    },
    addCorner: (c: Omit<StoredCorner, 'id' | 'people'>) =>
      Number(q.addCorner.run(c.owner, c.name, Number(c.open), c.x, c.y, c.w, c.h, c.key).lastInsertRowid),
    updateCorner: (c: StoredCorner) => void q.updateCorner.run(c.name, Number(c.open), c.key, c.id),
    dropCorner: (id: number) => void q.dropCorner.run(id),
    setCornerPerson: (corner: number, user: number, blocked: boolean) => void q.setPerson.run(corner, user, Number(blocked)),
    dropCornerPerson: (corner: number, user: number) => void q.dropPerson.run(corner, user),
    reportCorner: (corner: number, user: number) => void q.reportCorner.run(corner, user),
    cornerReports: () => q.cornerReports.all() as { id: number; count: number }[],
    dismissCornerReports: (corner: number) => void q.dismissCorner.run(corner),
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof openDb>
