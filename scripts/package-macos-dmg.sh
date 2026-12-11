#!/usr/bin/env bash
set -euo pipefail

app="$1"
output="$2"
if [[ ! -d "$app/Contents/MacOS" ]]; then
    echo "Missing macOS application bundle: $app" >&2
    exit 1
fi

staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
ditto "$app" "$staging/$(basename "$app")"
ln -s /Applications "$staging/Applications"

hdiutil create -volname "Anno" -srcfolder "$staging" -fs HFS+ -format UDZO "$output"
hdiutil verify "$output"
