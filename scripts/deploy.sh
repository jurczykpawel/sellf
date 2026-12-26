#!/bin/bash
# Installs a release into a source checkout and (re)starts it with PM2.
# Usage: scripts/deploy.sh [vYYYY.M.patch]   (without an argument: the latest stable release)
# Installations made from the release archive update with the signed updater instead:
# admin-panel/scripts/upgrade.sh, or the update button in the panel.
set -euo pipefail

# The checkout below replaces this file, so bash reads all of it first.
main() {
  local tag="${1:-}" pattern='^v[0-9]{4}\.([1-9]|1[0-2])\.(0|[1-9][0-9]*)(-rc\.[1-9][0-9]*)?$'
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  command -v pm2 > /dev/null || { echo "PM2 is not installed. Install with: npm install -g pm2" >&2; exit 1; }

  if [ -z "$tag" ]; then
    tag=$(git ls-remote --tags --refs origin 'v*' | sed 's|.*refs/tags/||' \
      | grep -E '^v[0-9]{4}\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1 || true)
  fi
  [[ "$tag" =~ $pattern ]] || { echo "Not a release tag: ${tag:-<none found>}" >&2; exit 1; }

  echo "Deploying Sellf $tag..."
  git fetch origin "refs/tags/$tag:refs/tags/$tag"
  git checkout --detach "refs/tags/$tag"
  (cd admin-panel && bun install --frozen-lockfile && bun run build)

  if [ -f ecosystem.config.js ]; then
    # Your own PM2 configuration.
    if pm2 describe sellf-admin > /dev/null 2>&1; then pm2 reload ecosystem.config.js; else pm2 start ecosystem.config.js; fi
  elif pm2 describe sellf-admin > /dev/null 2>&1; then
    pm2 restart sellf-admin
  else
    # Behind a reverse proxy: listen on this machine only.
    pm2 start bun --name sellf-admin --cwd "$PWD/admin-panel" -- run start -H 127.0.0.1
  fi
  pm2 save
  echo "Deployment of $tag complete. Logs: pm2 logs sellf-admin"
}

main "$@"
