# Hermes Dashboard

Live view of Hermes on this Mac — running sessions, models, token usage, and whether the Mac is staying awake for them.

- **Hosted:** https://kartbala07.github.io/HermesDashboard/ (static, phone-friendly, add to Home Screen)
- **Local live server:** `node server.mjs` → http://localhost:8795 (reads `~/.hermes/state.db` directly, refreshes every 20s)

## What it shows

| Section | Source |
|---|---|
| Running now / Live sessions | live rows in `session_turn_leases` (one lease per active turn, renewed while the agent works) |
| Background work | live PIDs in `~/.hermes/processes.json` + running `async_delegations` |
| Mac awake / can sleep | `pmset -g` SleepDisabled + AwakeGuard lease/hold files |
| Tokens today, by day, by model, by task | `sessions` and `session_model_usage` in `~/.hermes/state.db` |
| Recent sessions | `sessions` (title, model, provider, tokens, messages, tool calls) |

No message contents are exported. Titles, model names, token counts and timings are.

## How the hosted copy updates

GitHub Pages is static and allows roughly 10 site builds per hour, so live data is NOT committed to `main`.
Instead the page on `main` fetches the snapshot from `raw.githubusercontent.com/KartBala07/HermesDashboard/live/data.json`,
and `publish.sh` pushes `data.json` as a single-commit orphan branch `live` (a branch push does not trigger a Pages build):

1. `node export.mjs` → rebuilds `data.json` (left untouched when nothing changed)
2. if it changed → `git push -f origin <commit>:refs/heads/live`

The publisher runs from the already-loaded guard LaunchAgent (`~/Library/LaunchAgents/com.bala.hermesawake`)
via `~/.hermes/bin/hermes-awake-run.sh`, throttled to about once a minute. Those are launchd-owned, so publishing
keeps working while Hermes is closed and the lid is shut. `~/Library/LaunchAgents/com.bala.hermesdash.plist` is a
second, direct trigger that loads at login. Raw content shows up within ~1 minute; the page re-fetches every 20 s
(cache-busted). When the Mac sleeps, the snapshot simply stays where it was until it wakes.

## Local development

```bash
node server.mjs --port 8795     # live /api/data + static app
node export.mjs                 # rewrite data.json
./publish.sh                    # export + push if changed
```

`server.mjs` whitelists public files only — `/state.db`, `/../…` and anything not in the whitelist return 404.

## Files

- `collector.mjs` — reads `~/.hermes/state.db` (read-only, `node:sqlite`) + runtime files into one JSON snapshot
- `export.mjs` — writes `data.json` only when the data actually changed
- `server.mjs` — zero-dep local server (`/`, `/data.json` live, `/api/data`, `/healthz`)
- `index.html`, `styles.css`, `app.js` — the dashboard (vanilla, no build step)
- `gen-icons.py` — regenerates the PNG icons
- `publish.sh`, `../Library/LaunchAgents/com.bala.hermesdash.plist` — the publisher
- `Start Hermes Dashboard.command` — double-click launcher for the local server
