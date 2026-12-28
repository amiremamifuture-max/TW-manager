# Time & Work Manager

Telegram bot: [@T_W_Manager_bot](https://t.me/T_W_Manager_bot). A bilingual personal and team work manager with a Telegram Mini App.

The primary implementation is a Python service using FastAPI, aiogram 3, SQLAlchemy, APScheduler, PostgreSQL/SQLite, and a React/Vite Mini App. The same REST API and Mini App are also available as a standalone Cloudflare Worker + D1 deployment in `worker/` (live at `https://tw-manager.deepforge2026.workers.dev`, worker name `tw-manager`, database `tw-manager-db`).

## Features

- Telegram Mini App with personal, group, reminders, and support tabs.
- English/Persian UI, RTL, Jalali calendar preference, and dark/light themes.
- Personal sections, score tables, period entries, todos, exports, and account deletion.
- Score tables with weighted sum/average, plain sum, product, and safe AST formulas.
- Per-table score/weight ranges, optional normalization, and configurable grade bands.
- Groups with owner/co-leader/member roles, invite links, member management, entries, and leaderboards.
- Privacy enforced at the query layer: regular group members only receive their own entries.
- Persistent one-time/recurring reminders with retries, snooze/done actions, and delivery state.
- Telegram Stars invoice links, pre-checkout validation, payment recording, and admin refunds.
- Audit log for access-sensitive mutations.
- Strict Telegram WebApp `initData` HMAC validation through `X-Telegram-Init-Data`; client user IDs are never trusted.
- Responsive Mini App that can be served directly by FastAPI from the Vite `dist/` build.

## Layout

- `backend/app/` - FastAPI app, models, schemas, auth, access rules, services, scheduler.
- `backend/core/` - Decimal scoring engine and safe formula evaluator.
- `backend/bot/` - aiogram handlers and bot polling entrypoint.
- `web/src/` - React Mini App.
- `tests/` - auth, scoring, access, and API tests.
- `migrations/` - SQL migration notes/scripts for the Python schema.
- `worker/` - legacy Cloudflare Worker/D1 implementation.

## Environment

Copy `.env.example` to `.env`.

| Variable | Purpose |
| --- | --- |
| `BOT_TOKEN` | Telegram bot token; required for authenticated API and bot traffic. |
| `BOT_USERNAME` | Bot username used for invite and Mini App links. |
| `DATABASE_URL` | SQLAlchemy URL. Default: `sqlite+aiosqlite:///./time_work_manager.db`. |
| `WEBAPP_URL` | Public Mini App URL configured in BotFather. |
| `APP_URL` | Public API/web origin, e.g. `https://app.example.com`. |
| `API_ORIGIN` | Allowed frontend origin for CORS-style deployments. |
| `WEBHOOK_SECRET` | Optional `X-Telegram-Bot-Api-Secret-Token` value for webhooks. |
| `ADMIN_USER_IDS` | Comma-separated Telegram IDs allowed to issue refunds. |
| `LOG_LEVEL` | Python logging level. |

Never commit `.env` or bot tokens.

## Local development

1. Copy `.env.example` to `.env` and set `BOT_TOKEN` when testing authenticated requests.
2. Install Python dependencies: `python -m pip install -e ".[dev]"`.
3. Install frontend dependencies: `npm install`.
4. Run the API: `python -m uvicorn app.main:app --app-dir backend --reload`.
5. Run the Mini App dev server: `npm run dev`.
6. Run the bot in a second terminal: `python -m bot.main` with `PYTHONPATH=backend`.
7. Test: `python -m pytest -q`.
8. Type-check/build the frontend: `npm run check` and `npm run build`.

Telegram does not allow localhost Mini Apps. Set `WEBAPP_URL` to a public HTTPS URL, or use a tunnel, before opening the Mini App in Telegram.

### Local browser preview (no Telegram needed)

For UI work you can open the Mini App in a normal desktop browser without Telegram:

1. Set `DEV_USER_ID` to a numeric Telegram user ID to act as (for example `DEV_USER_ID=1`) in `.env` or the process environment. Leave it `0` in production.
2. Start the API (`python -m uvicorn app.main:app --app-dir backend --reload`) and Vite (`npm run dev`).
3. Open `http://localhost:5173`. When no `X-Telegram-Init-Data` header is sent and the request comes from loopback, the API signs you in as that preview user.

The bypass only works when `DEV_USER_ID` is non-zero, only for requests from `127.0.0.1`/`localhost`, and never when an `X-Telegram-Init-Data` header is present. For a clean preview database use a dedicated `DATABASE_URL`, for example `sqlite+aiosqlite:///./dev_preview.db`. If `BOT_TOKEN` is set, leave it empty during preview so real reminders are not sent.

Vite proxies `/api` and `/telegram` to `http://localhost:8000` during development. For a single-process production run, build the frontend with `npm run build`; FastAPI serves `dist/index.html` and `dist/assets/`.

## Bot setup

1. Create a bot with BotFather and put the token in `BOT_TOKEN`.
2. Configure the Mini App URL in BotFather to `WEBAPP_URL`.
3. Start the bot with polling for local/simple deployments or use the Telegram webhook.
4. For webhook mode, register `APP_URL/telegram/webhook` and set `WEBHOOK_SECRET` in both Telegram and `.env`.

The webhook endpoint is intentionally separate from authenticated user API routes. Requests are validated by the configured Telegram secret token before updates are handed to aiogram.

## Docker

`docker compose up --build` starts:

- `db` - PostgreSQL 16 with a named volume.
- `api` - FastAPI with the built Mini App.
- `bot` - aiogram polling worker.

Set `BOT_TOKEN` and other secrets in `.env` before starting. The compose file overrides `DATABASE_URL` to the PostgreSQL service. Change the example database password before any shared deployment.

## Cloudflare Worker deployment (live Mini App)

The Worker (`worker/index.ts`) serves the built Mini App from `worker/embedded-assets.ts` and implements the full `/api/*` surface on D1 (`tw-manager-db`):

- `POST /api/*` — `X-Telegram-Init-Data` HMAC validation (same rules as `backend/app/auth.py`).
- `/api/me`, `/api/settings`, `/api/sections`, `/api/tables` (+ rules, periods, entries, result), `/api/entries/{id}`, `/api/todos`, `/api/groups` (+ invites, members, tables, entries, leaderboard), `/api/reminders`, `/api/export`, `/api/payments/invoice-link`, `/api/admin/payments/{id}/refund`, `/telegram/webhook`, cron reminder delivery.

Deploy:

```powershell
cmd /c "npm run worker:deploy"   # build dist -> embed assets into worker/embedded-assets.ts -> wrangler deploy
# or separately: cmd /c "npm run build" ; cmd /c "npm run worker:embed" ; cmd /c "npx wrangler deploy"
```

Secrets (set once with `wrangler secret put`): `BOT_TOKEN` (BotFather token, used for `initData` HMAC and Bot API calls) and `WEBHOOK_SECRET` (Telegram `X-Telegram-Bot-Api-Secret-Token`). `APP_URL` is a plain var in `wrangler.jsonc`. Apply D1 migrations `migrations/0001_initial.sql`, `0002_core.sql`, `0003_worker_full.sql` with `wrangler d1 execute tw-manager-db --remote --file ...`. `worker/embedded-assets.ts` is generated (text files as UTF-8, fonts as base64) — never edit it by hand.

## Database

The Python app creates tables from SQLAlchemy metadata on startup. SQL migration helpers live in `migrations/`; `0002_core.sql` documents the expanded schema. SQLite is the zero-setup local default. PostgreSQL is the expected production database via `postgresql+asyncpg`.

## API overview

All user API routes except health, webhook, and static files require `X-Telegram-Init-Data`. Important routes:

- `GET/PATCH/DELETE /api/me`, `PATCH /api/settings`
- `/api/sections`
- `/api/tables`, `/api/tables/{id}/periods`, `/api/tables/{id}/entries`, `/api/tables/{id}/result`
- `/api/entries/{id}`
- `/api/todos`
- `/api/groups`, `/api/groups/{id}/members`, `/api/groups/{id}/invites`, `/api/groups/invites/{token}/join`
- `/api/groups/{id}/tables`, `/api/groups/{id}/entries?table_id=...`, `/api/groups/{id}/leaderboard?table_id=...`
- `/api/reminders`
- `/api/payments/invoice-link`, `/api/admin/payments/{id}/refund`
- `/api/export`, `/api/me` deletion
- `POST /telegram/webhook`, `GET /health`

`POST /telegram/webhook` refuses requests (503) until `WEBHOOK_SECRET` is configured, and then requires a constant-time match on `X-Telegram-Bot-Api-Secret-Token`.

Group and table entries are always scoped to the authenticated Telegram user and the group/table ownership checks. Regular group members cannot read other members' entries or leaderboards containing them; only owners and co-leaders can read `/api/groups/{id}/leaderboard`. Reminders can target only yourself, or (for group leaders) a member of that group; the same rule is enforced on create and on edit.

## Scoring and validation

Scores and weights are stored and calculated with `Decimal`. Formulas are parsed with Python `ast` and allow only numeric constants, `weight`, `score`, arithmetic operators, and simple calls such as `min`/`max`/`abs`. `eval` is not used. Invalid ranges or formulas are rejected at the API boundary.

## Decisions

- The Python/FastAPI stack is the primary product implementation; the Cloudflare Worker path is retained as legacy.
- The Mini App is served by FastAPI in production and by Vite during development.
- SQLite is used for local development; PostgreSQL is the production target.
- The bot supports polling and webhook deployments. Polling is the simplest local/single-host mode.
- Group privacy is enforced server-side, not by UI filtering.
- Telegram Stars are used for voluntary support; refunds are restricted to `ADMIN_USER_IDS`.
- User-facing ambiguous product choices are intentionally documented here rather than left implicit in code.
