#!/bin/sh
# Installs the screenshot tooling (esbuild, playwright, Chromium) outside the plugin folder:
# Orca refuses to install a plugin folder that holds symlinks, and node_modules/.bin has them.
set -e
here=$(cd "$(dirname "$0")" && pwd)
dir="${MV_SHOT_DEPS:-$HOME/.cache/manager-view-shot}"
mkdir -p "$dir"
cp "$here/package.json" "$here/package-lock.json" "$dir/"
cd "$dir"
npm ci
npx playwright install chromium
echo "Installed in $dir"
