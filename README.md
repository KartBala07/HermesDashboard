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

GitHub Pages is static, so a small LaunchAgent (`~/Library/LaunchAgents/com.bala.hermesdash.plist`) runs `publish.sh`
every 60 seconds on this Mac:

1. `node export.mjs` → rebuilds `data.json` (left untouched when nothing changed)
2. if it changed → `git commit` + `git push origin main`

GitHub Pages then redeploys in ~30–60 s. The page re-fetches `data.json` every 20 s (cache-busted), so the phone
view trails the Mac by about a minute while something is running. When the Mac sleeps, the snapshot simply stays
where it was until it wakes. `publish.sh` also collapses history past 60 commits so the repo stays small.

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
