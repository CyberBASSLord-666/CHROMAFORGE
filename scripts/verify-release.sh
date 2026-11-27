#!/usr/bin/env bash
# The candidate builder and both browser jobs independently run this check.
set -euo pipefail
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$(git show -s --format=%s HEAD)" == "Release CHROMAFORGE $version" ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
file="dist/CHROMAFORGE-$version.zip"
unzip -tq "$file"
unzip -p "$file" "CHROMAFORGE-$version/package.json" | cmp - package.json
digest=$(sha256sum "$file" | cut -d' ' -f1)
submitted=$(git log -1 --format='%(trailers:key=Distribution-SHA256,valueonly)')
if [[ ! "$submitted" =~ ^[0-9a-f]{64}$ || "$digest" != "$submitted" ]]; then
  echo "::error::The release commit must pin this ZIP with a matching Distribution-SHA256 trailer."
  exit 1
fi
echo "Verified $file at $digest"
echo "digest=$digest" >> "$GITHUB_OUTPUT"
