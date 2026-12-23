import type { Box } from '../shared/protocol.ts'

export const FONT = '"Onest Variable", system-ui, sans-serif'
export const LINE = 1.3
const ctx = document.createElement('canvas').getContext('2d')!

/** Splits text into lines no wider than `width`, breaking long words and scripts without spaces. */
export function wrap(text: string, size: number, width: number): string[] {
  ctx.font = `500 ${size}px ${FONT}`
  const fits = (s: string) => ctx.measureText(s).width <= width
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.split(/(?<= )/)) {
      if (fits((line + word).trimEnd())) {
        line += word
        continue
      }
      if (line) lines.push(line)
      line = ''
      if (fits(word.trimEnd())) {
        line = word
        continue
      }
      for (const char of word) {
        if (line && !fits(line + char)) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

export type Layout = { size: number; lines: string[] }

/** The biggest text, up to `size`, that fits a box. */
export function fitText(text: string, size: number, w: number, h: number, min: number): Layout {
  for (; ; size *= 0.93) {
    const lines = wrap(text, size, w)
    if (lines.length * size * LINE <= h || size < min) return { size, lines }
  }
}

/** The biggest text that fits a sticky. */
export function fitSticky(text: string, w: number): Layout {
  const inner = w * 0.86
  for (let size = w * 0.14; ; size *= 0.9) {
    const lines = wrap(text, size, inner)
    if (lines.length * size * LINE <= inner || size < w * 0.03) return { size, lines }
  }
}

export function measureText(text: string, size: number): Pick<Box, 'w' | 'h'> {
  const lines = wrap(text, size, size * 24)
  ctx.font = `500 ${size}px ${FONT}`
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width))
  return { w: Math.ceil(Math.max(widest, size * 0.6)) + 2, h: Math.ceil(lines.length * size * LINE) }
}
