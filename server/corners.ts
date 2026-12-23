import { randomBytes } from 'node:crypto'
import { CORNER, PLAZA, overlaps, type Box, type Corner, type CornerPerson } from '../shared/protocol.ts'
import type { Db } from './db.ts'
import { HttpError } from './errors.ts'
import { cleanBox, cleanText } from './validate.ts'

export type StoredCorner = Omit<Corner, 'can' | 'color'> & { key: string; people: Map<number, CornerPerson> }

const newKey = () => randomBytes(12).toString('base64url')

function cleanName(v: unknown) {
  const name = cleanText(v)?.replace(/\s+/g, ' ').trim()
  if (!name || name.length > CORNER.maxName) throw new HttpError(400, `Give it a name of up to ${CORNER.maxName} characters.`)
  return name
}

/** Areas of the board that belong to someone. Everyone can see them; the owner decides who draws there. */
export function createCorners(db: Db, board: string) {
  const all = new Map(db.loadCorners(board).map((c) => [c.id, c]))

  const mayDraw = (c: StoredCorner, user: number) => {
    if (c.owner === user) return true
    const person = c.people.get(user)
    return person ? !person.blocked : c.open
  }
  const ownedBy = (user: number) => [...all.values()].find((c) => c.owner === user)
  function mine(user: number) {
    const c = ownedBy(user)
    if (!c) throw new HttpError(404, 'You don’t have a corner.')
    return c
  }

  return {
    all,
    mayDraw,
    ownedBy,
    mine,
    /** The first corner in the way of something this person wants to put here. */
    refusing: (box: Box, user: number) => [...all.values()].find((c) => overlaps(c, box) && !mayDraw(c, user)),

    claim(user: { id: number; name: string }, input: Record<string, unknown>, isTaken: (box: Box) => boolean, height: number) {
      const name = cleanName(input.name)
      const box = cleanBox(input as Partial<Box>, height)
      if (!box || box.w < CORNER.minW || box.h < CORNER.minH || box.w > CORNER.maxW || box.h > CORNER.maxH)
        throw new HttpError(400, 'That spot doesn’t fit on the board. Try another.')
      if (ownedBy(user.id)) throw new HttpError(409, 'You already have a corner on this board.')
      if (overlaps(box, PLAZA)) throw new HttpError(409, 'The middle of the board belongs to everyone. Pick a spot further out.')
      if ([...all.values()].some((c) => overlaps(c, box))) throw new HttpError(409, 'That overlaps someone’s corner. Pick another spot.')
      if (isTaken(box)) throw new HttpError(409, 'Someone has already drawn there. Pick an empty spot.')
      const corner = { ...box, name, open: input.open !== false, owner: user.id, by: user.name, key: newKey() }
      const stored: StoredCorner = { ...corner, id: db.addCorner(corner, board), people: new Map() }
      all.set(stored.id, stored)
      return stored
    },
    update(user: number, input: Record<string, unknown>) {
      const c = mine(user)
      const name = cleanName(input.name)
      Object.assign(c, { name, open: input.open === true })
      db.updateCorner(c)
      return c
    },
    join(user: { id: number; name: string }, id: number, key: unknown) {
      const c = all.get(id)
      if (!c || c.key !== key) throw new HttpError(404, 'That invite no longer works. Ask for a new one.')
      if (c.people.get(user.id)?.blocked) throw new HttpError(403, `${c.by} has blocked you from this corner.`)
      if (c.owner !== user.id) {
        c.people.set(user.id, { ...user, blocked: false })
        db.setCornerPerson(c.id, user.id, false)
      }
      return c
    },
    block(owner: number, person: { id: number; name: string }) {
      const c = mine(owner)
      if (person.id === owner) throw new HttpError(400, 'You can’t block yourself.')
      c.people.set(person.id, { ...person, blocked: true })
      db.setCornerPerson(c.id, person.id, true)
      return c
    },
    /** Takes someone off the list, invited or blocked. */
    forget(owner: number, person: number) {
      const c = mine(owner)
      c.people.delete(person)
      db.dropCornerPerson(c.id, person)
      // Otherwise they could walk straight back in with the old link.
      c.key = newKey()
      db.updateCorner(c)
      return c
    },
    drop(id: number) {
      all.delete(id)
      db.dropCorner(id)
    },
  }
}
