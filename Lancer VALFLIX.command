#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then echo "Node.js manque. Installe-le depuis https://nodejs.org puis relance."; read -r -n 1; exit 1; fi
[ -d node_modules ] || npm install --no-audit --no-fund
if curl -s -o /dev/null http://127.0.0.1:8765/api/library; then open "http://localhost:8765"; exit 0; fi
( sleep 2; open "http://localhost:8765" ) &
exec node server.js
