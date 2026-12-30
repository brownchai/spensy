#!/bin/bash
# Builds Spensy.app with its own Node, and zips it. Usage: mac/package.sh arm64|x64 <node folder for that Mac> <output folder>
set -euo pipefail
cd "$(dirname "$0")/.."
arch="$1"; node="$(cd "$2" && pwd)"; mkdir -p "$3"; out="$(cd "$3" && pwd)"
version="$(node -p 'require("./package.json").version')"
[ -f dist/web/index.html ] || npm run build
work="$out/$arch"; app="$work/Spensy.app"; res="$app/Contents/Resources"
[ ! -e "$work" ] || { echo "$work already exists"; exit 1; }
mkdir -p "$app/Contents/MacOS" "$res/app"

cp -R server shared scripts IMPORT.md README.md package.json package-lock.json .npmrc spensy "$res/app/"
mkdir "$res/app/dist"; cp -R dist/web "$res/app/dist/web"
# Only what runs the server. The screens are already built.
(cd "$res/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null)
sqlite="$res/app/node_modules/better-sqlite3"
find "$sqlite/prebuilds" -type f ! -name "darwin-$arch.node" -delete
rm -rf "$sqlite/deps" "$sqlite/src"
cp "$node/bin/node" "$res/node"; cp "$node/LICENSE" "$res/node-LICENSE.txt"

swiftc -O -target "${arch/x64/x86_64}-apple-macos13.5" mac/Spensy.swift -o "$app/Contents/MacOS/Spensy"
iconutil -c icns mac/Spensy.iconset -o "$res/Spensy.icns"
cat > "$app/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Spensy</string>
<key>CFBundleDisplayName</key><string>Spensy</string>
<key>CFBundleIdentifier</key><string>io.github.brownchai.spensy</string>
<key>CFBundleExecutable</key><string>Spensy</string>
<key>CFBundleIconFile</key><string>Spensy</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>13.5</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
P
# No Apple developer certificate: signed for this build only, so macOS asks once before the first start.
codesign --force --sign - "$sqlite/prebuilds/darwin-$arch.node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
case "$arch" in arm64) label=Apple-silicon ;; *) label=Intel ;; esac
(cd "$work" && ditto -c -k --norsrc --keepParent Spensy.app "$out/Spensy-$version-$label.zip")
echo "$out/Spensy-$version-$label.zip"
