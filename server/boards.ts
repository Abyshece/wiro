import { BOARDS, boardOf, type BoardInfo } from '../shared/boards.ts'
import { plain } from '../shared/cities.ts'
import { asMe, createBoard, createHub, popularity, type Board } from './board.ts'
import type { Db, User } from './db.ts'
import { HttpError } from './errors.ts'

/** Words to leave out of a search, so "itinerary for Barcelona" finds "Barcelona itinerary". */
const SMALL = new Set(['a', 'an', 'and', 'are', 'for', 'how', 'in', 'is', 'my', 'of', 'on', 'the', 'to', 'with'])
const RESULTS = 40

/** All the boards, and what goes on across them. */
export type Boards = ReturnType<typeof createBoards>
export function createBoards(db: Db, now: () => number = Date.now) {
  const hub = createHub(db)
  const boards = new Map<string, Board>()
  /** A city's board starts to exist when someone first goes there. */
  function get(id: string) {
    let board = boards.get(id)
    if (board) return board
    if (!boardOf(id)) throw new HttpError(404, 'There’s no such board.')
    boards.set(id, (board = createBoard(id, db, hub, now)))
    return board
  }
  for (const id of [...BOARDS.map((b) => b.id), ...db.boardIds()]) if (boardOf(id)) get(id)

  /** Removes everything someone made, on every board, and disconnects them. */
  function erase(userId: number) {
    const touched = [...db.likedBy(userId), ...db.votedBy(userId).map(([id]) => id), ...db.repliedBy(userId)]
    for (const b of boards.values()) b.removePerson(userId)
    db.wipe(userId)
    for (const b of boards.values()) b.refresh(touched)
  }

  return {
    get,
    list(user: User | undefined) {
      const members = db.memberCounts()
      const seen = user ? db.boardsOf(user.id) : new Map<string, number>()
      for (const id of seen.keys()) if (boardOf(id)) get(id)
      const list = [...boards].map(([id, board]): BoardInfo => {
        const since = seen.get(id)
        return { id, members: members.get(id) ?? 0, joined: since !== undefined, ...board.activity(since, user?.id) }
      })
      return { me: asMe(user), boards: list }
    },
    join: (user: User, id: unknown, on: boolean) => db.setMember(get(String(id)).id, user.id, on, now()),
    search(query: unknown) {
      const typed = plain(String(query ?? '')).slice(0, 80).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
      const words = typed.some((w) => !SMALL.has(w)) ? typed.filter((w) => !SMALL.has(w)) : typed
      if (words.join('').length < 2) return []
      // Corners first, then what people liked and answered most.
      return [...boards.values()]
        .flatMap((b) => b.search(words))
        .sort((a, b) => Number(b.kind === 'corner') - Number(a.kind === 'corner') || popularity(b) - popularity(a) || b.at - a.at)
        .slice(0, RESULTS)
    },
    reports: () => [...boards.values()].flatMap((b) => b.reports()),
    ban(userId: number) {
      if (!db.ban(userId)) return false
      erase(userId)
      return true
    },
    /** Deletes an account and every trace of it. */
    deleteAccount(userId: number) {
      erase(userId)
      for (const b of boards.values()) b.forgetPerson(userId)
      db.dropUser(userId)
    },
    close: () => boards.forEach((b) => b.close()),
  }
}
