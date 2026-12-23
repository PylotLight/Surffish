#!/bin/bash
# Run from anywhere. Local tools and artifacts stay in out/.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
out="$PWD/out"
project="$PWD"
blood="$out/blood/blood"
version=0.0.19
digest=7cbb55dae59d7224e2d1fb1c6a204a4d360105c258f7a8a0e463637ced922128
swift=(xcrun swiftc -swift-version 6 -warnings-as-errors -target arm64-apple-macosx15.4)
bridge=(-D BLOOD out/libfishcore.a)

need_blood() {
    if [[ ! -x "$blood" || "$("$blood" -V)" != "blood $version ("* ]]; then
        echo "Run bash lab.sh bootstrap to provision Blood $version locally." >&2
        exit 1
    fi
}

core() {
    need_blood
    (
        cd core
        "$blood" check
        "$blood" build fishcore --release --emit staticlib --emit-header "$out/FishCore.h" -o "$out/libfishcore.a"
    )
}

shield_headers() {
    xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
        -c window/ShieldRules.m -o out/ShieldRules.o
    xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
        -c window/BrambleKeys.m -o out/BrambleKeys.o
    {
        echo "#import \"$project/window/ShieldRules.h\""
        echo "#import \"$project/window/BrambleKeys.h\""
    } > out/Shield.h
    {
        echo "#import \"$out/FishCore.h\""
        echo "#import \"$project/window/ShieldRules.h\""
        echo "#import \"$project/window/BrambleKeys.h\""
    } > out/FishKitBridge.h
}

bundle() {
    local target="$1"
    local header="$2"
    shift 2
    local dir="$out/$target.app/Contents"
    mkdir -p "$dir/MacOS"
    "${swift[@]}" -O -import-objc-header "$header" "$@" lab/*.swift out/ShieldRules.o \
        out/BrambleKeys.o -framework LocalAuthentication -framework Security \
        -Xlinker -map -Xlinker "$out/$target.map" -o "$dir/MacOS/$target"
    finish_bundle "$target"
}

finish_bundle() {
    local target="$1"
    local dir="$out/$target.app/Contents"
    mkdir -p "$dir/Resources"
    if [[ "$target" != FishStatus ]]; then
        cp "$project/fixtures/page.html" "$dir/Resources/page.html"
        rm -rf "$dir/Resources/test-ext"
        cp -R "$project/fixtures/test-ext" "$dir/Resources/test-ext"
        cp "$project/resources/bramble_unlock.js" "$dir/Resources/bramble_unlock.js"
        cp "$project/resources/adblock-v1.json" "$dir/Resources/adblock-v1.json"
    fi
    if [[ "$target" != FishKitControl && "$target" != FishStatus ]]; then
        mkdir -p "$dir/Resources/Blood"
        cp "$out/blood/"{LICENSE,THIRD-PARTY-NOTICES.md,UNICODE-LICENSE.txt} "$dir/Resources/Blood/"
    fi
    cat > "$dir/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.pylotlight.fishkit.$target</string>
<key>CFBundleName</key><string>$target</string>
<key>CFBundleExecutable</key><string>$target</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>15.4</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
    plutil -lint "$dir/Info.plist"
    codesign --force --sign - "$out/$target.app"
    codesign --verify --strict "$out/$target.app"
    echo "$out/$target.app"
}

case "${1:-}" in
    bootstrap)
        tmp=$(mktemp -d "$out/toolchain.XXXXXX")
        trap 'rm -rf "$tmp"' EXIT
        curl -fLsS --max-time 180 \
            "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-macos-arm64.tar.gz" \
            -o "$tmp/blood.tgz"
        echo "$digest  $tmp/blood.tgz" | shasum -a 256 -c -
        mkdir -p "$out/blood"
        tar -xzf "$tmp/blood.tgz" -C "$out/blood"
        need_blood
        "$blood" -V
        ;;
    doctor)
        uname -m
        xcrun --show-sdk-version
        xcrun swiftc --version
        xcrun --find clang
        bun --version
        command -v bun || echo "Bun missing: fixtures and verify require it."
        need_blood
        "$blood" -V
        ;;
    test)
        core
        "$blood" test
        "${swift[@]}" lab/Model.swift lab/Policy.swift tests/main.swift -o out/check-swift
        out/check-swift
        shield_headers
        "${swift[@]}" -import-objc-header out/FishKitBridge.h "${bridge[@]}" lab/Model.swift lab/Policy.swift tests/main.swift -o out/check-blood
        out/check-blood
        ;;
    build)
        core
        shield_headers
        bundle FishKitLab out/FishKitBridge.h "${bridge[@]}"
        ;;
    control)
        shield_headers
        bundle FishKitControl out/Shield.h
        ;;
    fixtures) bun tools/fixtures.ts ;;
    test-fixtures) bun tools/fixtures.ts --test ;;
    test-blocking)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -c window/ShieldRules.m -o out/ShieldRules.o
        "${swift[@]}" -parse-as-library -import-objc-header window/ShieldRules.h \
            tests/Blocking.swift out/ShieldRules.o -o out/check-blocking
        bun tools/blocking.ts
        ;;
    test-extensions)
        "${swift[@]}" -parse-as-library tests/Extensions.swift -o out/check-extensions
        bun tools/extensions.ts
        ;;
    test-host-extensions)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -c window/BrambleKeys.m -o out/BrambleKeys.o
        "${swift[@]}" -parse-as-library -import-objc-header window/BrambleKeys.h \
            -framework LocalAuthentication -framework Security \
            lab/ExtensionHost.swift tests/HostExtension.swift out/BrambleKeys.o \
            -o out/check-host-extensions
        bun tools/host-extensions.ts
        ;;
    test-window-extensions)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -framework AppKit -framework QuartzCore -framework WebKit \
            -framework LocalAuthentication -framework Security \
            tests/PageExtensions.m window/PageHost.m window/ShieldRules.m \
            window/BrambleKeys.m \
            -o out/check-window-extensions
        # The extension's granted hosts are loopback origins, so boot the
        # fixture server, hand its URL to the probe and stop it afterwards.
        bun tools/fixtures.ts > "$out/page-extensions.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-extensions.log" | head -1 || true)
            if [[ -n $base ]]; then break; fi
            sleep 0.05
        done
        if [[ -z $base ]]; then
            echo "Fixture server did not report a loopback URL" >&2
            kill $server 2>/dev/null || true
            wait $server 2>/dev/null || true
            exit 1
        fi
        status=0
        FISHKIT_EXTENSION_DIR="$project/fixtures/test-ext" out/check-window-extensions "$base" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    stage-extensions) bun tools/stage-extensions.ts ;;
    test-real-extensions)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -c window/ShieldRules.m -o out/ShieldRules.o
        "${swift[@]}" -parse-as-library -import-objc-header window/ShieldRules.h \
            lab/ExtensionHost.swift tests/RealExtensions.swift out/ShieldRules.o -o out/check-real-extensions
        bun tools/real-extensions.ts
        ;;
    test-js)
        bun tools/tsx.ts
        for source in quickjs cutils libregexp libunicode dtoa; do
            xcrun clang -Wall -Werror -std=c11 -O2 -DCONFIG_VERSION='"2025-04-26"' \
                -mmacosx-version-min=15.4 -Ikit/js/vendor \
                -c "kit/js/vendor/$source.c" -o "out/$source.o"
        done
        xcrun clang -Wall -Werror -std=c11 -O2 -mmacosx-version-min=15.4 -Ikit/js \
            -c kit/js/FishJS.c -o out/FishJS.o
        "${swift[@]}" -parse-as-library -import-objc-header kit/js/FishJS.h \
            tests/QuickJS.swift out/quickjs.o out/cutils.o out/libregexp.o out/libunicode.o out/dtoa.o out/FishJS.o \
            -o out/check-js
        out/check-js out/counter.js out/tabnotice.js
        ;;
    test-session)
        xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=15.4 \
            -framework AppKit -framework QuartzCore -framework WebKit \
            -framework LocalAuthentication -framework Security \
            tests/PageSession.m window/PageHost.m window/ShieldRules.m \
            window/BrambleKeys.m \
            -o out/check-session
        out/check-session
        ;;
    test-downloads)
        "${swift[@]}" -parse-as-library lab/Downloads.swift tests/DownloadLedger.swift \
            -o out/check-downloads
        out/check-downloads
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -framework AppKit -framework QuartzCore -framework WebKit \
            -framework LocalAuthentication -framework Security \
            tests/PageDownloads.m window/PageHost.m window/ShieldRules.m \
            window/BrambleKeys.m \
            -o out/check-page-downloads
        # The download URL is a loopback fixture, so boot the fixture
        # server, hand its URL to the probe and stop it afterwards.
        bun tools/fixtures.ts > "$out/page-downloads.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-downloads.log" | head -1 || true)
            if [[ -n $base ]]; then break; fi
            sleep 0.05
        done
        if [[ -z $base ]]; then
            echo "Fixture server did not report a loopback URL" >&2
            kill $server 2>/dev/null || true
            wait $server 2>/dev/null || true
            exit 1
        fi
        status=0
        out/check-page-downloads "$base" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-diagnostics)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -framework AppKit -framework QuartzCore -framework WebKit \
            -framework LocalAuthentication -framework Security \
            tests/PageDiagnostics.m window/PageHost.m window/ShieldRules.m \
            window/BrambleKeys.m \
            -o out/check-page-diagnostics
        # The challenge and capture fixtures are loopback pages, so boot the
        # fixture server, hand its URL to the probe and stop it afterwards.
        bun tools/fixtures.ts > "$out/page-diagnostics.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-diagnostics.log" | head -1 || true)
            if [[ -n $base ]]; then break; fi
            sleep 0.05
        done
        if [[ -z $base ]]; then
            echo "Fixture server did not report a loopback URL" >&2
            kill $server 2>/dev/null || true
            wait $server 2>/dev/null || true
            exit 1
        fi
        status=0
        out/check-page-diagnostics "$base" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-bramble)
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=15.4 \
            -c window/BrambleKeys.m -o out/BrambleKeys.o
        "${swift[@]}" -parse-as-library -import-objc-header window/BrambleKeys.h \
            -framework LocalAuthentication -framework Security \
            lab/ExtensionHost.swift tests/Bramble.swift out/BrambleKeys.o -o out/check-bramble
        out/check-bramble "$project/fixtures"
        ;;
    test-settings)
        "${swift[@]}" -parse-as-library lab/Settings.swift tests/SettingsProbe.swift \
            -o out/check-settings
        out/check-settings
        ;;
    test-stores)
        "${swift[@]}" -parse-as-library tests/Stores.swift -o out/check-stores \
            -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker tests/Stores.plist
        bun tools/stores.ts
        ;;
    audit) bun tools/audit.ts ;;
    budget) bun tools/swift-budget.ts ;;
    report) bun tools/report.ts ;;
    perf) bun tools/perf.ts ;;
    cost) bun tools/cost.ts ;;
    verify)
        # Sequential: test and build share the generated archive and header.
        for step in doctor test test-fixtures test-blocking test-extensions test-host-extensions test-window-extensions test-js test-stores test-session test-downloads test-diagnostics test-bramble test-settings control build window status audit budget cost report; do
            echo "== FishKit: $step =="
            bash "$project/lab.sh" "$step"
        done
        ;;
    window)
        need_blood
        cd window
        "$blood" check
        mkdir -p "$out/FishWindow.app/Contents/MacOS"
        install -m 755 "$project/tools/compiler.sh" "$out/fishkit-cc"
        export BLOOD_CC="$out/fishkit-cc" FISHKIT_LINK_MAP="$out/FishWindow.map" FISHKIT_CC_LOG="$out/FishWindow.cc.log"
        : > "$FISHKIT_CC_LOG"
        "$blood" build --release -o "$out/FishWindow.app/Contents/MacOS/FishWindow"
        finish_bundle FishWindow
        ;;
    status)
        dir="$out/FishStatus.app/Contents"
        mkdir -p "$dir/MacOS"
        "${swift[@]}" -O -parse-as-library examples/status/main.swift lab/Model.swift lab/Policy.swift \
            lab/Settings.swift \
            -Xlinker -map -Xlinker "$out/FishStatus.map" -o "$dir/MacOS/FishStatus"
        finish_bundle FishStatus
        ;;
    inspect)
        for target in FishKitControl FishKitLab FishWindow FishStatus; do
            exe="$out/$target.app/Contents/MacOS/$target"
            file "$exe"
            otool -L "$exe"
            echo "Link map: $out/$target.map"
        done
        nm -gU "$out/libfishcore.a" | grep ' _fish_step$'
        echo "Dependency inventory only; static provenance requires separate review."
        ;;
    *)
        echo "Usage: bash lab.sh {bootstrap|doctor|test|build|control|window|status|inspect|audit|budget|fixtures|test-fixtures|test-blocking|test-extensions|test-host-extensions|test-window-extensions|stage-extensions|test-real-extensions|test-js|test-session|test-downloads|test-diagnostics|test-bramble|test-settings|test-stores|verify|report|perf|cost}" >&2
        exit 2
        ;;
esac
