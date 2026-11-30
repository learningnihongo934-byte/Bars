#!/usr/bin/env bash
# Builds dist/ from src/ (plain ES modules, no bundler).
#   ./build.sh          build + syntax check
#   ./build.sh serve    build, then serve at http://localhost:8830
#   ./build.sh deploy   build, then publish to https://bars.rennko.tech (Cloudflare Workers)
set -euo pipefail
cd "$(dirname "$0")"
find src -name '*.js' -print0 | xargs -0 -n1 node --check
rm -rf dist && mkdir -p dist && cp -R src/. dist/
echo "Built dist/"
case "${1:-}" in
  serve) echo "Serving at http://localhost:8830"; python3 -m http.server 8830 --directory dist ;;
  deploy) npx -y wrangler@4 deploy ;;
esac
