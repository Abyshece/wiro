# wiro

One open board for the whole world. Anyone can watch it live. Sign up and you can draw on it too.

- Live cursors, and you see lines appear while people are still drawing them
- Sticky notes, text, pen, rectangles, ellipses, arrows and emoji
- You can only change or delete what you made yourself
- Reports, bans that wipe everything the account made, and rate limits
- Works with mouse, trackpad and touch

## Run it

You need Node 22.18 or newer.

```sh
npm install
npm run dev        # http://localhost:3000
npm test
```

In production:

```sh
npm ci
npm run build
npm start
```

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `3000` | |
| `DB_PATH` | `data/wiro.db` | The whole board and all accounts live in this SQLite file. Keep it on a persistent disk and back it up. |
| `TRUST_PROXY` | off | Set to `1` behind a host's HTTPS proxy, and only there. Limits then apply per visitor, and cookies are HTTPS-only. |

It runs as **one long-lived process**, so it needs a host that keeps a server and a disk running. Serverless hosting won't work.

## Moderators

Sign up on the site, then run this where the database is:

```sh
npm run make-admin <name>
```

Reload, and your account menu has **Reports**. Select anything on the board to delete it or ban whoever made it.

## How it works

- `shared/protocol.ts`: the messages browsers and the server exchange, and the board's limits
- `server/`: accounts, the board, and every permission check and limit
- `src/`: the browser app, which draws the board on a canvas

The board is divided into tiles. Each browser only gets updates for the tiles it can see, so traffic depends on how busy your part of the board is, not on how many people are online.
