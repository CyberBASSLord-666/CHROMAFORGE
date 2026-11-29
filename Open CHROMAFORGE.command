#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo 'Install Node.js 22.12 or later from https://nodejs.org, then reopen this launcher.'
  printf 'Press Return to close. '
  read -r answer
  exit 1
fi
exec node scripts/play.mjs --open
