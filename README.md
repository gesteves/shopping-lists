# Shopping Lists

A private household shopping list app. It's a mobile-first web app that you install on the iPhone home screen and use in the store, with a two-pane layout for planning on a laptop. It works offline, shows changes from the other person in real time, sends push notifications, and lets Claude read and edit the lists through an MCP server.

<img width="2880" height="1800" alt="Screen Shot 2026-11-29 at 12 56 28" src="https://github.com/user-attachments/assets/dd54e839-b221-4a3c-90ab-785ccfe71de5" />

## Features

**Lists and items**

- Make, rename, and delete lists.
- The lists page shows a summary of what is left to get on each list.
- Add items with a quantity and notes.
- Tap an item to check it off. Check all, uncheck all, or delete the checked items from the list menu.
- Move or copy an item to a different list.
- Each item shows who added it, who changed it last, and when.
- Undo each delete, move, and bulk action from the toast.
- Set up private lists for holiday and birthday shopping.
- Group items by store section, for easier shopping.

**Offline and sync**

- The app works offline; the changes sync when the connection comes back.
- The header shows when the app is offline.
- When two people change the same item, each field keeps the latest change. For example, one person can check an item while the other changes its notes.

**Real time**

- Changes from the other person show up almost instantaneously.
- A dot shows which list the other person has open, and an "editing…" badge shows which item they are editing.

**Notifications**

- Push notifications when the other person changes a list, on the installed iPhone app and on desktop browsers.
- Notification grouping—the app waits until the other person stops making changes, then sends a single notification.
- Turn notifications on or off for each device, or mute any of the lists.

**Claude**

<img width="2880" height="1800" alt="Screen Shot 2026-11-29 at 13 02 55" src="https://github.com/user-attachments/assets/69e086cc-2cba-47bb-aede-41dde2603ca7" />

- A remote MCP server at `/mcp`. Claude (claude.ai, Claude Desktop, Claude Code, and Duet) can read the lists, add and check items, and do other list actions.
- MCP Apps support: in a client that shows apps (such as claude.ai), Shopping Lists shows interactive widgets. In these views, you can check items off, change the quantity, edit items, and add items, and changes from the other person show up within a few seconds.
- Claude connects with OAuth through the same Google sign-in. Settings shows the connector URL and the connected apps, and you can disconnect each app.

**Other**

- Support for light and dark mode.
- "Keep screen on", so the phone does not lock while you shop.
- Continuous backups of the database to Cloudflare R2, with Litestream.

## How it works

One Next.js server on one Fly.io machine, with SQLite on a volume. The browser keeps a copy of the data in IndexedDB and syncs it with the server. Server-sent events tell the browser when to sync. The app, the sync, and the MCP server all write through one function, `applyOps` in `src/server/ops.ts`, thus attribution, realtime updates, and notifications are the same for each source.

[`docs/PLAN.md`](docs/PLAN.md) has the architecture and the decisions. [`docs/ops.md`](docs/ops.md) has the backup and restore steps.

**Stack:** Next.js 16 (App Router), TypeScript, Tailwind, Web Awesome Pro, Font Awesome Pro, SQLite with Drizzle, Dexie, Serwist, Better Auth, the MCP TypeScript SDK and MCP Apps SDK, and the Anthropic SDK.

## Setup

### What you need

- Node 26 or later, and npm.
- Tokens for the Web Awesome Pro and Font Awesome Pro npm registries. The UI uses Pro packages, so `npm install` fails without them.
- A Google OAuth client (Google Cloud Console → APIs & Services → Credentials → OAuth client ID, type "Web application"). Add this redirect URI: `<your app URL>/api/auth/callback/google`, for example `http://localhost:3000/api/auth/callback/google`.
- Optional: an Anthropic API key for the notification, list summaries, and automatic classification of items in store sections.

### Install

```sh
export WEBAWESOME_NPM_TOKEN=...
export FONTAWESOME_NPM_AUTH_TOKEN=...
npm install
```

`.npmrc` reads the tokens from the environment. Do not put a token in a file.

### Configure

```sh
cp .env.example .env.local
```

Fill in `.env.local`:

| Variable | Value |
|---|---|
| `BETTER_AUTH_URL` | The app URL, for example `http://localhost:3000`. |
| `BETTER_AUTH_SECRET` | A random string of 32 characters or more: `openssl rand -base64 32`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From the Google OAuth client. |
| `ALLOWED_EMAILS` | The Google emails that can sign in, separated by commas. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Make them with `npx web-push generate-vapid-keys`. Without them, the app sends no notifications. |
| `ANTHROPIC_API_KEY` | Optional. For the notification and list summaries, and to sort items into store sections. |
| `DATABASE_PATH` | Optional. The default is `./data/dev.db`. |

The Litestream and R2 values are only for production.

### Run

```sh
npm run dev
```

Open `http://localhost:3000` and sign in with Google. The server makes the database and applies the migrations when it starts.

To run the production build:

```sh
npm run build
npm start
```

Push notifications and the offline cache need the production build, because the service worker is registered only in production. On an iPhone, push notifications work only in the app installed on the Home Screen (Share → Add to Home Screen), and only on https.

### Admins

An admin can edit the store sections (Settings → Store sections). Set and remove admins from a terminal, by email. The person must sign in one time first. An admin must also be in `ALLOWED_EMAILS`.

```sh
npm run admin -- grant <email>
npm run admin -- revoke <email>
npm run admin -- list
```

On Fly, use `fly ssh console -a <app> -C "node /usr/local/lib/admin.mjs grant <email>"`.

### Test

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npx playwright install chromium webkit   # one time
npm run test:e2e
```

The e2e tests build the app and start it with a sign-in stub in place of Google, so they need no Google client. To run them again without a new build, use `E2E_NO_BUILD=1 npm run test:e2e`.

## Deploy

The app runs on one Fly.io machine, behind Cloudflare. Do not add a second machine: the realtime events, the presence, and the notification worker are in memory, and two Litestream replicas damage the backup.

1. Make the Fly app and a volume named `data` in the region of `fly.toml`.
2. Set the secrets with `fly secrets set`: the values from `.env.local` with the production URL, and `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY`, `R2_BUCKET`, and `R2_ENDPOINT` for an R2 bucket. Never set `AUTH_STUB`.
3. Deploy. The Docker build gets the two registry tokens as build secrets:

   ```sh
   fly deploy -a <app> --remote-only --ha=false \
     --build-secret "WEBAWESOME_NPM_TOKEN=$WEBAWESOME_NPM_TOKEN" \
     --build-secret "FONTAWESOME_NPM_AUTH_TOKEN=$FONTAWESOME_NPM_AUTH_TOKEN"
   ```

   The server applies the migrations when it starts. On a new volume, it first restores the database from R2. If R2 has no replica, the machine does not start: this prevents a new empty database.

   For the first deploy of a new app, R2 has no replica yet. Thus set `ALLOW_EMPTY_REPLICA=1` before the first deploy, check that Litestream wrote the first replica, then remove the secret. The steps are in [`docs/ops.md`](docs/ops.md).

CI (`.github/workflows/ci.yml`) runs all checks on each pull request, and deploys each push to `main` after the checks pass. Put `[skip deploy]` in the commit message to skip the deploy, for example for a change to the docs only.

To connect Claude, copy the connector URL from Settings → Connected apps, and add it as a custom connector in Claude's settings.
