import { state } from './state.ts'
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts'

let ws: WebSocket | undefined
let retry = 0
let timer = 0
let handlers: { message: (m: ServerMessage) => void; status: (online: boolean) => void }

export const connect = (h: typeof handlers) => void (handlers = h)

function open() {
  clearTimeout(timer)
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?board=${state.board}`)
  ws = socket
  socket.onmessage = (e) => {
    if (socket !== ws) return
    retry = 0
    handlers.status(true)
    handlers.message(JSON.parse(e.data))
  }
  socket.onclose = () => {
    if (socket !== ws) return
    handlers.status(false)
    // Spread out, so a server restart isn't followed by everyone returning at the same instant.
    timer = window.setTimeout(open, Math.min(15_000, 500 * 2 ** retry++) * (0.5 + Math.random()))
  }
}

/** Connects to the board in `state.board`, leaving any other. */
export function enter() {
  const old = ws
  open()
  old?.close()
}
/** Reconnects so the server sees the new sign-in cookie. */
export const reconnect = () => void (state.board && enter())

/** Returns false when offline. */
export function send(m: ClientMessage) {
  if (ws?.readyState !== WebSocket.OPEN) return false
  ws.send(JSON.stringify(m))
  return true
}

export async function api<T>(path: string, body?: unknown, board = state.board || 'world'): Promise<T> {
  const res = await fetch(`/api/${path}${path.includes('?') ? '&' : '?'}board=${board}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? 'Can’t reach wiro right now. Try again.')
  return data
}
