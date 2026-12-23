import { SQUIGGLES, TABLES, TODAY, type Box, type Game } from '../shared/protocol.ts'
import { boardOf } from '../shared/boards.ts'
import { trace } from './path.ts'
import { state } from './state.ts'
import { FONT } from './text.ts'

// The middle of every board: today's prompt, squiggles to finish and the game tables.

const INK = '#1C1C1E'
const SOFT = '#5C5F6B'
const MARKS = { X: '#3F5BF6', O: '#E5484D' }

let squiggle = { day: '', path: new Path2D() }
/** The same start for everyone, and a different one each day. */
function squiggleOf(day: string) {
  if (squiggle.day === day) return squiggle.path
  let seed = Number(day.replaceAll('-', ''))
  const random = () => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32
  }
  const { w, h } = SQUIGGLES[0]
  const path = new Path2D()
  trace(path, Array.from({ length: 6 }, (_, i) => [w * (0.25 + 0.1 * i + 0.1 * (random() - 0.5)), h * (0.25 + 0.5 * random())]).flat())
  squiggle = { day, path }
  return path
}

function status({ players, winner, cells }: Game) {
  if (winner === 'draw') return 'A draw! Tap to play again'
  if (winner) return `${players[winner === 'X' ? 0 : 1]} won! Tap to play again`
  const moves = cells.replaceAll(' ', '').length
  const next = players[moves % 2]
  if (!moves) return 'Tap a square to play'
  return next ? `${next}’s turn` : `${players[0]} is waiting. Join in!`
}

/** The square of a game table under a point. */
export function cellAt(x: number, y: number) {
  const table = TABLES.findIndex((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)
  if (table < 0) return
  const t = TABLES[table]
  return { table, cell: Math.floor(((y - t.y) / t.h) * 3) * 3 + Math.floor(((x - t.x) / t.w) * 3) }
}

function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', max?: number) {
  ctx.font = `${font} ${FONT}`
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, y, max)
}

export function drawPlaza(ctx: CanvasRenderingContext2D) {
  const card = (b: Box) => {
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = '#D5D7DE'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(b.x, b.y, b.w, b.h, 14)
    ctx.fill()
    ctx.stroke()
  }
  card(TODAY)
  write(ctx, state.today.prompt, TODAY.x + 4, TODAY.y - 30, '800 60px', INK, 'left', 1130)
  write(ctx, 'A new page every day', TODAY.x + TODAY.w - 4, TODAY.y - 32, '600 28px', SOFT, 'right')

  write(ctx, 'Finish the squiggle', SQUIGGLES[0].x + 2, SQUIGGLES[0].y - 24, '700 30px', INK)
  for (const box of SQUIGGLES) {
    card(box)
    ctx.save()
    ctx.translate(box.x, box.y)
    ctx.strokeStyle = INK
    ctx.lineWidth = 6
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.stroke(squiggleOf(state.today.day))
    ctx.restore()
  }

  write(ctx, 'Noughts and crosses', TABLES[0].x + 2, TABLES[0].y - 24, '700 30px', INK)
  TABLES.forEach((box, n) => {
    const game = state.games.get(n)
    if (!game) return
    card(box)
    const step = box.w / 3
    ctx.beginPath()
    for (const i of [1, 2]) {
      ctx.moveTo(box.x + step * i, box.y + 16)
      ctx.lineTo(box.x + step * i, box.y + box.h - 16)
      ctx.moveTo(box.x + 16, box.y + step * i)
      ctx.lineTo(box.x + box.w - 16, box.y + step * i)
    }
    ctx.stroke()
    ctx.lineWidth = 9
    ctx.lineCap = 'round'
    ;[...game.cells].forEach((mark, i) => {
      if (mark !== 'X' && mark !== 'O') return
      const [x, y] = [box.x + step * ((i % 3) + 0.5), box.y + step * (Math.floor(i / 3) + 0.5)]
      ctx.strokeStyle = MARKS[mark]
      ctx.beginPath()
      if (mark === 'O') ctx.arc(x, y, 28, 0, Math.PI * 2)
      else {
        ctx.moveTo(x - 25, y - 25)
        ctx.lineTo(x + 25, y + 25)
        ctx.moveTo(x + 25, y - 25)
        ctx.lineTo(x - 25, y + 25)
      }
      ctx.stroke()
    })
    write(ctx, status(game), box.x + box.w / 2, box.y + box.h + 28, '600 20px', SOFT, 'center', box.w)
  })

  const middle = TODAY.x + TODAY.w / 2
  const { id, name, hint } = boardOf(state.board)!
  write(ctx, id === 'world' ? 'wiro' : name, middle, TODAY.y + TODAY.h + 150, '800 150px', '#DEDEE3', 'center')
  write(ctx, id === 'world' ? 'One open board for the whole world' : hint, middle, TODAY.y + TODAY.h + 215, '600 34px', '#A9ABB4', 'center')
}
