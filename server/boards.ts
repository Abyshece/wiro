import { BOARDS, type BoardInfo } from '../shared/boards.ts'
import { asMe, createBoard, createHub, plain, popularity } from './board.ts'
import type { Db, User } from './db.ts'
import { HttpError } from './errors.ts'

/** Words to leave out of a search, so "itinerary for Barcelona" finds "Barcelona itinerary". */
const SMALL = new Set(['a', 'an', 'and', 'are', 'for', 'how', 'in', 'is', 'my', 'of', 'on', 'the', 'to', 'with'])
const RESULTS = 40

/** All the boards, and what goes on across them. */
export type Boards = ReturnType<typeof createBoards>
export function createBoards(db: Db, now: () => number = Date.now) {
  const hub = createHub(db)
  const boards = new Map(BOARDS.map(({ id }) => [id, createBoard(id, db, hub, now)]))
  const all = [...boards.values()]
  function get(id: unknown) {
    const board = boards.get(String(id))
    if (!board) throw new HttpError(404, 'There’s no such board.')
    return board
  }

  return {
    get,
    list(user: User | undefined) {
      const members = db.memberCounts()
      const seen = user ? db.boardsOf(user.id) : new Map<string, number>()
      const list = [...boards].map(([id, board]): BoardInfo => {
        const since = seen.get(id)
        return { id, members: members.get(id) ?? 0, joined: since !== undefined, ...board.activity(since, user?.id) }
      })
      return { me: asMe(user), boards: list }
    },
    join: (user: User, id: unknown, on: boolean) => db.setMember(get(id).id, user.id, on, now()),
    search(query: unknown) {
      const typed = plain(String(query ?? '')).slice(0, 80).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
      const words = typed.some((w) => !SMALL.has(w)) ? typed.filter((w) => !SMALL.has(w)) : typed
      if (words.join('').length < 2) return []
      // Corners first, then what people liked and answered most.
      return all
        .flatMap((b) => b.search(words))
        .sort((a, b) => Number(b.kind === 'corner') - Number(a.kind === 'corner') || popularity(b) - popularity(a) || b.at - a.at)
        .slice(0, RESULTS)
    },
    reports: () => all.flatMap((b) => b.reports()),
    /** Bans the user, removes everything they made and disconnects them. */
    ban(userId: number) {
      if (!db.ban(userId)) return false
      const touched = [...db.likedBy(userId), ...db.votedBy(userId).map(([id]) => id)]
      for (const b of all) b.removePerson(userId)
      db.wipe(userId)
      for (const b of all) b.refresh(touched)
      return true
    },
    close: () => all.forEach((b) => b.close()),
  }
}
