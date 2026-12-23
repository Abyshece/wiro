# wiro

Open whiteboards for the whole world. Choose one and watch it live. Sign up and you can draw on it too.

- Live cursors, and you see lines appear while people are still drawing them
- Sticky notes, text, pen, shapes, emoji, **questions** people can answer and **polls** they can vote in
- **Fourteen boards** to choose from, such as World, Startups & ideas or Study hall, and **one for each of 460 cities**. Join one to see how much has been asked there since you last looked. Link straight to one with `/startups`
- **Posts** in a full-height column beside each board: newest, hot, most liked or most commented, with the latest comments under each. And a **search** across all of them
- Every board starts empty, apart from World, which has **a prompt every day** in the middle, with a fresh page at midnight UTC. Watch any day's page draw itself, and save it as a video
- On World, also squiggles to finish, and noughts and crosses with whoever is around
- Double-click something to like it. Comments sit on the board beside what they're about, and can be liked too. There's a list of what happened to your drawings
- You can only change or delete what you made yourself
- **Corners:** get a space of your own on each board, and choose whether everyone can draw there or only people you invite. You can delete anything in it and block people from it
- **Room for everyone:** all corners are the same size (400 × 300, which fills the screen at 400%), and wiro picks the nearest free one. The middle third of a board can’t be claimed, each person can cover only so much open space, and boards grow downwards as they fill up. One board has room for about 4,000 corners
- Forgot your password? The recovery code you get at sign-up sets a new one, so no email address is needed. You can delete your account, with everything you made, from the account menu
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
| `DB_PATH` | `data/wiro.db` | All boards and accounts live in this SQLite file. Keep it on a persistent disk and back it up. |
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

`ADMINS` is the whole list: take a name out and restart, and it’s no longer a moderator. A moderator’s account can’t be deleted until then.

Your account menu now has **Reports**. Select anything on the board to delete it or ban whoever made it.

**Clean up an area**, in the same menu, removes everything added to a part of the board in the last 10 minutes, hour or day.

## Make it yours

- `shared/prompts.ts`: the daily prompts on World
- `shared/cities.ts`: the cities. Don't rename one that is in use, because its board goes by its name
- `shared/boards.ts`: the boards, their descriptions and colors.
- `use-cases.html`, `rules.html`, `privacy.html` and `terms.html`: the pages linked at the bottom. **The privacy policy and terms are plain-language drafts.** Before a big launch, add who runs the site and how to reach them, and have someone qualified check them

## How it works

- `shared/protocol.ts`: the messages browsers and the server exchange, and the board's limits
- `server/`: accounts, the boards, corners, games, and every permission check and limit
- `src/`: the browser app, which draws the board on a canvas

The board is divided into tiles. Each browser only gets updates for the tiles it can see, so traffic depends on how busy your part of the board is, not on how many people are online.
