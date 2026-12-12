#!/usr/bin/env bash
set -euo pipefail

app="$1"
output="$2"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -d "$app/Contents/MacOS" ]]; then
    echo "Missing macOS application bundle: $app" >&2
    exit 1
fi

staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
ditto "$app" "$staging/$(basename "$app")"
ln -s /Applications "$staging/Applications"
install -m 755 "$script_dir/repair-macos-app.command" "$staging/修复 Anno.command"

hdiutil create -volname "Anno" -srcfolder "$staging" -fs HFS+ -format UDZO "$output"
hdiutil verify "$output"
