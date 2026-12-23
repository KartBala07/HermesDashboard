#!/bin/bash
# Double-click launcher: starts the local live server (if not running) and opens the dashboard.
cd "$(dirname "$0")"
NODE="$(command -v node 2>/dev/null || true)"
[ -z "$NODE" ] && NODE="$(ls -1 "$HOME"/.hermes/tools/node-*/bin/node 2>/dev/null | tail -1)"
if [ -z "$NODE" ]; then echo "node not found"; read -r _; exit 1; fi
if ! curl -sf http://localhost:8795/healthz >/dev/null 2>&1; then
  nohup "$NODE" server.mjs --port 8795 > "$HOME/.hermes/cache/hermesdash-server.log" 2>&1 &
  for _ in $(seq 1 20); do curl -sf http://localhost:8795/healthz >/dev/null 2>&1 && break; sleep 0.25; done
fi
open "http://localhost:8795/"
