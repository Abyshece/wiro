# wiro

One open board for the whole world. Anyone can watch it live. Sign up and you can draw on it too.

- Live cursors, and you see lines appear while people are still drawing them
- Sticky notes, text, pen, rectangles, ellipses, arrows and emoji
- You can only change or delete what you made yourself
- **Corners:** claim a spot of your own, and choose whether everyone can draw there or only people you invite. You can delete anything in it and block people from it
- Reports, bans that wipe everything the account made, and rate limits. Three reports from accounts older than a day hide something until a moderator decides. New accounts can add less on their first day, and the same message can only be posted three times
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
| `CLIENT_IP_HEADER` | off | Behind a host's HTTPS proxy, the header it puts the visitor's address in. Must be one the proxy overwrites. Limits then apply per visitor, and cookies are HTTPS-only. |
| `ADMINS` | none | Names of the accounts that are moderators, separated by commas. |

It runs as **one long-lived process**, so it needs a host that keeps a server and a disk. Serverless hosting won't work.

## Put it online with Railway

The `Dockerfile` has everything set up for [Railway](https://railway.com), including on its free plan.

1. **New Project → GitHub repo**, and choose this repo. The first deploy stops with "Attach a volume", which is expected.
2. Right-click the project canvas, add a **Volume**, attach it to the service and set its mount path to `/data`. The board and all accounts are kept there.
3. In the service's **Settings → Networking**, choose **Generate Domain**. That's your address.
4. In the service's **Backups** tab, turn on a daily backup if your plan has it.

Every push to `main` deploys again. The board is unavailable for a few seconds and browsers reconnect by themselves.

## Moderators

Sign up on the site **first**, so nobody else can take the name. Then set `ADMINS` to your name and restart (on Railway: the service's **Variables** tab).

Your account menu now has **Reports**. Select anything on the board to delete it or ban whoever made it.

## How it works

- `shared/protocol.ts`: the messages browsers and the server exchange, and the board's limits
- `server/`: accounts, the board, corners, and every permission check and limit
- `src/`: the browser app, which draws the board on a canvas

The board is divided into tiles. Each browser only gets updates for the tiles it can see, so traffic depends on how busy your part of the board is, not on how many people are online.
