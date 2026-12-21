#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then echo "Node.js manque. Installe-le depuis https://nodejs.org puis relance."; read -r -n 1; exit 1; fi
[ -d node_modules ] || npm install --no-audit --no-fund
exec node tunnel.js
