#!/bin/bash
# Re-capture the README screenshots from the built app.
#
# Seeds an isolated profile (four site tabs plus a New Tab, with pinned sites),
# launches a private copy of the app under its own process name (so a running
# Surffish instance cannot be captured or keystroked by mistake), waits for the
# restore-time favicon prefetch and the page loads, then captures each README
# view with screencapture. Window states are driven by clicking the Browser
# menu (menu actions land even while a text field owns focus, unlike key
# events, which the field swallowed mid-sequence) plus one coordinate click
# for the settings sidebar; nothing needs a physical mouse.
#
# Usage: bash scripts/capture-readme-assets.sh [app-binary]
#   app-binary defaults to release/mac-arm64/Surffish.app/Contents/MacOS/Surffish
#
# Outputs docs/assets/<name>.webp (1600px wide, quality 80). Encoding needs
# cwebp (`brew install webp`); ImageIO here reads webp but cannot write it.
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
app="${1:-$project/release/mac-arm64/Surffish.app/Contents/MacOS/Surffish}"
assets="$project/docs/assets"
shots="$project/poc/fishkit/out/readme-shots"
profile="$project/poc/fishkit/out/readme-profile"
bundle="$project/poc/fishkit/out/readme-app/SurffishShots.app"

if [[ ! -x "$app" ]]; then
  echo "missing app: $app; run bun run dist:mac first" >&2
  exit 1
fi

rm -rf "$profile" "$shots" "$(dirname "$bundle")"
mkdir -p "$profile" "$shots" "$(dirname "$bundle")"

# A private bundle copy under its own executable name: System Events keys off
# process names, and the maintainer's running Surffish shares ours.
bundle_src="$(dirname "$(dirname "$(dirname "$app")")")"
cp -R "$bundle_src" "$bundle"
mv "$bundle/Contents/MacOS/Surffish" "$bundle/Contents/MacOS/SurffishShots"
plutil -replace CFBundleExecutable -string SurffishShots "$bundle/Contents/Info.plist"
# The rename breaks the release signature's seal; re-sign ad-hoc for capture.
codesign --force --sign - "$bundle" >/dev/null 2>&1 || true

cat >"$profile/session-persistent.json" <<'JSON'
{"version":2,"selected":4,"active_space":0,
 "urls":["https://github.com/PylotLight/Surffish","https://linear.app/","https://www.apple.com","https://news.ycombinator.com",""],
 "titles":["GitHub · PylotLight/Surffish","Linear","Apple","Hacker News","New Tab"],
 "pinned":[false,false,false,false,false],"spaces":[0,0,0,0,0],
 "tab_groups":[0,0,0,0,0],"group_ids":[],"group_names":[],"group_colors":[],
 "group_collapsed":[],"group_clock":0}
JSON

cat >"$profile/newtab-pins.json" <<'JSON'
{"schema":1,"pins":[
 {"title":"GitHub","url":"https://github.com"},
 {"title":"Linear","url":"https://linear.app"},
 {"title":"Apple","url":"https://www.apple.com"},
 {"title":"Hacker News","url":"https://news.ycombinator.com"}]}
JSON

FISHKIT_SUPPORT_DIR="$profile" "$bundle/Contents/MacOS/SurffishShots" >"$shots/app.log" 2>&1 &
app_pid=$!
trap 'kill "$app_pid" 2>/dev/null || true' EXIT

# Adblock lists, four page loads and favicon fetches first.
sleep 14

osascript -e 'tell application "System Events" to tell process "SurffishShots" to set frontmost to true'
sleep 1

menu() {
  osascript -e "tell application \"System Events\" to tell process \"SurffishShots\" to click menu item \"$1\" of menu 1 of menu bar item \"Browser\" of menu bar 1"
}

shot() {
  # Re-assert frontmost inside every capture: a window that is not key loses
  # its coloured traffic lights, and the previous app can grab focus back
  # between steps.
  osascript -e 'tell application "System Events" to tell process "SurffishShots" to set frontmost to true'
  sleep 0.5
  local geom
  geom="$(osascript -e 'tell application "System Events" to tell process "SurffishShots" to get {position of window 1, size of window 1}')"
  local x y w h
  x="$(echo "$geom" | cut -d, -f1 | tr -d ' ')"
  y="$(echo "$geom" | cut -d, -f2 | tr -d ' ')"
  w="$(echo "$geom" | cut -d, -f3 | tr -d ' ')"
  h="$(echo "$geom" | cut -d, -f4 | tr -d ' ')"
  screencapture -x -o -R"$x,$y,$w,$h" "$shots/$1.png"
  echo "captured $1"
}
click_at() {
  local geom x y
  geom="$(osascript -e 'tell application "System Events" to tell process "SurffishShots" to get position of window 1')"
  x="$(echo "$geom" | cut -d, -f1 | tr -d ' ')"
  y="$(echo "$geom" | cut -d, -f2 | tr -d ' ')"
  osascript -e "tell application \"System Events\" to click at {$((x + $1)), $((y + $2))}"
}

# 1. The restore-time favicon prefetch fills the rail icons for the sleeping
#    tabs (cold profiles show initial avatars until a page loads once), on top
#    of the page loads and the adblock lists.
sleep 4

# 2. Hero: New Tab page under the open sidebar card.
shot hero
sleep 0.5

# 3. Command palette.
menu "Command Palette"
sleep 0.8
shot palette
menu "Command Palette"
sleep 0.5

# 4. Tab overview.
menu "Tab Overview"
sleep 1
shot overview
menu "Tab Overview"
sleep 0.5

# 5. Split view. A restored session leaves every background tab asleep and
#    native paints the companion pane only for awake tabs, so step onto a site
#    tab first (the menu's Next Tab wakes and loads it); Split View then pairs
#    it with the awake New Tab pane.
menu "Next Tab"
sleep 2.5
menu "Split View"
sleep 2.5
shot split
menu "Split View"
sleep 0.5

# 6. Settings → Connection (proxy): the menu opens Settings on General; the
#    nav rows sit at fixed offsets in the pinned-rail layout (44pt top bar +
#    16pt frame pad + the nav stack: header, three 10.5pt section labels and
#    four 32pt rows, 4pt gaps, 186pt nav column after the 220pt rail and its
#    20pt pad).
menu "Settings…"
sleep 1.2
click_at 333 337
sleep 1.2
shot settings-proxy

# Convert to the webp assets the README references. ImageIO on this toolchain
# reads webp but ships no writer, so encode with cwebp (brew install webp),
# which resizes and encodes in one step.
for name in hero palette overview split settings-proxy; do
  cwebp -q 80 -resize 1600 0 "$shots/$name.png" -o "$assets/$name.webp" >/dev/null
  echo "wrote docs/assets/$name.webp"
done
