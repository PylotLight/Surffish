#!/bin/sh
# The daily Surffish NSH run: nsh's dev server (hot reload) plus the dev
# host launched as a real app — the wrapper bundle Surffish.app, which
# app-bundle.sh regenerates — so the Dock shows the product's icon and
# "Surffish" instead of the bare host's `exec` chip. Detached like the old
# nohup dance; everything logs to /tmp/nsh-run.log.
#
#   bun run poc:app     (from the repo root)
#   ./run-app.sh        (from poc/nsh)
#
# App.tsx edits apply live to the running app, as `nsh run` hot reloads
# them: the bundled host stays attached to the same dev server. Edits to
# the app's Rust rebuild the host binary here — but a running host keeps
# the binary it launched with, so run this script again after Rust changes.
set -eu
cd "$(dirname "$0")"

PORT=8790
LOG=/tmp/nsh-run.log
EXE=nsh-app-surffish-nsh-native-macos-host
HOST_BIN="target/debug/$EXE"

# 1. Stop the previous run: the dev server and any host, bare or bundled.
pkill -f 'nsh run' 2>/dev/null || true
pkill -f 'nsh dev' 2>/dev/null || true
pkill -f "$EXE" 2>/dev/null || true
for _ in 1 2 3 4 5 6 7 8 9 10; do
    pgrep -f "$EXE" >/dev/null 2>&1 || pgrep -f 'nsh (run|dev)' >/dev/null 2>&1 || break
    sleep 0.5
done

# 2. Build the host binary when it is missing or older than the app's Rust.
#    (nsh run/dev build it too; this keeps a fresh clone working.)
if [ ! -f "$HOST_BIN" ] ||
    find ext/surffish-nsh-native/src ext/surffish-nsh-native/Cargo.toml \
        ext/surffish-nsh-native/build.rs \
        ext/surffish-nsh-native/adblock.json -type f -newer "$HOST_BIN" \
        2>/dev/null | grep -q .; then
    echo "run-app: building the host binary…"
    APP_DIR=$(pwd)
    (cd .nsh/rust &&
        CARGO_TARGET_DIR="$APP_DIR/target" CARGO_NET_OFFLINE=true \
            cargo build --offline -p "$EXE")
fi

# 3. The wrapper bundle: the Dock identity (icon + "Surffish").
./app-bundle.sh

# 4. The dev server, detached; wait for it to serve.
: > "$LOG"
SURFFISH_SSH_TARGET=nas nohup nsh dev --server-only --port "$PORT" --host 127.0.0.1 \
    >> "$LOG" 2>&1 &
i=0
while ! grep -q 'dev server ws://' "$LOG"; do
    i=$((i + 1))
    pgrep -f 'nsh dev --server-only' >/dev/null 2>&1 || {
        echo "run-app: the dev server did not come up — see $LOG:" >&2
        tail -5 "$LOG" >&2
        exit 1
    }
    [ "$i" -lt 120 ] || {
        echo "run-app: the dev server did not come up within 60s — see $LOG" >&2
        exit 1
    }
    sleep 0.5
done

# 5. The host, from the bundle, detached — the argv `nsh run` gives its own
#    dev host, so the app behaves the same either way.
SURFFISH_BRAMBLE_TOUCH_ID="${SURFFISH_BRAMBLE_TOUCH_ID:-1}" \
    SURFFISH_SSH_TARGET=nas nohup "Surffish.app/Contents/MacOS/$EXE" \
    --dev-server "ws://127.0.0.1:$PORT/ws" \
    --name "Surffish NSH Frame" \
    --app-id com.pylotlight.surffish-nsh-frame \
    -ApplePersistenceIgnoreState YES \
    -- >> "$LOG" 2>&1 &
i=0
while ! grep -q 'connected, build' "$LOG"; do
    i=$((i + 1))
    pgrep -f "$EXE" >/dev/null 2>&1 || {
        echo "run-app: the host died — see $LOG:" >&2
        tail -5 "$LOG" >&2
        exit 1
    }
    [ "$i" -lt 60 ] || {
        echo "run-app: the host did not connect within 30s — see $LOG" >&2
        exit 1
    }
    sleep 0.5
done

echo "run-app: Surffish is running — dev server and host attached; log: $LOG"
echo "  dev server: $(pgrep -f 'nsh dev --server-only' | tr '\n' ' ')"
echo "  host:       $(pgrep -f "$EXE" | tr '\n' ' ')"
