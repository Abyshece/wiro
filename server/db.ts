import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Box, Day, Draft, Item, News, Reply } from '../shared/protocol.ts'
import type { StoredCorner } from './corners.ts'

export type User = { id: number; name: string; admin: number; banned: number; pass: string; created: number; recovery: string | null }

const ITEM = `SELECT i.id, i.owner, i.data, i.created AS at, u.name AS by,
  (SELECT COUNT(*) FROM likes WHERE item_id = i.id) AS likes, (SELECT COUNT(*) FROM replies WHERE item_id = i.id) AS replies
  FROM items i JOIN users u ON u.id = i.owner`
const REPLY = 'SELECT r.id, r.item_id AS item, r.user_id AS user, u.name AS by, r.text, r.at, (SELECT COUNT(*) FROM reply_likes WHERE reply_id = r.id) AS likes FROM replies r JOIN users u ON u.id = r.user_id'
type ItemRow = Omit<Item, keyof Draft> & { data: string }
type StoredReply = Omit<Reply, 'canDelete' | 'liked'>
const split = (reasons: string | null) => reasons?.split(',') ?? []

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
  if (version < 2)
    // Replacing the corners table would otherwise take the lists of invited people with it.
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      ALTER TABLE items ADD COLUMN board TEXT NOT NULL DEFAULT 'world';
      CREATE TABLE new_corners (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        board TEXT NOT NULL,
        owner INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        open INTEGER NOT NULL,
        x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
        key TEXT NOT NULL,
        UNIQUE (board, owner)
      );
      INSERT INTO new_corners SELECT id, 'world', owner, name, open, x, y, w, h, key FROM corners;
      DROP TABLE corners;
      ALTER TABLE new_corners RENAME TO corners;
      ALTER TABLE users ADD COLUMN read_at INTEGER NOT NULL DEFAULT 0;
      -- The day whose prompt this was drawn for, once that day is over.
      ALTER TABLE items ADD COLUMN archived TEXT;
      CREATE INDEX items_owner ON items (owner);
      CREATE INDEX items_archived ON items (board, archived) WHERE archived IS NOT NULL;
      CREATE TABLE days (board TEXT NOT NULL, day TEXT NOT NULL, prompt TEXT NOT NULL, PRIMARY KEY (board, day));
      CREATE TABLE likes (
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        at INTEGER NOT NULL,
        PRIMARY KEY (item_id, user_id)
      );
      CREATE INDEX likes_user ON likes (user_id);
      CREATE TABLE votes (
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        option INTEGER NOT NULL,
        PRIMARY KEY (item_id, user_id)
      );
      CREATE INDEX votes_user ON votes (user_id);
      CREATE TABLE members (
        board TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        seen_at INTEGER NOT NULL,
        PRIMARY KEY (board, user_id)
      );
      CREATE INDEX members_user ON members (user_id);
      CREATE TABLE replies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        text TEXT NOT NULL,
        at INTEGER NOT NULL,
        -- 1 when reported, -1 once a moderator has said it can stay.
        reported INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX replies_item ON replies (item_id);
      CREATE INDEX replies_user ON replies (user_id);
      PRAGMA user_version = 2;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `)
  if (version < 3)
    db.exec(`
      BEGIN;
      -- A hash of the code that sets a new password. Accounts from before this can ask for one.
      ALTER TABLE users ADD COLUMN recovery TEXT;
      PRAGMA user_version = 3;
      COMMIT;
    `)
  if (version < 4)
    db.exec(`
      BEGIN;
      ALTER TABLE reports ADD COLUMN reason TEXT;
      ALTER TABLE corner_reports ADD COLUMN reason TEXT;
      ALTER TABLE replies ADD COLUMN reason TEXT;
      CREATE TABLE reply_likes (
        reply_id INTEGER NOT NULL REFERENCES replies(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        PRIMARY KEY (reply_id, user_id)
      );
      CREATE INDEX reply_likes_user ON reply_likes (user_id);
      PRAGMA user_version = 4;
      COMMIT;
    `)

  const nameKey = (name: string) => name.normalize('NFKC').toLowerCase()
  const q = {
    addUser: db.prepare('INSERT INTO users (name, name_key, pass, created, recovery) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING *'),
    setRecovery: db.prepare('UPDATE users SET recovery = ? WHERE id = ?'),
    setPassword: db.prepare('UPDATE users SET pass = ?, recovery = ? WHERE id = ?'),
    dropUser: db.prepare('DELETE FROM users WHERE id = ?'),
    dropPlaces: ['reports WHERE reporter', 'corner_reports WHERE reporter', 'corner_people WHERE user_id', 'corners WHERE owner'].map((from) => db.prepare(`DELETE FROM ${from} = ?`)),
    byName: db.prepare('SELECT * FROM users WHERE name_key = ?'),
    addSession: db.prepare('INSERT INTO sessions VALUES (?, ?, ?)'),
    session: db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ? AND u.banned = 0'),
    dropSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    dropExpired: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
    dropSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    ban: db.prepare('UPDATE users SET banned = 1 WHERE id = ? AND admin = 0'),
    noAdmins: db.prepare('UPDATE users SET admin = 0'),
    makeAdmin: db.prepare('UPDATE users SET admin = 1 WHERE name_key = ?'),
    items: db.prepare(`${ITEM} WHERE i.board = ? AND i.archived IS NULL ORDER BY i.id`),
    archived: db.prepare(`${ITEM} WHERE i.board = ? AND i.archived = ? ORDER BY i.id`),
    archivedItem: db.prepare(`${ITEM.replace('SELECT', 'SELECT i.archived AS day,')} WHERE i.id = ? AND i.board = ? AND i.archived IS NOT NULL`),
    lastItem: db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM items'),
    archive: db.prepare('UPDATE items SET archived = ? WHERE id = ?'),
    dropOwned: db.prepare('DELETE FROM items WHERE owner = ?'),
    dropLikes: db.prepare('DELETE FROM likes WHERE user_id = ?'),
    dropReplyLikes: db.prepare('DELETE FROM reply_likes WHERE user_id = ?'),
    likeReply: db.prepare('INSERT INTO reply_likes VALUES (?, ?) ON CONFLICT DO NOTHING'),
    unlikeReply: db.prepare('DELETE FROM reply_likes WHERE reply_id = ? AND user_id = ?'),
    likedReplies: db.prepare('SELECT l.reply_id AS id FROM reply_likes l JOIN replies r ON r.id = l.reply_id WHERE l.user_id = ? AND r.item_id = ?'),
    dropReplies: db.prepare('DELETE FROM replies WHERE user_id = ?'),
    startDay: db.prepare('INSERT INTO days VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    days: db.prepare('SELECT d.day, d.prompt, (SELECT COUNT(*) FROM items i WHERE i.board = d.board AND i.archived = d.day) AS count FROM days d WHERE d.board = ? ORDER BY d.day DESC LIMIT 60'),
    day: db.prepare('SELECT day, prompt FROM days WHERE board = ? AND day = ?'),
    dropVotes: db.prepare('DELETE FROM votes WHERE user_id = ?'),
    dropMember: db.prepare('DELETE FROM members WHERE user_id = ?'),
    vote: db.prepare('INSERT INTO votes VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET option = excluded.option'),
    unvote: db.prepare('DELETE FROM votes WHERE item_id = ? AND user_id = ? AND option = ?'),
    votes: db.prepare('SELECT option, COUNT(*) AS n FROM votes WHERE item_id = ? GROUP BY option'),
    voted: db.prepare('SELECT item_id AS id, option FROM votes WHERE user_id = ?'),
    boardIds: db.prepare('SELECT board FROM items UNION SELECT board FROM corners'),
    memberCounts: db.prepare('SELECT board, COUNT(*) AS n FROM members GROUP BY board'),
    boardsOf: db.prepare('SELECT board, seen_at AS seen FROM members WHERE user_id = ?'),
    join: db.prepare('INSERT INTO members VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    leave: db.prepare('DELETE FROM members WHERE board = ? AND user_id = ?'),
    seeBoard: db.prepare('UPDATE members SET seen_at = ? WHERE board = ? AND user_id = ?'),
    like: db.prepare('INSERT INTO likes VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    unlike: db.prepare('DELETE FROM likes WHERE item_id = ? AND user_id = ?'),
    replied: db.prepare('SELECT DISTINCT item_id AS id FROM replies WHERE user_id = ?'),
    liked: db.prepare('SELECT item_id AS id FROM likes WHERE user_id = ?'),
    counts: db.prepare('SELECT (SELECT COUNT(*) FROM likes WHERE item_id = ?1) AS likes, (SELECT COUNT(*) FROM replies WHERE item_id = ?1) AS replies'),
    latestReplies: db.prepare(`${REPLY} WHERE r.item_id = ? ORDER BY r.id DESC LIMIT 2`),
    replies: db.prepare(`${REPLY} WHERE r.item_id = ? ORDER BY r.id LIMIT 200`),
    reply: db.prepare(`${REPLY} WHERE r.id = ?`),
    reportedReplies: db.prepare(`${REPLY.replace('SELECT', 'SELECT r.reason,')} WHERE r.reported = 1 ORDER BY r.id LIMIT 100`),
    repliesBy: db.prepare('SELECT COUNT(*) AS total, SUM(text = ? COLLATE NOCASE) AS same FROM replies WHERE user_id = ?'),
    addReply: db.prepare('INSERT INTO replies (item_id, user_id, text, at) VALUES (?, ?, ?, ?)'),
    dropReply: db.prepare('DELETE FROM replies WHERE id = ?'),
    reportReply: db.prepare('UPDATE replies SET reported = 1, reason = ? WHERE id = ? AND reported = 0'),
    keepReply: db.prepare('UPDATE replies SET reported = -1 WHERE id = ?'),
    likeNews: db.prepare(`SELECT i.board, i.id, i.data, i.archived, MAX(l.at) AS at, COUNT(*) - 1 AS others, u.name AS who, NULL AS reply
      FROM likes l JOIN items i ON i.id = l.item_id JOIN users u ON u.id = l.user_id
      WHERE i.owner = ? GROUP BY i.id ORDER BY at DESC LIMIT 30`),
    replyNews: db.prepare(`SELECT i.board, i.id, i.data, i.archived, r.at, 0 AS others, u.name AS who, r.text AS reply
      FROM replies r JOIN items i ON i.id = r.item_id JOIN users u ON u.id = r.user_id
      WHERE i.owner = ?1 AND r.user_id != ?1 ORDER BY r.at DESC LIMIT 30`),
    unread: db.prepare(`SELECT
      (SELECT COUNT(DISTINCT l.item_id) FROM likes l JOIN items i ON i.id = l.item_id WHERE i.owner = ?1 AND l.at > u.read_at) +
      (SELECT COUNT(*) FROM replies r JOIN items i ON i.id = r.item_id WHERE i.owner = ?1 AND r.user_id != ?1 AND r.at > u.read_at) AS n
      FROM users u WHERE u.id = ?1`),
    markRead: db.prepare('UPDATE users SET read_at = ? WHERE id = ?'),
    readAt: db.prepare('SELECT read_at FROM users WHERE id = ?'),
    putItem: db.prepare('INSERT INTO items (id, owner, created, data, board) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data'),
    dropItem: db.prepare('DELETE FROM items WHERE id = ?'),
    report: db.prepare('INSERT INTO reports (item_id, reporter, trusted, reason) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING'),
    reports: db.prepare('SELECT item_id AS id, COUNT(*) AS count, SUM(trusted) AS trusted, GROUP_CONCAT(DISTINCT reason) AS reasons FROM reports WHERE dismissed = 0 GROUP BY item_id ORDER BY count DESC'),
    trusted: db.prepare('SELECT COUNT(*) AS n FROM reports WHERE item_id = ? AND trusted = 1 AND dismissed = 0'),
    dismiss: db.prepare('UPDATE reports SET dismissed = 1 WHERE item_id = ?'),
    byId: db.prepare('SELECT * FROM users WHERE id = ?'),
    corners: db.prepare('SELECT c.id, c.owner, c.name, c.open, c.x, c.y, c.w, c.h, c.key, u.name AS by FROM corners c JOIN users u ON u.id = c.owner WHERE c.board = ? ORDER BY c.id'),
    cornerPeople: db.prepare('SELECT p.corner_id, p.blocked, u.id, u.name FROM corner_people p JOIN users u ON u.id = p.user_id'),
    addCorner: db.prepare('INSERT INTO corners (owner, name, open, x, y, w, h, key, board) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    updateCorner: db.prepare('UPDATE corners SET name = ?, open = ?, key = ? WHERE id = ?'),
    dropCorner: db.prepare('DELETE FROM corners WHERE id = ?'),
    setPerson: db.prepare('INSERT INTO corner_people VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET blocked = excluded.blocked'),
    dropPerson: db.prepare('DELETE FROM corner_people WHERE corner_id = ? AND user_id = ?'),
    reportCorner: db.prepare('INSERT INTO corner_reports (corner_id, reporter, reason) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    cornerReports: db.prepare('SELECT corner_id AS id, COUNT(*) AS count, GROUP_CONCAT(DISTINCT reason) AS reasons FROM corner_reports WHERE dismissed = 0 GROUP BY corner_id ORDER BY count DESC'),
    dismissCorner: db.prepare('UPDATE corner_reports SET dismissed = 1 WHERE corner_id = ?'),
  }
  q.dropExpired.run(Date.now())

  function votes(item: { id: number; options?: string[] }) {
    if (!item.options) return
    const counts = Array<number>(item.options.length).fill(0)
    for (const { option, n } of q.votes.all(item.id) as { option: number; n: number }[]) counts[option] = n
    return counts
  }
  function toItem({ data, ...row }: ItemRow): Item {
    const item: Item = { ...(JSON.parse(data) as Draft), ...row }
    return item.options ? { ...item, votes: votes(item) } : item
  }

  return {
    addUser: (name: string, pass: string, recovery: string | null = null) => q.addUser.get(name, nameKey(name), pass, Date.now(), recovery) as User | undefined,
    userByName: (name: string) => q.byName.get(nameKey(name)) as User | undefined,
    addSession: (hash: string, user: number, expires: number) => void q.addSession.run(hash, user, expires),
    sessionUser: (hash: string) => q.session.get(hash, Date.now()) as User | undefined,
    dropSession: (hash: string) => void q.dropSession.run(hash),
    /** Makes these accounts the only moderators. Returns the names that don't exist. */
    setAdmins(names: string[]) {
      q.noAdmins.run()
      return names.filter((name) => q.makeAdmin.run(nameKey(name)).changes !== 1)
    },
    setRecovery: (user: number, recovery: string) => void q.setRecovery.run(recovery, user),
    /** Also logs the account out everywhere, in case someone else had got in. */
    setPassword(user: number, pass: string, recovery: string) {
      q.setPassword.run(pass, recovery, user)
      q.dropSessions.run(user)
    },
    /** Forgets an account whose things have been wiped. */
    dropUser(user: number) {
      db.exec('BEGIN')
      for (const drop of [q.dropSessions, ...q.dropPlaces, q.dropUser]) drop.run(user)
      db.exec('COMMIT')
    },
    /** Returns false for admins and unknown users. */
    ban(user: number) {
      if (q.ban.run(user).changes !== 1) return false
      q.dropSessions.run(user)
      return true
    },
    /** Votes for each option of a poll, or nothing for anything else. */
    votes,
    /** Voting for the same option again takes the vote back. */
    vote(item: number, user: number, option: number) {
      if (!q.unvote.run(item, user, option).changes) q.vote.run(item, user, option)
    },
    votedBy: (user: number) => (q.voted.all(user) as { id: number; option: number }[]).map((r): [number, number] => [r.id, r.option]),
    /** The boards that have anything on them, or had. */
    boardIds: () => (q.boardIds.all() as { board: string }[]).map((r) => r.board),
    memberCounts: () => new Map((q.memberCounts.all() as { board: string; n: number }[]).map((r) => [r.board, r.n])),
    /** The boards someone has joined, with when they last looked. */
    boardsOf: (user: number) => new Map((q.boardsOf.all(user) as { board: string; seen: number }[]).map((r) => [r.board, r.seen])),
    setMember: (board: string, user: number, on: boolean, at: number) => void (on ? q.join.run(board, user, at) : q.leave.run(board, user)),
    seeBoard: (board: string, user: number, at: number) => void q.seeBoard.run(at, board, user),

    loadItems: (board: string) => (q.items.all(board) as unknown as ItemRow[]).map(toItem),
    lastItemId: () => (q.lastItem.get() as { id: number }).id,
    save(changed: Iterable<Item>, removed: Iterable<number>, board: string) {
      db.exec('BEGIN')
      for (const { id, owner, at, by: _by, likes: _likes, replies: _replies, votes: _votes, ...draft } of changed) q.putItem.run(id, owner, at, JSON.stringify(draft), board)
      for (const id of removed) q.dropItem.run(id)
      db.exec('COMMIT')
    },
    /** Everything someone ever made or said, past days included. */
    wipe(user: number) {
      for (const drop of [q.dropLikes, q.dropReplyLikes, q.dropVotes, q.dropMember]) drop.run(user)
      q.dropReplies.run(user)
      q.dropOwned.run(user)
    },

    startDay: (board: string, day: string, prompt: string) => void q.startDay.run(board, day, prompt),
    day: (board: string, day: string) => q.day.get(board, day) as Day | undefined,
    days: (board: string) => q.days.all(board) as (Day & { count: number })[],
    archive(items: Item[], day: string) {
      db.exec('BEGIN')
      for (const i of items) q.archive.run(day, i.id)
      db.exec('COMMIT')
    },
    archivedItem(id: number, board: string) {
      const row = q.archivedItem.get(id, board) as (ItemRow & { day: string }) | undefined
      if (!row) return
      const { day, ...item } = row
      return { day, item: toItem(item) }
    },
    archivedItems: (board: string, day: string) => (q.archived.all(board, day) as unknown as ItemRow[]).map(toItem),

    /** Returns false if nothing changed. */
    setLike: (item: number, user: number, on: boolean, at: number) => (on ? q.like.run(item, user, at) : q.unlike.run(item, user)).changes === 1,
    likedBy: (user: number) => (q.liked.all(user) as { id: number }[]).map((r) => r.id),
    repliedBy: (user: number) => (q.replied.all(user) as { id: number }[]).map((r) => r.id),
    counts: (item: number) => ({ ...(q.counts.get(item) as { likes: number; replies: number }) }),
    replies: (item: number) => q.replies.all(item) as StoredReply[],
    reply: (id: number) => q.reply.get(id) as StoredReply | undefined,
    repliesBy: (user: number, text: string) => q.repliesBy.get(text, user) as { total: number; same: number | null },
    addReply: (item: number, user: number, text: string, at: number) => void q.addReply.run(item, user, text, at),
    dropReply: (id: number) => void q.dropReply.run(id),
    latestReplies: (item: number) => (q.latestReplies.all(item) as StoredReply[]).reverse(),
    setReplyLike: (id: number, user: number, on: boolean) => void (on ? q.likeReply : q.unlikeReply).run(id, user),
    likedReplies: (user: number, item: number) => new Set((q.likedReplies.all(user, item) as { id: number }[]).map((r) => r.id)),
    reportReply: (id: number, reason: string) => void q.reportReply.run(reason, id),
    keepReply: (id: number) => void q.keepReply.run(id),
    reportedReplies: () => (q.reportedReplies.all() as (StoredReply & { reason: string | null })[]).map(({ reason, ...reply }) => ({ reply, reasons: split(reason) })),
    unread: (user: number) => (q.unread.get(user) as { n: number }).n,
    markRead: (user: number, at: number) => void q.markRead.run(at, user),
    news(user: number): News[] {
      const { read_at } = q.readAt.get(user) as { read_at: number }
      type Row = { board: string; id: number; data: string; archived: string | null; at: number; others: number; who: string; reply: string | null }
      return ([...q.likeNews.all(user), ...q.replyNews.all(user)] as Row[])
        .sort((a, b) => b.at - a.at)
        .slice(0, 30)
        .map(({ id, data, archived, ...r }) => {
          const { kind, text, x, y, w, h } = JSON.parse(data) as Draft & Box
          return { ...r, item: id, kind, words: text.slice(0, 40), box: { x, y, w, h }, day: archived, fresh: r.at > read_at }
        })
    },

    userById: (id: number) => q.byId.get(id) as User | undefined,
    /** Returns how many trusted people have now reported it. */
    report(item: number, user: number, trusted: boolean, reason: string) {
      q.report.run(item, user, Number(trusted), reason)
      return (q.trusted.get(item) as { n: number }).n
    },
    reports: () => (q.reports.all() as { id: number; count: number; trusted: number; reasons: string | null }[]).map((r) => ({ ...r, reasons: split(r.reasons) })),
    /** Keeps the rows, so the same people can't report the same thing again. */
    dismissReports: (item: number) => void q.dismiss.run(item),

    loadCorners(board: string) {
      const people = q.cornerPeople.all() as { corner_id: number; blocked: number; id: number; name: string }[]
      return (q.corners.all(board) as (Omit<StoredCorner, 'open' | 'people'> & { open: number })[]).map((c): StoredCorner => ({
        ...c,
        open: !!c.open,
        people: new Map(people.filter((p) => p.corner_id === c.id).map((p) => [p.id, { id: p.id, name: p.name, blocked: !!p.blocked }])),
      }))
    },
    addCorner: (c: Omit<StoredCorner, 'id' | 'people'>, board: string) =>
      Number(q.addCorner.run(c.owner, c.name, Number(c.open), c.x, c.y, c.w, c.h, c.key, board).lastInsertRowid),
    updateCorner: (c: StoredCorner) => void q.updateCorner.run(c.name, Number(c.open), c.key, c.id),
    dropCorner: (id: number) => void q.dropCorner.run(id),
    setCornerPerson: (corner: number, user: number, blocked: boolean) => void q.setPerson.run(corner, user, Number(blocked)),
    dropCornerPerson: (corner: number, user: number) => void q.dropPerson.run(corner, user),
    reportCorner: (corner: number, user: number, reason: string) => void q.reportCorner.run(corner, user, reason),
    cornerReports: () => (q.cornerReports.all() as { id: number; count: number; reasons: string | null }[]).map((r) => ({ ...r, reasons: split(r.reasons) })),
    dismissCornerReports: (corner: number) => void q.dismissCorner.run(corner),
    close: () => db.close(),
  }
}
export type Db = ReturnType<typeof openDb>
