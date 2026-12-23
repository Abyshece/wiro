import { TABLES, type Game } from '../shared/protocol.ts'

const LINES = ['012', '345', '678', '036', '147', '258', '048', '246']
const IDLE = 60_000

type Table = { cells: string[]; players: ({ id: number; name: string } | null)[]; winner: Game['winner']; at: number }
const fresh = (): Table => ({ cells: Array(9).fill(' '), players: [null, null], winner: '', at: 0 })

/** Noughts and crosses for whoever clicks first. Nothing is saved: a restart clears the tables. */
export function createGames(changed: (game: Game) => void) {
  const tables = TABLES.map(fresh)
  const view = (n: number): Game => {
    const t = tables[n]
    return { table: n, cells: t.cells.join(''), players: t.players.map((p) => p && p.name), winner: t.winner }
  }

  return {
    all: () => tables.map((_, n) => view(n)),
    /** Returns why not, if the move isn't allowed. */
    play(user: { id: number; name: string }, n: number, cell: number): string | undefined {
      if (!tables[n] || !Number.isInteger(cell) || cell < 0 || cell > 8) return
      if (tables[n].winner) tables[n] = fresh()
      const t = tables[n]
      if (t.cells[cell] !== ' ') return
      const turn = t.cells.filter((c) => c !== ' ').length % 2
      const seat = t.players[turn]
      if (seat && seat.id !== user.id) return t.players[1 - turn]?.id === user.id ? `It’s ${seat.name}’s turn.` : 'Two people are playing here. Try another table.'
      if (!seat && t.players[1 - turn]?.id === user.id) return 'Now someone else has to join in.'
      t.players[turn] = { id: user.id, name: user.name }
      const mark = 'XO'[turn] as 'X' | 'O'
      t.cells[cell] = mark
      t.at = Date.now()
      if (LINES.some((l) => [...l].every((c) => t.cells[+c] === mark))) t.winner = mark
      else if (!t.cells.includes(' ')) t.winner = 'draw'
      changed(view(n))
    },
    /** Frees tables people have walked away from. */
    tidy() {
      tables.forEach((t, n) => {
        if (!t.at || Date.now() - t.at < IDLE) return
        tables[n] = fresh()
        changed(view(n))
      })
    },
  }
}
