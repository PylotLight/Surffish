#!/bin/bash
# Run from anywhere. Local tools and artifacts stay in out/.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
out="$PWD/out"
project="$PWD"
blood="$out/blood/blood"
version=0.0.30
digest=302e8fa1c7cdf15822870f8c4577eb7fd1f4796f06beedba6f545f2ac55007ed
swift=(xcrun swiftc -swift-version 6 -warnings-as-errors -target arm64-apple-macosx26.0)
bridge=(-D BLOOD out/libfishcore.a)

need_blood() {
    if [[ ! -x "$blood" || "$("$blood" -V)" != "blood $version ("* ]]; then
        echo "Run bash lab.sh bootstrap to provision Blood $version locally." >&2
        exit 1
    fi
}

# Locked `ui` package root in the user cache. Blood 0.0.28 reads locked
# packages from <cache>/v1/pkgs/<hash>/ (no repo .blood/); native sources
# include its headers as "mac/ui_abi.h" / "mac/ui_types.h", resolved with
# -I here and in tools/compiler.sh (the BLOOD_CC wrapper for blood build).
# Blood prunes idle cache entries and parallel verify can leave an entry
# half-materialised, so when the package or its headers are missing the
# stale entry directory is dropped and `pkg fetch` re-extracts it once.
# Sets $ui_dir; empty when Blood is missing or packages are unfetched.
ui_pkg() {
    ui_dir=""
    [[ -x "$blood" ]] || return 0
    local info hash
    info="$("$blood" pkg info ui --json 2>/dev/null)"
    ui_dir="$(printf '%s' "$info" | sed -n 's/.*"cache_path":"\([^"]*\)".*/\1/p')"
    if [[ -z "$ui_dir" || ! -f "$ui_dir/mac/ui_abi.h" || ! -f "$ui_dir/mac/ui_types.h" ]]; then
        hash="$(printf '%s' "$info" | sed -n 's/.*"hash":"blake3:\([0-9a-f]*\)".*/\1/p')"
        [[ -n "$hash" ]] && rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/blood/v1/pkgs/$hash"
        "$blood" pkg fetch >/dev/null 2>&1 || true
        ui_dir="$("$blood" pkg info ui --json 2>/dev/null | sed -n 's/.*"cache_path":"\([^"]*\)".*/\1/p')"
    fi
}

need_ui_pkg() {
    ui_pkg
    if [[ -z "$ui_dir" || ! -d "$ui_dir" ]]; then
        echo "Run bash lab.sh bootstrap to fetch the locked Blood packages." >&2
        exit 1
    fi
}

# Point BLOOD_CC at the project compiler wrapper (tools/compiler.sh) so
# every lab.sh-driven blood invocation that compiles native sources —
# `blood build` and `blood test` — resolves "mac/ui_abi.h" via
# FISHKIT_UI_PKG. The window target adds FISHKIT_LINK_MAP/FISHKIT_CC_LOG.
blood_cc_setup() {
    install -m 755 "$project/tools/compiler.sh" "$out/fishkit-cc"
    ui_pkg
    export BLOOD_CC="$out/fishkit-cc" FISHKIT_UI_PKG="$ui_dir"
}

# Recompile an output file only when missing or older than any input dependency.
needs_build() {
    local target="$1"
    shift
    [[ ! -e "$target" ]] && return 0
    local dep
    for dep in "$@"; do
        [[ "$dep" -nt "$target" ]] && return 0
    done
    return 1
}

compile_objc() {
    local src="$1"
    local obj="$2"
    shift 2
    # ShieldRules/BrambleKeys build without bootstrap (the control app), so
    # only add the ui include dir when the locked package is fetched.
    ui_pkg
    local inc=()
    [[ -n "$ui_dir" ]] && inc+=("-I$ui_dir")
    if needs_build "$obj" "$src" "$@"; then
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
            ${inc[@]+"${inc[@]}"} -c "$src" -o "$obj"
    fi
}

core() {
    blood_cc_setup
    [[ "${FISHKIT_SKIP_PREBUILD:-0}" == "1" && -f "$out/libfishcore.a" && -f "$out/FishCore.h" ]] && return 0
    need_blood
    if needs_build "$out/libfishcore.a" core/lib.blood core/package.blood || [[ ! -f "$out/FishCore.h" ]]; then
        (
            cd core
            "$blood" check
            "$blood" build fishcore --release --emit staticlib --emit-header "$out/FishCore.h" -o "$out/libfishcore.a"
        )
    fi
}

shield_headers() {
    [[ "${FISHKIT_SKIP_PREBUILD:-0}" == "1" && -f "$out/ShieldRules.o" && -f "$out/BrambleKeys.o" && -f "$out/Shield.h" && -f "$out/FishKitBridge.h" ]] && return 0
    compile_objc window/ShieldRules.m out/ShieldRules.o window/ShieldRules.h
    compile_objc window/BrambleKeys.m out/BrambleKeys.o window/BrambleKeys.h
    if needs_build out/Shield.h window/ShieldRules.h window/BrambleKeys.h; then
        {
            echo "#import \"$project/window/ShieldRules.h\""
            echo "#import \"$project/window/BrambleKeys.h\""
        } > out/Shield.h
    fi
    if needs_build out/FishKitBridge.h out/FishCore.h window/ShieldRules.h window/BrambleKeys.h; then
        {
            echo "#import \"$out/FishCore.h\""
            echo "#import \"$project/window/ShieldRules.h\""
            echo "#import \"$project/window/BrambleKeys.h\""
        } > out/FishKitBridge.h
    fi
}

# The Blood-backed ShieldRules variant delegates the pure shield surface
# (content/host hashes, rule count, default/combined JSON) to fishcore; the
# plain object keeps the Obj-C implementations for the control app. Callers
# pass one of the two to bundle().
shield_blood_obj() {
    [[ "${FISHKIT_SKIP_PREBUILD:-0}" == "1" && -f "$out/ShieldRules-blood.o" ]] && return 0
    if needs_build out/ShieldRules-blood.o window/ShieldRules.m out/FishCore.h; then
        xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
            -D BLOOD -I"$out" -c window/ShieldRules.m -o out/ShieldRules-blood.o
    fi
}

pagehost_obj() {
    shield_headers
    [[ "${FISHKIT_SKIP_PREBUILD:-0}" == "1" && -f "$out/PageHost.o" ]] && return 0
    need_ui_pkg
    compile_objc window/PageHost.m out/PageHost.o window/ShieldRules.h window/BrambleKeys.h window/OmniboxLogic.h window/OmniboxLogic.c "$ui_dir/mac/ui_abi.h"
}

quickjs_objs() {
    [[ "${FISHKIT_SKIP_PREBUILD:-0}" == "1" && -f "$out/FishJS.o" && -f "$out/quickjs.o" ]] && return 0
    local source
    for source in quickjs cutils libregexp libunicode dtoa; do
        if needs_build "out/$source.o" "kit/js/vendor/$source.c"; then
            xcrun clang -Wall -Werror -std=c11 -O2 -DCONFIG_VERSION='"2025-04-26"' \
                -mmacosx-version-min=26.0 -Ikit/js/vendor \
                -c "kit/js/vendor/$source.c" -o "out/$source.o"
        fi
    done
    if needs_build out/FishJS.o kit/js/FishJS.c kit/js/FishJS.h; then
        xcrun clang -Wall -Werror -std=c11 -O2 -mmacosx-version-min=26.0 -Ikit/js \
            -c kit/js/FishJS.c -o out/FishJS.o
    fi
}

# Run named lab.sh steps concurrently (bounded by FISHKIT_JOBS), capturing logs
# and reporting any failure. Compatible with macOS /bin/bash 3.2.
run_parallel() {
    mkdir -p "$out/logs"
    local max_jobs="${FISHKIT_JOBS:-}"
    if [[ -z "$max_jobs" ]]; then
        local ncpu
        ncpu="$(sysctl -n hw.ncpu 2>/dev/null || echo 4)"
        if [[ "$ncpu" -le 4 ]]; then
            max_jobs=2
        elif [[ "$ncpu" -gt 8 ]]; then
            max_jobs=8
        else
            max_jobs="$ncpu"
        fi
    fi
    local failed=0
    local batch_pids=()
    local batch_names=()
    local step i
    for step in "$@"; do
        FISHKIT_SKIP_PREBUILD=1 bash "$project/lab.sh" "$step" > "$out/logs/$step.log" 2>&1 &
        batch_pids+=($!)
        batch_names+=("$step")
        if [[ "${#batch_pids[@]}" -ge "$max_jobs" ]]; then
            for i in "${!batch_pids[@]}"; do
                if ! wait "${batch_pids[$i]}"; then
                    echo "== FAILED: ${batch_names[$i]} ==" >&2
                    cat "$out/logs/${batch_names[$i]}.log" >&2
                    failed=1
                fi
            done
            batch_pids=()
            batch_names=()
        fi
    done
    if [[ "${#batch_pids[@]}" -gt 0 ]]; then
        for i in "${!batch_pids[@]}"; do
            if ! wait "${batch_pids[$i]}"; then
                echo "== FAILED: ${batch_names[$i]} ==" >&2
                cat "$out/logs/${batch_names[$i]}.log" >&2
                failed=1
            fi
        done
    fi
    return "$failed"
}

bundle() {
    local target="$1"
    local header="$2"
    shift 2
    local dir="$out/$target.app/Contents"
    mkdir -p "$dir/MacOS"
    if needs_build "$dir/MacOS/$target" "$header" "$@" lab/*.swift out/BrambleKeys.o; then
        "${swift[@]}" -O -import-objc-header "$header" "$@" lab/*.swift \
            out/BrambleKeys.o -framework LocalAuthentication -framework Security \
            -Xlinker -map -Xlinker "$out/$target.map" -o "$dir/MacOS/$target"
    fi
    finish_bundle "$target"
}

finish_bundle() {
    local target="$1"
    local dir="$out/$target.app/Contents"
    mkdir -p "$dir/Resources"
    if [[ "$target" != FishStatus ]]; then
        if [[ "$target" != Surffish ]]; then
            # Lab hosts keep the fixture page and test extension; the shipping
            # Surffish bundle carries only user-facing resources.
            cp "$project/fixtures/page.html" "$dir/Resources/page.html"
            rm -rf "$dir/Resources/test-ext"
            cp -R "$project/fixtures/test-ext" "$dir/Resources/test-ext"
        fi
        cp "$project/resources/newtab.html" "$dir/Resources/newtab.html"
        cp "$project/resources/tranquil-mountain-lake.webp" "$dir/Resources/tranquil-mountain-lake.webp"
        cp "$project/resources/forest-lake.webp" "$dir/Resources/forest-lake.webp"
        cp "$project/resources/bramble_unlock.js" "$dir/Resources/bramble_unlock.js"
        cp "$project/resources/bramble_touch_id.js" "$dir/Resources/bramble_touch_id.js"
        cp "$project/resources/adblock-v1.json" "$dir/Resources/adblock-v1.json"
        if [[ "$target" == Surffish && -f "$project/resources/icons/Surffish.icns" ]]; then
            cp "$project/resources/icons/Surffish.icns" "$dir/Resources/Surffish.icns"
        fi
    fi
    if [[ "$target" != FishKitControl && "$target" != FishStatus ]]; then
        mkdir -p "$dir/Resources/Blood"
        cp "$out/blood/"{LICENSE,THIRD-PARTY-NOTICES.md,UNICODE-LICENSE.txt} "$dir/Resources/Blood/"
    fi
    local extra_plist=""
    local bundle_id="com.pylotlight.fishkit.$target"
    local bundle_name="$target"
    local app_version="0.1"
    local bundle_version="1"
    if [[ "$target" == Surffish ]]; then
        bundle_id="com.pylotlight.surffish.dev"
        local display_name="Surffish (Dev)"
        local url_types=""
        if [[ -n "${FISHKIT_APP_VERSION:-}" ]]; then
            bundle_id="com.pylotlight.surffish"
            display_name="Surffish"
            bundle_name="Surffish"
            app_version="$FISHKIT_APP_VERSION"
            url_types='<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>Web URL</string><key>CFBundleURLSchemes</key><array><string>http</string><string>https</string></array></dict></array>'
        else
            bundle_name="Surffish (Dev)"
        fi
        if [[ -z "${FISHKIT_APP_VERSION:-}" && -f "$project/../../package.json" ]] && command -v bun >/dev/null 2>&1; then
            app_version="$(bun -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version || "0.1")' "$project/../../package.json" 2>/dev/null || echo "0.1")"
        fi
        if [[ -n "${FISHKIT_BUNDLE_VERSION:-}" ]]; then
            bundle_version="$FISHKIT_BUNDLE_VERSION"
        else
            bundle_version="${app_version%%-*}"
            [[ -n "$bundle_version" ]] || bundle_version="1"
        fi
        extra_plist='<key>CFBundleDisplayName</key><string>'"$display_name"'</string>
<key>CFBundleIconFile</key><string>Surffish</string>
<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>
'"$url_types"'
<key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>HTML document</string><key>CFBundleTypeRole</key><string>Viewer</string><key>LSHandlerRank</key><string>Alternate</string><key>LSItemContentTypes</key><array><string>public.html</string><string>public.xhtml</string></array></dict><dict><key>CFBundleTypeName</key><string>PDF document</string><key>CFBundleTypeRole</key><string>Viewer</string><key>LSHandlerRank</key><string>Alternate</string><key>LSItemContentTypes</key><array><string>com.adobe.pdf</string></array></dict></array>'
    fi
    cat > "$dir/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$bundle_id</string>
<key>CFBundleName</key><string>$bundle_name</string>
<key>CFBundleExecutable</key><string>$target</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$app_version</string>
<key>CFBundleVersion</key><string>$bundle_version</string>
<key>LSMinimumSystemVersion</key><string>26.0</string>
<key>NSHighResolutionCapable</key><true/>
$extra_plist
</dict></plist>
EOF
    plutil -lint "$dir/Info.plist"
    local sign_identity="-"
    if [[ "$target" == Surffish && -n "${FISHKIT_SIGN_IDENTITY:-}" ]]; then
        sign_identity="$FISHKIT_SIGN_IDENTITY"
    fi
    if [[ "$target" == Surffish && -n "${FISHKIT_SIGN_KEYCHAIN:-}" ]]; then
        codesign --force --sign "$sign_identity" --keychain "$FISHKIT_SIGN_KEYCHAIN" "$out/$target.app"
    else
        codesign --force --sign "$sign_identity" "$out/$target.app"
    fi
    codesign --verify --strict "$out/$target.app"
    echo "$out/$target.app"
}

case "${1:-}" in
    bootstrap)
        if [[ "${2:-}" == "--force" || ! -x "$blood" || "$("$blood" -V 2>/dev/null)" != "blood $version ("* ]]; then
            tmp=$(mktemp -d "$out/toolchain.XXXXXX")
            trap 'rm -rf "$tmp"' EXIT
            downloaded=0
            for i in 1 2 3 4 5; do
                if curl -fLsS --max-time 180 \
                    "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-macos-arm64.tar.gz" \
                    -o "$tmp/blood.tgz"; then
                    downloaded=1
                    break
                fi
                echo "Blood download failed (try $i), retrying" >&2
                sleep $((i * 5))
            done
            if [[ "$downloaded" -ne 1 ]]; then
                echo "Failed to download Blood $version after 5 attempts." >&2
                exit 1
            fi
            echo "$digest  $tmp/blood.tgz" | shasum -a 256 -c -
            rm -rf "$out/blood"
            mkdir -p "$out/blood"
            tar -xzf "$tmp/blood.tgz" -C "$out/blood"
            need_blood
        fi
        "$blood" -V
        fetched=0
        for i in 1 2 3; do
            if "$blood" pkg fetch; then
                fetched=1
                break
            fi
            echo "Blood pkg fetch failed (try $i), retrying" >&2
            sleep $((i * 5))
        done
        if [[ "$fetched" -ne 1 ]]; then
            echo "Failed to fetch locked Blood packages after 3 attempts." >&2
            exit 1
        fi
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
        "${swift[@]}" lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift -o out/check-swift
        out/check-swift
        shield_headers
        "${swift[@]}" -import-objc-header out/FishKitBridge.h "${bridge[@]}" lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift -o out/check-blood
        out/check-blood
        ;;
    test-blood)
        core
        "$blood" test
        ;;
    test-swift-reducer)
        core
        shield_headers
        if needs_build out/check-swift lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift; then
            "${swift[@]}" lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift -o out/check-swift
        fi
        out/check-swift
        if needs_build out/check-blood lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift \
            out/FishKitBridge.h out/libfishcore.a; then
            "${swift[@]}" -import-objc-header out/FishKitBridge.h "${bridge[@]}" lab/Model.swift lab/History.swift lab/Session.swift lab/Policy.swift tests/main.swift -o out/check-blood
        fi
        out/check-blood
        ;;
    build)
        core
        shield_headers
        shield_blood_obj
        bundle FishKitLab out/FishKitBridge.h "${bridge[@]}" out/ShieldRules-blood.o
        ;;
    control)
        shield_headers
        bundle FishKitControl out/Shield.h out/ShieldRules.o
        ;;
    fixtures) bun tools/fixtures.ts ;;
    test-fixtures) bun tools/fixtures.ts --test ;;
    test-blocking)
        core
        shield_headers
        shield_blood_obj
        if needs_build out/check-blocking tests/Blocking.swift out/FishKitBridge.h \
            out/ShieldRules-blood.o out/libfishcore.a; then
            "${swift[@]}" -parse-as-library -import-objc-header out/FishKitBridge.h \
                tests/Blocking.swift out/ShieldRules-blood.o "${bridge[@]}" -o out/check-blocking
        fi
        bun tools/blocking.ts
        ;;
    test-extensions)
        if needs_build out/check-extensions tests/Extensions.swift; then
            "${swift[@]}" -parse-as-library tests/Extensions.swift -o out/check-extensions
        fi
        bun tools/extensions.ts
        ;;
    test-host-extensions)
        shield_headers
        if needs_build out/check-host-extensions lab/ExtensionHost.swift tests/HostExtension.swift window/BrambleKeys.h out/BrambleKeys.o; then
            "${swift[@]}" -parse-as-library -import-objc-header window/BrambleKeys.h \
                -framework LocalAuthentication -framework Security \
                lab/ExtensionHost.swift tests/HostExtension.swift out/BrambleKeys.o \
                -o out/check-host-extensions
        fi
        bun tools/host-extensions.ts
        ;;
    test-window-extensions)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-window-extensions tests/PageExtensions.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageExtensions.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-window-extensions
        fi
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
    test-extension-updates)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-extension-updates tests/PageExtensionUpdates.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageExtensionUpdates.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-extension-updates
        fi
        bun tools/extension-updates.ts
        ;;
    stage-extensions) bun tools/stage-extensions.ts ;;
    test-real-extensions)
        shield_headers
        if needs_build out/check-real-extensions lab/ExtensionHost.swift tests/RealExtensions.swift window/ShieldRules.h out/ShieldRules.o; then
            "${swift[@]}" -parse-as-library -import-objc-header window/ShieldRules.h \
                lab/ExtensionHost.swift tests/RealExtensions.swift out/ShieldRules.o -o out/check-real-extensions
        fi
        bun tools/real-extensions.ts
        ;;
    test-js)
        bun tools/tsx.ts
        quickjs_objs
        if needs_build out/check-js tests/QuickJS.swift kit/js/FishJS.h out/FishJS.o out/quickjs.o; then
            "${swift[@]}" -parse-as-library -import-objc-header kit/js/FishJS.h \
                tests/QuickJS.swift out/quickjs.o out/cutils.o out/libregexp.o out/libunicode.o out/dtoa.o out/FishJS.o \
                -o out/check-js
        fi
        out/check-js out/counter.js out/tabnotice.js
        ;;
    test-session)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-session tests/PageSession.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageSession.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-session
        fi
        out/check-session
        ;;
    test-omnibox)
        cc -std=c11 -Wall -Werror -Iwindow window/OmniboxLogic.c tests/OmniboxLogic.c -o out/check-omnibox-logic
        out/check-omnibox-logic
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-omnibox tests/PageOmnibox.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageOmnibox.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-omnibox
        fi
        out/check-page-omnibox "$out/omnibox-suggestions.png" "$out/omnibox-bar.png"
        ;;
    test-sleep)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-sleep tests/PageSleep.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageSleep.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-sleep
        fi
        # The sleep fixture is a loopback page, so boot the fixture server,
        # hand its URL to the probe and stop it afterwards.
        bun tools/fixtures.ts > "$out/page-sleep.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-sleep.log" | head -1 || true)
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
        out/check-page-sleep "$base/sleep" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-wake)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-wake tests/PageWake.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageWake.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-wake
        fi
        bun tools/fixtures.ts > "$out/page-wake.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-wake.log" | head -1 || true)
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
        out/check-page-wake "$base/wake?delay=1200" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-railmask)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-railmask tests/PageRailMask.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageRailMask.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-railmask
        fi
        out/check-page-railmask
        ;;
    test-freshnav)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-freshnav tests/PageFreshNav.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageFreshNav.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-freshnav
        fi
        out/check-page-freshnav --sparse
        bun tools/fixtures.ts > "$out/page-freshnav.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-freshnav.log" | head -1 || true)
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
        out/check-page-freshnav "$base/blank?delay=1200" existing || status=$?
        out/check-page-freshnav "$base/blank?delay=0" existing || status=$?
        out/check-page-freshnav "$base/blank?delay=1200" fresh || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-glance|test-favicons)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-favicons tests/PageFavicons.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageFavicons.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o -o out/check-favicons
        fi
        FISHKIT_SUPPORT_DIR="$(mktemp -d "$out/icons.XXXXXX")" out/check-favicons
        if [[ "$1" == test-favicons ]]; then exit 0; fi
        if needs_build out/check-page-glance tests/PageGlance.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageGlance.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-glance
        fi
        bun tools/fixtures.ts > "$out/page-glance.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'http://127\.0\.0\.1:[0-9]+' "$out/page-glance.log" | head -1 || true)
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
        out/check-page-glance "$base/blank?delay=1200" "$base/promote?run=promote" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-newtab)
        if needs_build out/check-newtab tests/PageNewTab.m; then
            xcrun clang -Wall -Werror -fobjc-arc -mmacosx-version-min=26.0 \
                -framework AppKit -framework WebKit \
                tests/PageNewTab.m -o out/check-newtab
        fi
        out/check-newtab "$project/resources/newtab.html" "$out/newtab-favourites.png"
        ;;
    test-downloads)
        pagehost_obj
        if needs_build out/check-downloads lab/Downloads.swift tests/DownloadLedger.swift; then
            "${swift[@]}" -parse-as-library lab/Downloads.swift tests/DownloadLedger.swift \
                -o out/check-downloads
        fi
        out/check-downloads
        core
        if needs_build out/check-downloads-blood lab/Downloads.swift tests/DownloadLedger.swift \
            out/FishCore.h out/libfishcore.a; then
            "${swift[@]}" -parse-as-library -D BLOOD \
                -import-objc-header out/FishCore.h \
                lab/Downloads.swift tests/DownloadLedger.swift "${bridge[@]}" \
                -o out/check-downloads-blood
        fi
        out/check-downloads-blood
        need_ui_pkg
        if needs_build out/check-page-downloads tests/PageDownloads.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageDownloads.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-downloads
        fi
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
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-diagnostics tests/PageDiagnostics.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageDiagnostics.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-diagnostics
        fi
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
    test-certs)
        pagehost_obj
        need_ui_pkg
        if needs_build out/check-page-certs tests/PageCerts.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o "$ui_dir/mac/ui_types.h"; then
            xcrun clang -Wall -Werror -std=c23 -fobjc-arc -mmacosx-version-min=26.0 \
                -I"$ui_dir" \
                -framework AppKit -framework Network -framework QuartzCore -framework WebKit \
                -framework LocalAuthentication -framework Security \
                tests/PageCerts.m out/PageHost.o out/ShieldRules.o out/BrambleKeys.o \
                -o out/check-page-certs
        fi
        cert_dir="$project/../../scripts/fixtures/certs"
        python3 "$project/tools/cert-fixture.py" "$cert_dir/self-signed.pem" "$cert_dir/self-signed.key" > "$out/page-certs.log" 2>&1 &
        server=$!
        base=""
        for _ in $(seq 1 200); do
            base=$(grep -oE 'https://127\.0\.0\.1:[0-9]+' "$out/page-certs.log" | head -1 || true)
            if [[ -n $base ]]; then break; fi
            sleep 0.05
        done
        if [[ -z $base ]]; then
            echo "Certificate fixture server did not report a loopback URL" >&2
            cat "$out/page-certs.log" >&2 || true
            kill $server 2>/dev/null || true
            wait $server 2>/dev/null || true
            exit 1
        fi
        status=0
        FISHKIT_CERT_PROMPT=deny out/check-page-certs "$base" || status=$?
        kill $server 2>/dev/null || true
        wait $server 2>/dev/null || true
        exit $status
        ;;
    test-bramble)
        shield_headers
        if needs_build out/check-bramble lab/ExtensionHost.swift tests/Bramble.swift window/BrambleKeys.h out/BrambleKeys.o; then
            "${swift[@]}" -parse-as-library -import-objc-header window/BrambleKeys.h \
                -framework LocalAuthentication -framework Security \
                lab/ExtensionHost.swift tests/Bramble.swift out/BrambleKeys.o -o out/check-bramble
        fi
        out/check-bramble "$project/fixtures"
        ;;
    test-settings)
        core
        if needs_build out/check-settings lab/Settings.swift tests/SettingsProbe.swift; then
            "${swift[@]}" -parse-as-library lab/Settings.swift tests/SettingsProbe.swift \
                -o out/check-settings
        fi
        out/check-settings
        if needs_build out/check-settings-blood lab/Settings.swift tests/SettingsProbe.swift \
            out/FishCore.h out/libfishcore.a; then
            "${swift[@]}" -parse-as-library -D BLOOD \
                -import-objc-header out/FishCore.h \
                lab/Settings.swift tests/SettingsProbe.swift "${bridge[@]}" \
                -o out/check-settings-blood
        fi
        out/check-settings-blood
        ;;
    test-stores)
        if needs_build out/check-stores tests/Stores.swift tests/Stores.plist; then
            "${swift[@]}" -parse-as-library tests/Stores.swift -o out/check-stores \
                -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker tests/Stores.plist
        fi
        bun tools/stores.ts
        ;;
    audit) bun tools/audit.ts ;;
    budget) bun tools/swift-budget.ts ;;
    report) bun tools/report.ts ;;
    perf) bun tools/perf.ts ;;
    cost) bun tools/cost.ts ;;
    fast)
        # Blood-first inner dev loop: incremental builds, parallel headless
        # PageHost probes, Surffish build only, zero GUI windows launched.
        echo "== FishKit fast: prebuild + Blood tests =="
        core
        pagehost_obj
        "$blood" test
        echo "== FishKit fast: parallel probes + Surffish build =="
        run_parallel test-fixtures test-session test-omnibox test-sleep test-wake test-railmask test-freshnav test-glance test-newtab test-downloads test-diagnostics test-certs test-window-extensions window
        echo "== FishKit fast: green =="
        ;;
    verify)
        # Prebuild shared objects once, then fan out headless probes and app
        # builds in parallel. P02 `cost` launches 12 GUI windows and stays
        # opt-in (`bash lab.sh cost` or `FISHKIT_VERIFY_COST=1 bash lab.sh verify`)
        # so normal verification never steals focus on an active Mac.
        echo "== FishKit verify: doctor + prebuild =="
        bash "$project/lab.sh" doctor
        core
        pagehost_obj
        quickjs_objs
        if [[ "${FISHKIT_HEADLESS_VM:-0}" == "1" ]]; then
            echo "== FishKit verify: core headless probes + Blood tests (18) =="
            run_parallel \
                test-blood test-swift-reducer test-fixtures test-blocking \
                test-js test-session test-omnibox test-sleep test-wake test-railmask test-freshnav test-glance test-newtab test-downloads test-diagnostics test-certs \
                test-bramble test-settings
            echo "== FishKit verify: serial WebKit extension/store probes (5, best-effort on headless VM) =="
            for vm_probe in test-extensions test-host-extensions test-window-extensions test-extension-updates test-stores; do
                if ! FISHKIT_SKIP_PREBUILD=1 bash "$project/lab.sh" "$vm_probe" > "$out/logs/$vm_probe.log" 2>&1; then
                    echo "::warning::FishKit headless VM probe $vm_probe failed (requires Aqua session on macOS 26 VMs); see log below"
                    cat "$out/logs/$vm_probe.log"
                else
                    echo "ok: $vm_probe"
                fi
            done
        else
            echo "== FishKit verify: parallel headless probes + Blood tests (23) =="
            run_parallel \
                test-blood test-stores test-blocking test-window-extensions test-extension-updates \
                test-downloads test-extensions test-host-extensions test-swift-reducer \
                test-session test-omnibox test-sleep test-wake test-railmask test-freshnav test-glance test-newtab test-diagnostics test-certs test-bramble test-settings \
                test-fixtures test-js
        fi
        cat "$out/logs/test-blood.log"
        echo "== FishKit verify: parallel app builds (4) =="
        run_parallel control build window status
        echo "== FishKit verify: audit + budget + report =="
        bash "$project/lab.sh" audit
        bash "$project/lab.sh" budget
        if [[ "${FISHKIT_VERIFY_COST:-0}" == "1" ]]; then
            bash "$project/lab.sh" cost
        fi
        bash "$project/lab.sh" report
        ;;
    window)
        need_blood
        need_ui_pkg
        if needs_build "$out/Surffish.app/Contents/MacOS/Surffish" \
            window/*.blood window/*.m window/*.h kit/core/*.blood kit/ui/*.blood tools/compiler.sh; then
            cd window
            "$blood" check
            rm -rf "$out/FishWindow.app" "$out/FishWindow" "$out/FishWindow.map" "$out/FishWindow.cc.log"
            mkdir -p "$out/Surffish.app/Contents/MacOS"
            blood_cc_setup
            export FISHKIT_LINK_MAP="$out/Surffish.map" FISHKIT_CC_LOG="$out/Surffish.cc.log"
            : > "$FISHKIT_CC_LOG"
            "$blood" build --release -o "$out/Surffish.app/Contents/MacOS/Surffish"
        fi
        finish_bundle Surffish
        ;;
    cli)
        need_blood
        cd cli
        "$blood" check
        "$blood" build --release -o "$out/fishkit"
        echo "$out/fishkit"
        ;;
    status)
        dir="$out/FishStatus.app/Contents"
        mkdir -p "$dir/MacOS"
        if needs_build "$dir/MacOS/FishStatus" examples/status/main.swift lab/Model.swift lab/Policy.swift lab/Settings.swift; then
            "${swift[@]}" -O -parse-as-library examples/status/main.swift lab/Model.swift lab/Policy.swift \
                lab/Settings.swift \
                -Xlinker -map -Xlinker "$out/FishStatus.map" -o "$dir/MacOS/FishStatus"
        fi
        finish_bundle FishStatus
        ;;
    inspect)
        for target in FishKitControl FishKitLab Surffish FishStatus; do
            exe="$out/$target.app/Contents/MacOS/$target"
            file "$exe"
            otool -L "$exe"
            echo "Link map: $out/$target.map"
        done
        nm -gU "$out/libfishcore.a" | grep ' _fish_step$'
        echo "Dependency inventory only; static provenance requires separate review."
        ;;
    *)
        echo "Usage: bash lab.sh {bootstrap|doctor|fast|test|build|control|window|status|inspect|audit|budget|fixtures|test-fixtures|test-blocking|test-extensions|test-host-extensions|test-window-extensions|test-extension-updates|stage-extensions|test-real-extensions|test-js|test-session|test-omnibox|test-sleep|test-wake|test-railmask|test-freshnav|test-glance|test-newtab|test-downloads|test-diagnostics|test-certs|test-bramble|test-settings|test-stores|verify|report|perf|cost}" >&2
        exit 2
        ;;
esac
