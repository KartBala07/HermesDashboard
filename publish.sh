#!/bin/bash
# Re-export the Hermes snapshot and publish it to the `live` branch when anything changed.
# The GitHub Pages site (main branch) fetches data.json from raw.githubusercontent.com/KartBala07/
# HermesDashboard/live/data.json — pushing a data-only branch does NOT consume a Pages build
# (Pages allows ~10 builds/hour), and raw updates show up within about a minute.
# Run by the launchd-owned guard wrapper (~every 60s); safe to run by hand.
set -u
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
LOG="$HOME/.hermes/cache/hermesdash-publish.log"

# single instance — the guard LaunchAgent and the dashboard LaunchAgent may both fire
LOCK="$HOME/.hermes/cache/hermesdash-publish.lock"
mkdir "$LOCK" 2>/dev/null || exit 0
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

NODE="$(command -v node 2>/dev/null || true)"
[ -z "$NODE" ] && NODE="$(ls -1 "$HOME"/.hermes/tools/node-*/bin/node 2>/dev/null | tail -1)"
[ -z "$NODE" ] && { echo "$(date '+%F %T') node not found" >> "$LOG"; exit 1; }

out="$("$NODE" export.mjs 2>&1)" || { echo "$(date '+%F %T') export failed: $out" >> "$LOG"; exit 1; }
case "$out" in *'"changed":true'*) ;; *) exit 0 ;; esac

# Publish data.json as a single-commit orphan branch (no history growth, no Pages rebuild).
blob="$(git hash-object -w data.json)" || exit 1
tree="$(printf '100644 blob %s\tdata.json\n' "$blob" | git mktree)" || exit 1
commit="$(printf 'snapshot %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" | git commit-tree "$tree")" || exit 1
if git push -qf origin "$commit:refs/heads/live"; then
  echo "$(date '+%F %T') published $out" >> "$LOG"
else
  echo "$(date '+%F %T') push to live failed" >> "$LOG"
  exit 1
fi

# keep the log small
if [ "$(wc -l < "$LOG" 2>/dev/null || echo 0)" -gt 2000 ]; then
  tail -500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi
