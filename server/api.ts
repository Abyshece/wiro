import type { Board } from './board.ts'
import type { User } from './db.ts'
import { HttpError } from './errors.ts'

type Input = Record<string, unknown>
type Action = (user: User, input: Input) => unknown
type PublicAction = (user: User | undefined, input: Input) => unknown

/** What browsers can ask for besides live messages, by "METHOD path". Signing up and in is in server.ts. */
export function createApi(board: Board): Record<string, PublicAction> {
  const signedIn = (f: Action): PublicAction => (user, input) => {
    if (!user) throw new HttpError(401, 'Sign up first.')
    return f(user, input)
  }
  const moderator = (f: Action) =>
    signedIn((user, input) => {
      if (!user.admin) throw new HttpError(403, 'Moderators only.')
      return f(user, input)
    })
  const { corner, social, days } = board

  return {
    'GET days': () => days.list(),
    'GET replay': (_, { day, scope }) => days.replay(String(day), scope === 'board'),
    'GET replies': (user, { id }) => social.replies(user, Number(id)),
    'POST reply': signedIn((user, { id, text }) => social.reply(user, Number(id), text)),
    'POST reply/delete': signedIn((user, { id }) => social.deleteReply(user, Number(id))),
    'POST reply/report': signedIn((_, { id }) => social.reportReply(Number(id))),
    'GET news': signedIn((user) => social.news(user)),

    'GET corner': signedIn((user) => corner.mine(user)),
    'POST corner/claim': signedIn((user, input) => ({ id: corner.claim(user, input) })),
    'POST corner/update': signedIn((user, input) => corner.update(user, input)),
    'POST corner/join': signedIn((user, { id, key }) => corner.join(user, Number(id), key)),
    'POST corner/block': signedIn((user, { id }) => corner.block(user, Number(id))),
    'POST corner/forget': signedIn((user, { id }) => corner.forget(user, Number(id))),
    'POST corner/give-up': signedIn((user, { id }) => corner.giveUp(user, Number(id))),
    'POST corner/report': signedIn((user, { id }) => corner.report(user, Number(id))),

    'GET reports': moderator(() => board.reports()),
    'POST reports/keep': moderator((_, input) => board.keep(input)),
    'POST reports/delete': moderator((_, { itemId }) => board.deleteItem(Number(itemId))),
    'POST clear': moderator((_, input) => board.clear(input)),
    'POST ban': moderator((_, { userId }) => {
      if (!board.ban(Number(userId))) throw new HttpError(400, 'That account can’t be banned.')
    }),
  }
}
