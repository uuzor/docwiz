#!/usr/bin/env bash
# Runs the Forge CLI, installing it into $HOME on first use.
#
# The dev container is recycled between sessions and takes /tmp and $HOME with it, while the
# workspace survives. A global install is blocked (EACCES), so the CLI lives in a home-directory
# prefix and is reinstalled on demand. Credentials come from .env, never from `forge login`.
#
#   scripts/forge.sh lint
#   scripts/forge.sh deploy -e development
#   scripts/forge.sh logs -e development -s 10m -f attention-digest-fn -n 50
set -euo pipefail

# No leading dot: npm rejects a dotted directory name as a package name, and `npm init -y` in
# `~/.forgecli` fails with "Invalid name" before any package is installed.
CLI_HOME="${FORGE_CLI_HOME:-$HOME/forgecli}"
FORGE="$CLI_HOME/node_modules/.bin/forge"

if [ ! -x "$FORGE" ]; then
  echo "installing @forge/cli into $CLI_HOME (one-time, about a minute)" >&2
  mkdir -p "$CLI_HOME"
  if ! npm install --prefix "$CLI_HOME" @forge/cli >/dev/null 2>&1; then
    echo "npm install of @forge/cli failed; run it without redirection to see why" >&2
    exit 1
  fi
  # Without this, every non-interactive command refuses to start.
  "$FORGE" settings set usage-analytics false >/dev/null 2>&1 || true
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi

exec "$FORGE" "$@"
