import { CARD, type Draft, type Item } from '../shared/protocol.ts'
import { state } from './state.ts'
import { FONT, LINE, fitText, type Layout } from './text.ts'

// Questions and polls on the board. Positions are for a card CARD.w wide, scaled to its real size.

const PAD = 18
const INK = '#1C1C1E'
const SOFT = '#5C5F6B'

export const layoutCard = (d: Draft): Layout => fitText(d.text, 22, CARD.w - PAD * 2 - 6, (d.options ? CARD.pollText : CARD.text) - 6, 11)

/** What a tap on this point of a card does. */
export function partAt(item: Item, x: number, y: number): number | 'answers' | undefined {
  const s = item.w / CARD.w
  const below = (y - item.y) / s - CARD.head
  if (item.kind === 'question') return below > CARD.text ? 'answers' : undefined
  if (!item.options) return
  const row = Math.floor((below - CARD.pollText) / CARD.row)
  return row >= 0 && row < item.options.length ? row : undefined
}

const counted = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export function drawCard(ctx: CanvasRenderingContext2D, item: Draft | Item, { size, lines }: Layout, scale: number) {
  const s = item.w / CARD.w
  const h = item.h / s
  ctx.save()
  ctx.translate(item.x, item.y)
  ctx.scale(s, s)
  const box = (x: number, y: number, w: number, h: number, r: number, color: string, alpha = 1) => {
    ctx.globalAlpha *= alpha
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.fill()
    ctx.globalAlpha /= alpha
  }
  const write = (text: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', max?: number) => {
    ctx.font = `${font} ${FONT}`
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(text, x, y, max)
  }
  ctx.textBaseline = 'middle'

  ctx.shadowColor = 'rgba(27, 29, 41, 0.18)'
  ctx.shadowBlur = 14 * s * scale
  ctx.shadowOffsetY = 4 * s * scale
  box(0, 0, CARD.w, h, 14, '#fff')
  ctx.shadowColor = 'transparent'
  box(PAD, 14, item.options ? 48 : 82, 24, 12, item.color)
  if (16 * s * scale >= 2) {
    write(item.options ? 'Poll' : 'Question', PAD + 11, 26.5, '700 13px', '#fff')
    if ('by' in item) write(item.by, CARD.w - PAD, 26.5, '500 13px', SOFT, 'right', 200)
    lines.forEach((l, i) => write(l.trimEnd(), PAD, CARD.head + 12 + (i + 0.5) * size * LINE, `600 ${size}px`, INK))

    const votes = ('votes' in item && item.votes) || []
    const total = votes.reduce((a, b) => a + b, 0)
    const mine = 'id' in item ? state.voted.get(item.id) : undefined
    item.options?.forEach((option, i) => {
      const y = CARD.head + CARD.pollText + CARD.row * i
      const w = CARD.w - PAD * 2
      const share = total ? votes[i] / total : 0
      box(PAD, y, w, CARD.row - 8, 8, '#F1F2F5')
      if (share) box(PAD, y, Math.max(16, w * share), CARD.row - 8, 8, item.color, 0.28)
      if (mine === i) {
        ctx.strokeStyle = item.color
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.roundRect(PAD, y, w, CARD.row - 8, 8)
        ctx.stroke()
      }
      write(option, PAD + 12, y + 18.5, '600 15px', INK, 'left', w - 72)
      if (total) write(`${Math.round(share * 100)}%`, CARD.w - PAD - 12, y + 18.5, '600 14px', INK, 'right')
    })

    const foot = h - CARD.foot / 2
    if (item.options) write(total ? counted(total, 'vote', 'votes') : 'Tap to vote', PAD, foot, '500 13px', SOFT)
    else {
      const answers = 'replies' in item ? item.replies : 0
      write(answers ? `See ${counted(answers, 'answer', 'answers')}` : 'Answer', PAD, foot - 2, '700 15px', '#3F5BF6')
    }
  }
  ctx.restore()
}
