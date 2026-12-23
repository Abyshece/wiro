import { BOARD, type Box } from '../shared/protocol.ts'

// How much of a board's open space each person has covered, so nobody can fill it for everyone else.

const CELL = 40
const COLS = Math.ceil(BOARD.w / CELL)
/** The most squares one person can cover: about 40 notes of the usual size. What's in a corner is not counted. */
const SHARE = 1250

function cellsOf(b: Box) {
  const last = (from: number, size: number) => Math.max(Math.floor(from / CELL), Math.ceil((from + size) / CELL) - 1)
  const cells: number[] = []
  for (let y = Math.floor(b.y / CELL); y <= last(b.y, b.h); y++)
    for (let x = Math.floor(b.x / CELL); x <= last(b.x, b.w); x++) cells.push(y * COLS + x)
  return cells
}

/** `apart` says whether a box lies inside a corner. Things on top of each other only count once. */
export function createSpace(apart: (box: Box) => boolean) {
  const people = new Map<number, Map<number, number>>()
  const everyone = new Map<number, number>()
  const held = new Map<number, { owner: number; cells: number[] }>()

  function add(counts: Map<number, number>, cells: number[], by: 1 | -1) {
    for (const c of cells) {
      const n = (counts.get(c) ?? 0) + by
      if (n) counts.set(c, n)
      else counts.delete(c)
    }
  }
  function free(id: number) {
    const was = held.get(id)
    if (!was) return
    held.delete(id)
    add(everyone, was.cells, -1)
    const mine = people.get(was.owner)!
    add(mine, was.cells, -1)
    if (!mine.size) people.delete(was.owner)
  }

  return {
    free,
    /** Counts a thing where it is now. */
    take(item: Box & { id: number; owner: number }) {
      free(item.id)
      if (apart(item)) return
      const cells = cellsOf(item)
      held.set(item.id, { owner: item.owner, cells })
      add(everyone, cells, 1)
      const mine = people.get(item.owner) ?? new Map<number, number>()
      people.set(item.owner, mine)
      add(mine, cells, 1)
    },
    /** Whether someone may cover this too. `moving` is the thing that would go there, if it's on the board already. */
    fits(owner: number, box: Box, moving = 0) {
      if (apart(box)) return true
      const mine = people.get(owner) ?? new Map<number, number>()
      const left = new Set(held.get(moving)?.cells.filter((c) => mine.get(c) === 1))
      const after = mine.size - left.size + cellsOf(box).filter((c) => !mine.has(c) || left.has(c)).length
      return after <= SHARE || after <= mine.size
    },
    /** The area covered by anyone. */
    used: () => everyone.size * CELL * CELL,
  }
}
