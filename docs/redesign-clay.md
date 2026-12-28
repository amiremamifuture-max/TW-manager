# Claymorphism restyle + Mini App serving fixes

Supersedes the "Daylight" visual language in `docs/redesign-daylight/` (same views, data and behaviour — only the look and the serving layer changed).

## What changed in the UI (`web/src/index.css` + small token updates)

- **Language**: soft "clay" UI — pastel lavender ground (`#eef1ff` light / `#171532` dark), oversized radii (cards 30px, sheets 36px, pills/buttons 22px), and the clay shadow recipe: outer tinted drop shadow + inner top-left highlight + inner bottom-right shade (`--clay-card`, `--clay-card-sm`, `--clay-inset`, `--clay-raised(-sm)`, `--clay-rose*`, `--clay-butter*`, `--clay-pressed`).
- **Accents**: violet `#6f5fea → #5442cf` = work/focus (timeline tasks, primary buttons, active tabs), rose `#c94566 → #ae3456` = reminders / "now" / danger, butter `#ffd47e → #f0a233` = support / gold / achievements, mint for onboarding hills.
  The CSS variable names are now `--violet*`, `--rose*`, `--butter*` (the old `--teal*`/`--coral*`/`--gold*` names are gone; inline `var()` usages in `App.tsx` / `components.tsx` were updated).
- **Components**: cards, drawers (`details.disc`), segmented controls (pressed trough + puffy active pill), pills, buttons, icon buttons, inputs (inset wells), bottom dock (floating clay bar with gradient active tab), sheets, toasts, timeline blocks (`--violet/--rose/--butter-grad`), month/week/team tiles, leaderboard bars, share bar, charts (ring, bars, thicker rounded line chart with dots), onboarding landscape, support hero.
- **Classes were kept**, so `views.tsx`, `components.tsx` and `App.tsx` markup is unchanged apart from inline colors (`SECTION_COLORS`, `AVATAR_COLORS`, theme swatches) and `var()` renames.
- Contrast was audited with computed styles (light + dark, all four tabs); the flagged pairs (muted chips, rose ink, avatar colors, reminder bar gradients, violet/rose gradients) were darkened until white text sits on a ≥4.5:1 background, and butter always uses dark ink.

## Mini App serving fixes (why the frontend could fail to show in Telegram)

| Problem | Fix |
| --- | --- |
| `dist/` was only detected at import time; if the server started before a build, FastAPI kept serving the legacy placeholder `backend/web/index.html` ("Connecting…" with dead tabs) until restart. | `backend/app/main.py` now resolves `_web_root()` per request: `dist/index.html` when present, legacy placeholder only as a last resort (with a warning log). |
| Production build never contained the Vazirmatn fonts (`web/public` was not Vite's `publicDir`), and FastAPI only mounted `/assets` → every `/fonts/*.ttf` was a 404. | `vite.config.ts`: `publicDir: "web/public"`, `emptyOutDir: true`; FastAPI catch-all route `GET /{full_path:path}` serves real files from `dist/` (fonts, `favicon.svg`, …) and falls back to `index.html` for SPA paths. Unknown `/api/*` stays a real 404. |
| No favicon (404 on every load). | `web/public/favicon.svg` + `<link rel="icon">`. |
| Blank white page while the JS bundle loads (slow networks / Telegram webview). | `index.html` ships a clay-styled boot splash inside `#root` (replaced when React mounts) plus `<noscript>`. |
| Any runtime error unmounted the tree → blank page in Telegram. | `main.tsx` wraps `<App/>` in an `ErrorBoundary` with a bilingual message + reload button. |
| `localStorage` access in state initializers could throw in restricted webviews and crash the first render. | `readStore` / `writeStore` helpers with try/catch in `App.tsx`. |
| Telegram header/status bar stayed on Telegram's own colour, clashing with the app. | `applyTelegramTheme` also calls `setHeaderColor` / `setBackgroundColor` / `setBottomBarColor` (only inside Telegram, wrapped in try/catch for old clients) and updates `<meta name="theme-color">`. |

> **Deployment note**: `WEBAPP_URL` in the server `.env` must be the public **https** URL of this same FastAPI process (the repo's local `.env` has `http://localhost:8000`, which Telegram cannot open on a phone; the bot's `menu_keyboard()` intentionally skips the `web_app` button for non-https URLs). After changing `.env`, restart the API; no `dist` rebuild is needed for config changes.

## Build / verify

```powershell
cd C:\Users\Asus\Documents\GitHub\time-work-manager
cmd /c "npm run check"
cmd /c "npm run build"        # dist/ now includes assets/, fonts/, favicon.svg
cmd /c "npx vitest run"       # 5 passed
python -m pytest -q           # 29 passed
```

Local production preview (no Telegram): run uvicorn with `DATABASE_URL=sqlite+aiosqlite:///./dev_redesign.db`, `DEV_USER_ID=10001`, `BOT_TOKEN=""` and open `http://127.0.0.1:8000/` (see `docs/redesign-daylight/PROGRESS.md` for seeding).
