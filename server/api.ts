import { SORTS } from '../shared/protocol.ts'
import type { Board } from './board.ts'
import type { Boards } from './boards.ts'
import type { User } from './db.ts'
import { HttpError } from './errors.ts'

type Input = Record<string, unknown>
type Action = (user: User, input: Input, board: Board) => unknown
type PublicAction = (user: User | undefined, input: Input, board: Board) => unknown

/** What browsers can ask for besides live messages, by "METHOD path". Signing up and in is in server.ts. */
export function createApi(boards: Boards): Record<string, PublicAction> {
  const signedIn = (f: Action): PublicAction => (user, input, board) => {
    if (!user) throw new HttpError(401, 'Sign up first.')
    return f(user, input, board)
  }
  const moderator = (f: Action) =>
    signedIn((user, input, board) => {
      if (!user.admin) throw new HttpError(403, 'Moderators only.')
      return f(user, input, board)
    })

  return {
    'GET boards': (user) => boards.list(user),
    'POST boards/join': signedIn((user, { id, on }) => boards.join(user, id, on === true)),
    'GET search': (_, { q }) => boards.search(q),
    'GET posts': (_, { sort }, board) => board.posts(SORTS.find((s) => s === sort) ?? 'new'),
    'GET days': (_, __, board) => board.days.list(),
    'GET replay': (_, { day, scope }, board) => board.days.replay(String(day), scope === 'board'),
    'GET replies': (user, { id }, board) => board.social.replies(user, Number(id)),
    'POST reply': signedIn((user, { id, text }, board) => board.social.reply(user, Number(id), text)),
    'POST reply/delete': signedIn((user, { id }, board) => board.social.deleteReply(user, Number(id))),
    'POST reply/report': signedIn((_, { id, reason }, board) => board.social.reportReply(Number(id), reason)),
    'POST reply/like': signedIn((user, { id, on }, board) => board.social.likeReply(user, Number(id), on === true)),
    'GET news': signedIn((user, _, board) => board.social.news(user)),

    'GET corner': signedIn((user, _, { corner }) => corner.mine(user)),
    'POST corner/claim': signedIn((user, input, { corner }) => corner.claim(user, input)),
    'POST corner/update': signedIn((user, input, { corner }) => corner.update(user, input)),
    'POST corner/join': signedIn((user, { id, key }, { corner }) => corner.join(user, Number(id), key)),
    'POST corner/block': signedIn((user, { id }, { corner }) => corner.block(user, Number(id))),
    'POST corner/forget': signedIn((user, { id }, { corner }) => corner.forget(user, Number(id))),
    'POST corner/give-up': signedIn((user, { id }, { corner }) => corner.giveUp(user, Number(id))),
    'POST corner/report': signedIn((user, { id, reason }, { corner }) => corner.report(user, Number(id), reason)),

    'GET reports': moderator(() => boards.reports()),
    'POST reports/keep': moderator((_, input, board) => board.keep(input)),
    'POST reports/delete': moderator((_, { itemId }, board) => board.deleteItem(Number(itemId))),
    'POST clear': moderator((_, input, board) => board.clear(input)),
    'POST ban': moderator((_, { userId }) => {
      if (!boards.ban(Number(userId))) throw new HttpError(400, 'That account can’t be banned.')
    }),
  }
}
