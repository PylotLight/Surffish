#!/bin/sh
# Generates poc/nsh/Surffish.app — a wrapper bundle around the development
# host binary, so the daily run has an app identity (the product's icon and
# "Surffish" in the Dock) without giving up nsh's hot reload. run-app.sh
# calls it; safe to run any time — it regenerates the bundle so it always
# points at the current host binary. The bundle is an artifact: gitignored.
set -eu
cd "$(dirname "$0")"

EXE=nsh-app-surffish-nsh-native-macos-host
HOST_BIN="target/debug/$EXE"
ICON=../../src/resources/icons/Surffish.icns

if [ ! -f "$HOST_BIN" ]; then
    echo "app-bundle: no host binary at $HOST_BIN — build it first (run-app.sh does, or nsh run once)." >&2
    exit 1
fi
if [ ! -f "$ICON" ]; then
    echo "app-bundle: no icon at $ICON." >&2
    exit 1
fi

APP=Surffish.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# The executable is a symlink into the build directory, so the bundle never
# goes stale: relaunching it always runs the current host binary.
ln -s "../../../$HOST_BIN" "$APP/Contents/MacOS/$EXE"
cp "$ICON" "$APP/Contents/Resources/Surffish.icns"
# The bundled extension folder (Bramble), resolved at runtime against
# the bundle's Resources so a Dock/Finder launch finds it too.
cp -R extensions "$APP/Contents/Resources/extensions"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>Surffish</string>
	<key>CFBundleDisplayName</key>
	<string>Surffish</string>
	<key>CFBundleIdentifier</key>
	<string>com.pylotlight.surffish-nsh-frame</string>
	<key>CFBundleExecutable</key>
	<string>nsh-app-surffish-nsh-native-macos-host</string>
	<key>CFBundleIconFile</key>
	<string>Surffish</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleShortVersionString</key>
	<string>1.0.0</string>
	<key>CFBundleVersion</key>
	<string>1</string>
	<key>LSMinimumSystemVersion</key>
	<string>14.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
PLIST

echo "app-bundle: wrote $APP (executable -> $HOST_BIN)"