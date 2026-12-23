# Strongman AI — app design

The signed-in app is **one page** (`/`). Its design source is `experiments/redesign.html`
in the main Strongman AI folder; the app is the same UI without the phone simulator.

| Piece | Path |
|------|------|
| Markup: every screen and sheet | `index.html` |
| Styles | `css/app.css` |
| Behavior | `js/app.js` |
| Account data bridge | `shared/app-data.js` |

## Screens

Tabs: Home, Training, Stats, Start (live workout). Pushed screens: article library and articles, recovery plan,
leg balance, equipment, advanced settings, weekly reports, stat history. Sheets: account, onboarding, pickers.
Old addresses (`/log`, `/stats`, `/you`, `/init`, …) redirect to `/`.

## Layout

- Phones: full window, 14px side gutter.
- From 709px: the same column, centred at `--content-w` (680px); four stat cards per row; sheets are 560px wide.
- Set side padding with `--gutter` so nav bars, content and the workout screen stay aligned.

## Data rules

- Never show sample numbers. Scores, streaks, records and balance are computed in `buildStats()` from logged workouts.
- Anything the app can't measure yet (sleep, effort, connected apps) says so.
- Weights are pounds internally. Saved sessions carry `unit`; older ones without it use the account's measurement setting.
- Workouts and profile live in the account. Training settings, equipment and a workout in progress are stored on the
  device, separately for each account (`strongman.v1.u<id>`).
- Name and birthday (16+) are required before using the app; onboarding asks if the account lacks them.

When adding a script or stylesheet to `index.html`, also add it to `APP_SHELL` in `sw.js` and bump `CACHE_VERSION`.
