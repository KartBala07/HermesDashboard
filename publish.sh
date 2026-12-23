#!/bin/bash
# Re-export the Hermes snapshot and push it to GitHub Pages when anything changed.
# Run by the LaunchAgent com.bala.hermesdash every 60s (and safe to run by hand).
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

git add -A data.json
git diff --cached --quiet && exit 0
git commit -q -m "data: $(date '+%Y-%m-%d %H:%M') snapshot"
if ! git push -q origin main; then
  echo "$(date '+%F %T') push failed" >> "$LOG"
  exit 1
fi
echo "$(date '+%F %T') published $out" >> "$LOG"

# Keep the repo small: once history grows past 60 commits, collapse it to one snapshot commit.
n="$(git rev-list --count HEAD 2>/dev/null || echo 0)"
if [ "$n" -gt 60 ]; then
  git checkout -q --orphan compacted
  git add -A
  git commit -q -m "snapshot: $(date '+%Y-%m-%d %H:%M')"
  git branch -M compacted main
  git push -qf origin main && echo "$(date '+%F %T') history compacted (was $n commits)" >> "$LOG"
fi
