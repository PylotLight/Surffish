# Rewrite comparison — Electron → NSH → Blood

A three-way review of Surffish's implementations: the **Electron product**
(the feature reservoir, archived at v0.2.7), the **NSH PoC** (the second
rewrite, `poc/nsh/`), and the **Blood rewrite** (the third rewrite and
current product, `poc/fishkit/`, shipping as v0.3.0-beta.x). It carries the
large feature checklist (122+ rows, the same area backbone as
[`poc/nsh/CHECKLIST.md`](../poc/nsh/CHECKLIST.md) that
[`MIGRATION.md`](../poc/fishkit/MIGRATION.md) maps), a full performance
comparison (disk, startup, memory, CPU, processes), the optimisation log,
and the untuned list.

Written 2026-12-25 from a full-repo pass plus fresh measurements on one
machine:

> MacBook Pro, Apple M5 Pro (18 cores, 48 GB), macOS 27.3.1 (26C91).
> Blood builds: `poc/fishkit` at `b1ec7ef` plus the uncommitted downloads-UI
> batch, all three hosts built 21:31 (`lab.sh perf`, `lab.sh cost`, 5
> launches each, medians). Electron: `src/` rebuilt with `bun run build` and
> benched with `bun run build` + one full `scripts/perf/bench.cjs` suite
> launch (the multi-run harness needed the new `PERF_TIMEOUT_MS` and
> occlusion caps described in §4.8). NSH: recorded figures from
> `CHECKLIST.md`/`FEATURES.md` (last synced 2026-12-21/22) plus a fresh live
> footprint sample taken here.
> Caveats in [§4.8](#48-methodology-and-caveats).

Legend for every matrix: **✅** shipped · **◐** partial · **☐** absent ·
**⊘** not applicable by design (a native alternative exists or the mechanism
cannot exist on this engine) · **?** unverified.

---

## 1. Timeline and rationale

| When         | Event                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-10-09   | Repo starts ("Fish SOCKS Browser sample" → Sockfish → Surffish). Electron + Chromium + React 19.                                                                                                                                                                                                                                                                                                                                                       |
| Oct–Dec 2026 | Electron product grows to v0.2.7: 721 commits, ~613 files / ~180k lines of TS/TSX, ~52 smoke scripts, a 62-metric CI perf harness. The feature reservoir.                                                                                                                                                                                                                                                                                              |
| Nov 2026     | Side spike `poc/native-webkit-app` ("Surffish Native", Swift/AppKit/WebKit/Network.framework, 885 commits, not an ancestor of `main`) — proves a native WebKit browser is viable and informs both rewrites.                                                                                                                                                                                                                                            |
| 2026-12-19   | Electron v0.2.7 archived to `electron-archive`; `src/` stays in-tree as the reservoir and smoke-test harness.                                                                                                                                                                                                                                                                                                                                          |
| 2026-12-20   | **Rewrite 2 — NSH PoC** lands on `main` (`poc/nsh/`, branch `poc/nsh-app`, an ancestor of `main`): NSH 0.10.1 runtime, TSX→native AppKit views, QuickJS-bytecode AOT, Rust `nshm` native half. "A frame and a shell, not a clone": pure logic ported module-by-module from `src/shared`, native halves re-implemented on WebKit primitives. Extension + SSH-proxy workstreams merge the same night; the PoC keeps growing on its branch to 2026-12-23. |
| 2026-12-23   | **Rewrite 3 — Blood** (`poc/fishkit/`, branched from `poc/nsh-app` at `2d84275`): feasibility lab first (probes F0–F20, three hosts: Blood-owned Surffish, Swift+Blood FishKitLab, Swift-only FishKitControl), zero first-party Rust, `lab.sh verify` as the gate.                                                                                                                                                                                     |
| 2026-12-24   | F2 host decision: **Blood-owned Surffish is the primary route**, FishKitLab the fallback. v0.3.0-beta.1 replaces Electron on `main`.                                                                                                                                                                                                                                                                                                                   |
| 2026-12-25   | v0.3.0-beta.6: six betas deep — passkeys/WebAuthn, Web Inspector, ranked omnibox autocomplete, favicon cache, pinned-tab deck, Bramble Touch ID for CWS/AMO installs, settings+quit in the sidebar footer, downloads UI in flight (uncommitted).                                                                                                                                                                                                       |

### Gate decisions (from [`MIGRATION.md`](../poc/fishkit/MIGRATION.md))

| Gate                 | Decision                                              | Evidence / caveat                                                                                                                                                      |
| -------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blood UI             | **Adopted as primary route** with FishKitLab fallback | F2 host decision; unpatched Metal window, native WebKit siblings, shared reducer. Real-window R/W checks remain open.                                                  |
| WebKit compatibility | **Viable with recorded limits**                       | Content rules A01–A03, owned extensions X01–X04, pinned packages X05–X09; DNR/webRequest parity, extension WebAuthn and process crashes need per-case evidence.        |
| Rust removal         | **Met for the probes**                                | No project Rust, Cargo step or Rust symbols; clean replay and per-target audits pass.                                                                                  |
| TSX / QuickJS reuse  | **Keep optional; bridge measured**                    | J01–J02 closed headlessly: pinned QuickJS bridge (14.7 µs vs 0.1 µs per dispatch vs a hand-written mirror) plus a real `TabInterstitial` port. No app target links it. |
| Browser replacement  | **Keep NSH/Electron until gates close**               | FishKit is a feasibility foundation, not yet a full replacement — the NSH CHECKLIST is the product backlog.                                                            |

---

## 2. Stack anatomy

|                  | **Electron (v0.2.7)**                                                                                                  | **NSH PoC**                                                                                                        | **Blood (v0.3.0-beta.6)**                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App language     | TypeScript/TSX, React 19.3                                                                                             | TSX on NSH signals (SolidJS-style), 83 signals / ~80 `surffish.*` keys                                             | Blood (zero-`unsafe` systems language) + Objective-C adapter + Swift lab hosts                                                                                                                   |
| Chrome renderer  | Chromium (native `BaseWindow` view tree + 3 React renderer surfaces)                                                   | NSH JSX runtime → native AppKit views (`nsh-platform-macos`)                                                       | Blood `ui.Window` drawn in Metal (Liquid Glass), native siblings for WebKit                                                                                                                      |
| Web engine       | Chromium 160 (V8 16, Node 26) via Electron 46.0.0-beta.6                                                               | System WebKit (macOS 27.3.1 here)                                                                                  | System WebKit (same)                                                                                                                                                                             |
| App-layer JS     | V8 in renderer processes                                                                                               | QuickJS (LLRT-pinned runtime), `nsh build` → AOT bytecode (`bundle.nshc` 2.96 MB)                                  | None in the shipped app; optional QuickJS bridge measured and left unlinked                                                                                                                      |
| Native boundary  | Electron/Node APIs + 3 native addons (`mac-trackpad-swipe.mm`, `google-sign-in`, `webkit-login` Swift helpers)         | Rust `nshm` crate statically compiled into the host (objc2, `msg_send!`, tokio)                                    | ObjC adapter `window/PageHost.m` (9,467 lines) + Blood C-ABI FFI; Swift only in lab hosts                                                                                                        |
| Process model    | Chromium multi-process: browser + GPU + per-site renderers + utility processes (adblock compiler, local AI)            | One AppKit process hosting `WKWebView`s; WebKit XPC helpers                                                        | One app process; WebKit-managed content/network/GPU processes; no background server                                                                                                              |
| Storage          | SQLite `surffish.db` (`node:sqlite`, WAL, migrations, uuidv7, tombstones + change-log trigger for sync) + JSON mirrors | NSH `Storage` (`surffish.*` keys) + `storage.json`/`storage.log` journal                                           | Versioned JSON files in `~/Library/Application Support/Surffish` (+ `Surffish-Dev`), NSUserDefaults sessions; SQLite deliberately deferred                                                       |
| Extensions       | Chromium `WebContents` + DNR shim over one `webRequest` hook + service-worker preload                                  | `WKWebExtensionController` + Rust delegate (`macos/extensions.rs` 974 lines)                                       | `WKWebExtensionController` in Blood state + ObjC registry (`PageHost.m`), store installs, CRX2/CRX3 unpack                                                                                       |
| Ad blocking      | Ghostery adblocker in a `utilityProcess` compiler; 5 lists; scriptlets; cosmetic; stats                                | Curated `WKContentRuleList` (`adblock.json` 21 rules) + subscriptions (6 h refresh, `$`-option folding)            | Pure-Blood EasyList/uBO-syntax parser: six uAssets lists fetched + compiled into content-hash-versioned shards (cached), curated `adblock-v1.json` floor, YouTube scriptlet, per-site exceptions |
| Proxy/SSH        | `ssh2` built-in engine **and** system OpenSSH engine; shared SOCKS helper port; kill switch                            | Rust `ssh_proxy` supervising system OpenSSH; one SOCKS5 listener; kill-switch state machine                        | Pure-Blood `proxy.blood` config + ObjC broker: `/usr/bin/ssh` supervisor, shared SOCKS5 port 1088, RFC 1928 direct fallback, fail-closed kill switch, auto-reconnect with backoff                |
| Packaging        | electron-builder zip, ~121 MB compressed / ~284 MB installed; macOS 13+; signed, (cask + npx launcher)                 | `nsh package` → ~23 MB app (23.6 MB stripped LTO binary + bytecode); dev bundle symlinks the debug host; macOS 14+ | `dist:mac` → 5.1 MB zip / 6.3 MB app / 2.65 MB binary, 18 system libraries, 190 Blood objects, ad-hoc signed, not notarised; macOS 15.4+ arm64 only                                              |
| Tests            | 141 test files / 1,245 `bun test` cases + ~52 Electron smoke scripts + 62-metric CI perf harness                       | `nsh test` 145/145 + `cargo test` 29/29 + 13 real-host fixture tests (Soak, Visual, StoreUblock…); no perf harness | 95+ Blood tests (incl. model-checking harness), 13 headless probes, `lab.sh verify` (22 steps: builds, audit, Swift budget, report) + root 1,245                                                 |
| First-party Rust | — (native addons are ObjC/Swift)                                                                                       | 9,068 lines                                                                                                        | **Zero** (enforced by `lab.sh budget` + audit)                                                                                                                                                   |

### Codebase size (measured 2026-12-25)

| Stack    |                                                                                                                                                                                                      Production |                                                             Tests |                                                                       Tools/fixtures |  Total |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | ----------------------------------------------------------------: | -----------------------------------------------------------------------------------: | -----: |
| Electron |                                                                                                                 ~180k lines TS/TSX in 613 files (main 87,436 · shared 56,876 · renderer 34,288 · preload 1,856) |                                                    141 test files |                                                   ~52 smoke scripts + `scripts/perf` | ~180k+ |
| NSH      |                                                                                                                            ~22.7k lines TSX (`App.tsx` 8,179 post-split + 11 `src/` modules) + 9,068 lines Rust |                 3,459 lines (~105 frame tests) + 15 fixture tests |                               `serve-fixtures.ts`, `get-bramble.ts`, `app-bundle.sh` |  ~35k+ |
| Blood    | 11,614 lines Blood (`kit/core` 13 modules, `kit/ui` 6 modules, `window/main.blood`, `cli`) + 11,231 lines ObjC (`PageHost.m` 9,467, `BrambleKeys.m`, `ShieldRules.m`) + 2,287 lines Swift (lab hosts, examples) | Blood tests inside `kit/*/`*_tests.blood + `tests/Page*.m` probes | `tools/*.ts` 2,388 lines (all Bun, zero Python since F11) + `resources/` 1,719 lines |   ~29k |

The NSH PoC executed its planned split: `App.tsx` went from 21,162 lines /
563 declarations to an 8,179-line composition root over `types ← util ←
state ← helpers ← components ← newtab/settings ← App`
([`DESIGN-app-split.md`](../poc/nsh/DESIGN-app-split.md)).

---

## 3. The large feature checklist

Area backbone = NSH CHECKLIST §§1–15 (the canonical area list; MIGRATION.md
maps the same backbone for Blood). Electron column: shipped behaviour in
v0.2.7 (`src/` inventory). NSH column: CHECKLIST/FEATURES statuses at last
sync (99 ✅ / 12 ◐ / 4 ☐ / 4 ? / 3 ⊘ over 122 rows). Blood column: `main`
today (beta.6 + the uncommitted downloads batch), from RESULTS.md, the kit
modules and `window/main.blood`.

### §1 Window, frame & chrome

| Feature                                         |                   Electron                    |                                        NSH                                         |                                                        Blood                                                        | Notes                                                   |
| ----------------------------------------------- | :-------------------------------------------: | :--------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------: | ------------------------------------------------------- |
| Native window, traffic lights, hidden title     |                      ✅                       |                                         ✅                                         |                                                         ✅                                                          | Blood: `ui.Window` + native shell, `blood_ui_set_glass` |
| Liquid Glass / vibrancy materials               |          ✅ (NSVisualEffect chrome)           |         ✅ (glassSurface/chromeSurface; opaque under Reduce Transparency)          |         ✅ (Metal-drawn; Auto/Frost/Solid cycle; macOS 26 glass, older vibrancy; Reduce Transparency wins)          | Blood cycles materials in-app                           |
| One 37–44 pt toolbar, mounted address field     |                      ✅                       |                            ✅ (37 pt, expands on focus)                            |                                ✅ (44 pt top bar, native nav cluster + address box)                                 |                                                         |
| Sidebar: hover reveal, pin, resize, card chrome | ✅ (reveal guard, backdrop, fly-morph motion) |         ✅ (380 ms slide, `railProgress` signal; persisted widths 252 pt)          |               ✅ (hover peek, pin, edge resize, 120 Hz zero-reflow animation, wide/compact/standard)                | Blood: `fish_set_insets` animation fast-path            |
| Right shelf (inspector panels)                  |  ✅ (native card chrome, AI/Bramble panels)   | ✅ (7 segments: ai/notes/bookmarks/history/downloads/reading/feeds; hover pop-out) |                                  ✅ (Tools/Proxy/Library/Downloads(WIP)/Settings)                                   |                                                         |
| Pinned tab strip / collapsed deck               |                      ✅                       |                            ✅ (icon cluster, `+N` chip)                            |                       ✅ (icon strip, Cmd+drag reorder, collapsed deck with 2×2 grid + `+N`)                        |                                                         |
| Command palette (⌘K)                            |         ✅ (commands, tabs, keywords)         |                                         ✅                                         |                                                         ✅                                                          |                                                         |
| Context menus (tab, link, page, extension)      |           ✅ (templated per target)           |                     ✅ (grouped like the product; shelf menus)                     | ✅ (native tab menu via PageHost: copy/bookmark/reading-list/pin/duplicate/reload/sleep/move-to-space/close-others) |                                                         |
| Toolbar customisation (drag, hide, reset)       |                      ✅                       |            ✅ (5 near-miss buttons; pointer drag not headless-testable)            |                                                          ☐                                                          |                                                         |
| Multi-window browser                            |             ✅ (per-window scope)             |              ☐ (single window; mini windows are extra native windows)              |                                       ◐ (extension popout/popup windows only)                                       |                                                         |
| Native fullscreen                               |                      ✅                       |    ◐ (system handles window fullscreen; page `pageExpanded` theater polling ✅)    |                     ◐ (fullscreenState KVO observation + mirrors; window fullscreen via system)                     |                                                         |
| Window edge resize (right/bottom)               |                      ✅                       |                                    ✅ (AppKit)                                     |                                       ✅ (6 pt local monitors; MVP polish 2)                                        |                                                         |
| Top-bar double-click zoom/minimise              |                      ✅                       |                                         ?                                          |                                       ✅ (honours `AppleActionOnDoubleClick`)                                       |                                                         |
| DOM/FLIP sidebar morph + backdrop blur          |                      ✅                       |                        ⊘ (native glass is the alternative)                         |                                                      ⊘ (same)                                                       |                                                         |
| Menu bar (File/Edit/View/…)                     |                      ✅                       |                        ✅ (7 menus, stable spec projection)                        |               ◐ (Browser menu with Close Tab/Reopen/Settings/Quit/Web Inspector; no full 7-menu spec)               |                                                         |

### §2 Dragging

| Feature                                          |               Electron                |                                        NSH                                         |                      Blood                       | Notes                             |
| ------------------------------------------------ | :-----------------------------------: | :--------------------------------------------------------------------------------: | :----------------------------------------------: | --------------------------------- |
| Drag anywhere on the frame; fields keep presses  |                  ✅                   |                          ✅ (windowDrag; 59+ press tests)                          | ✅ (native drag band; `mouseExited` EV_MOVE fix) |                                   |
| Two-finger trackpad swipe (back/forward, spaces) | ✅ (native addon + intent thresholds) | ◐ (scroll monitor + Electron thresholds, edge hint; physical-trackpad verify only) |                        ☐                         | Electron: `mac-trackpad-swipe.mm` |

### §3 Tabs

| Feature                                                         |                             Electron                             |                                      NSH                                       |                                                          Blood                                                           | Notes                                           |
| --------------------------------------------------------------- | :--------------------------------------------------------------: | :----------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------------: | ----------------------------------------------- |
| Ordered tab collection, bounded model                           |                     ✅ (unbounded + archive)                     |                             ✅ (frame-side model)                              |                  ✅ (capacity-8 ordered collection, `Move` by index, model-checker-proven on both ABIs)                  | Blood F0.5/F10                                  |
| Open/close/select/reorder                                       |                          ✅ (drag sort)                          |                   ✅ (drag reorder, pinned/unpinned groups)                    |                           ✅ (chevrons, Cmd+drag pins, `open_background` for Cmd/middle-click)                           |                                                 |
| Duplicate / reopen closed                                       |                                ✅                                |                               ✅ (bounded stack)                               |                                                 ✅ (Duplicate Tab, ⌘⇧T)                                                  |                                                 |
| Tab overview grid + tabs-only palette                           |                          ✅ (⇧⌘\, ⇧⌘A)                           |                                    ✅ (⌘⇧A)                                    |                                                            ☐                                                             |                                                 |
| Tab groups (named, coloured, multi-select)                      |                                ✅                                |                                       ✅                                       |                                                            ☐                                                             |                                                 |
| Spaces (tab sets; per-space cookies/proxy)                      |                  ✅ (⌃1–⌃9, own cookies+proxy)                   |                     ✅ (⌘1–9, per-space selection restore)                     |                      ◐ (Home/Work/Play move-to-space + space bar; per-space cookies/proxy not yet)                       |                                                 |
| Split view (panes, divider, swap, pop-out)                      |                                ✅                                |                  ✅ (ratio 0.25–0.75, find steps both panes)                   |                                                            ☐                                                             |                                                 |
| Mini windows (pop out, dock, tuck, throw, peek, grouping, tray) | ✅ (the biggest family: NSPanel, 6 max, momentum, menu-bar mode) |    ✅ (pop out/return, opacity; no system-wide shortcut/tray — no NSH API)     |                                                            ☐                                                             |                                                 |
| Tab sleep / auto-archive                                        |  ✅ (sleep 1–60 min, archive restorable, memory saver, prewake)  | ✅ (sleep 5/15/30/60 min; archive manual + idle policy 12 h/24 h/7 d, 500 cap) | ✅ (auto-sleep Off/1/3/5/15 min, snapshot + `interactionState` restore, audio/fullscreen/pinned guards, wake cross-fade) | Blood: instant-wake sleep (polish 6); archive ☐ |
| Wake snapshots                                                  |      ✅ (JPEG cross-fade; disk-persisted, 48 MB/7-day cap)       |     ✅ (scroll+form restore; PNG "last picture" bitmap, session-persisted)     |                               ◐ (≤1280 px snapshot, LRU 24, in-memory; cross-fade overlay)                               | Disk persistence for Blood: ☐                   |
| Private tabs/windows                                            |                     ✅ (in-memory partition)                     |                       ✅ (per-tab non-persistent store)                        |         ✅ (full Private View: ephemeral store wipe, purple identity, ⌘⇧N, excluded from history/session/reopen)         |                                                 |
| Per-tab volume/mute                                             |                 ✅ (GainNode, per-origin memory)                 |     ✅ (volume wrapper script, per-origin persist cap 200; mute indicator)     |                               ◐ (audio detection + playing badges/rings; per-tab volume ☐)                               |                                                 |
| Audio indicator                                                 |                                ✅                                |                         ✅ (♪ polled `playbackState`)                          |                  ✅ (accurate: playing state + JS audit of unmuted/visible media; 2 s poll + immediate)                  | Blood polish 7–8                                |
| Crash detection & recovery                                      |             ✅ (guard, interstitial, reload budget)              |      ✅ (recovery surface; no WebKit reason code; auto-reload cap 2/min)       |                                ◐ (last-known-state kept on crash; interstitial/budget ☐)                                 |                                                 |
| Session restore (lazy, restorable)                              |   ✅ (only on-screen tabs get WebContents; disk wake pictures)   |                 ✅ (regular tabs, selection, private excluded)                 |                     ✅ (v2 snapshots per profile, pre-layout URL queuing, NSUserDefaults migration)                      |                                                 |
| Tab interstitials (crash/hang/HTTPS fallback)                   |                                ✅                                |                          ◐ (navigation recovery page)                          |                                                            ☐                                                             |                                                 |

### §4 Omnibox & search

| Feature                                                 |                    Electron                    |                                  NSH                                  |                                                       Blood                                                       | Notes |
| ------------------------------------------------------- | :--------------------------------------------: | :-------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------: | ----- |
| URL-vs-search routing, schemes, ⌘L                      |         ✅ (full navigation taxonomy)          |                                  ✅                                   |                           ✅ (`resolve_omnibox`; rejects file:/javascript:/data:/blob:)                           |       |
| Ranked autocomplete (tabs/bookmarks/history/search)     |                ✅ (local-only)                 |                   ✅ (kind glyphs + keyboard flow)                    | ✅ (beta.2: Switch-to-Tab, bookmarks, history, inline top-host completion, dark-glass popover, ↑/↓/Tab/Enter/Esc) |       |
| Search engines + keywords/bangs (`yt lofi`, `lofi !yt`) |               ✅ (configurable)                |               ✅ (`%s` templates, validated add/remove)               |      ✅ (anywhere bangs + known keywords in `omnibox.blood`; engines DDG/Google/Brave/Kagi/GitHub/HN/Music)       |       |
| History store + search UI                               |    ✅ (SQLite, ⌘Y, back/forward hold menus)    |        ✅ (record, search/clear, per-host grouping, retention)        |                    ◐ (bounded store, 10 s debounced flush, omnibox suggestions; history UI ☐)                     |       |
| Preconnect                                              | ✅ (keystroke/hover dwell, session.preconnect) | ✅ (NSURLSession socket warm, 150 ms debounce, 10 s cooldown, toggle) |                                                         ☐                                                         |       |
| Omnibox prerender                                       |       ✅ (hidden view promoted on Enter)       |                        ◐ (New Tab pages only)                         |                                                         ☐                                                         |       |
| Clean-link copy                                         |                       ✅                       |                                  ✅                                   |                                               ✅ (Copy Clean Link)                                                |       |
| HTTPS-only mode                                         |                       ✅                       |              ✅ (upgrade, exemptions, per-host continue)              |                                               ✅ (settings toggle)                                                |       |
| External-protocol routing                               |            ✅ (typed vs page rules)            |                 ✅ (mailto/tel/… + ask-once schemes)                  |                             ◐ (safe-external-scheme policy in `omnibox.blood`; UI ☐)                              |       |
| Cloudflare challenge                                    |                       ✅                       |          ◐ (opt-in round-host rewrite; no sub-resource hook)          |                                                         ☐                                                         |       |
| Page translation                                        |          ✅ (Google keyless endpoint)          |                  ✅ (translate URL flow + selection)                  |                                                         ☐                                                         |       |

### §5 New Tab

| Feature                              |                        Electron                         |                                                                        NSH                                                                        |                                                        Blood                                                         | Notes |
| ------------------------------------ | :-----------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------: | ----- |
| New Tab page                         | ✅ (photo feed, clock, quick links, weather, customize) | ✅ (CC0 photos by wall-clock slot + Commons discovery, world clocks, weather 4-day, 3 providers, full customize panel — `newtab.tsx` 2,025 lines) | ◐ (`newtab.html`: persisted pinned sites, monogram + lazy favicons, add/remove, wallpaper + dim prefs, private hero) |       |
| Persisted pinned sites / quick links |               ✅ (pinned + most visited)                |                                                 ✅ (Pinned + Most visited groups, ranked, dedup)                                                  |                   ✅ (`NewTabPinsStore`, max 12, "Pin to New Tab" menu item, origin-gated bridge)                    |       |
| Clock / weather / photos             |                           ✅                            |                                                                        ✅                                                                         |                                                          ☐                                                           |       |

### §6 Settings

| Feature                            |             Electron             |                                     NSH                                     |                                                         Blood                                                         | Notes         |
| ---------------------------------- | :------------------------------: | :-------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------------------------: | ------------- |
| Settings UI                        |       ✅ (full, sectioned)       | ✅ (grouped sidebar, search filters every row — `settings.tsx` 5,492 lines) | ✅ (General/Privacy & Shield/Connection & SSH/Extensions & Bramble/Appearance/Browsing/Library/Tools/Shortcuts/About) |               |
| Versioned store + migration/import | ✅ (preferences + `surffish.db`) |       ◐ (persist/hydrate convention; imports Electron `surffish.db`)        |        ✅ (F17: schema gate, NSH storage+log-journal import, legacy coercion; FishWindow-side import deferred)        |               |
| Clear browsing data (time-ranged)  |                ✅                |                        ✅ (hour/day/week/month/all)                         |                                    ◐ (clear test site data; production clear UI ☐)                                    |               |
| Default browser row                |                ✅                |                     ✅ (LaunchServices + Make default)                      |                                                           ☐                                                           |               |
| Per-site settings & permissions    | ✅ (site switches, quick panel)  |   ✅ (camera/mic decision bar, notifications, location via system prompt)   |                         ◐ (media/cert/geolocation prompts answered + counted; settings UI ☐)                          | Blood F15/F20 |
| Spellcheck toggle                  |                ✅                |                 ☐ (no WKWebView API in objc2-web-kit 0.3.2)                 |                                          ☐ (WebKit default spelling applies)                                          |               |

### §7 Storage, session & trust

| Feature                                                    |                       Electron                       |                              NSH                               |                                                       Blood                                                       | Notes                                            |
| ---------------------------------------------------------- | :--------------------------------------------------: | :------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------: | ------------------------------------------------ |
| SQLite with sync groundwork                                | ✅ (WAL, migrations, tombstones, change-log trigger) |         ◐ (`/usr/bin/sqlite3 -json` for imports only)          | ☐ (versioned JSON; "defer SQLite until history or a second workload needs queries" — history now exists, revisit) |                                                  |
| Bookmarks: manager, bar, star                              |            ✅ (⌥⌘B manager, ⇧⌘B bar, ⌘D)             |           ✅ (bar, folders, pin, right-click popups)           |              ◐ (toggle/add/remove actions, Library panel rows, `BookmarksHtml`; manager UI + bar ☐)               |                                                  |
| Bookmark import: Chrome/Brave/Edge/Arc/Firefox/Safari/HTML |                   ✅ (all sources)                   |          ✅ (all sources, preview + merge semantics)           |                                           ◐ (Netscape HTML import only)                                           |                                                  |
| Reading list                                               |                ✅ (⇧⌘L, unread count)                |                  ✅ (shelf panel, read state)                  |                                         ◐ (add/toggle-done actions; UI ☐)                                         |                                                  |
| Browser import (other browsers)                            |                          ✅                          |                     ✅ (incl. Electron DB)                     |                                                         ☐                                                         | NSH crate `browser_import.rs` is the port source |
| Site data management                                       |                ✅ (Forget This Site)                 | ✅ (host list, cookie counts, storage estimates, live figures) |                            ◐ (ephemeral/persistent profile switch; per-site data UI ☐)                            |                                                  |
| Library export/import JSON                                 |                          ✅                          |          ✅ (whole-file validation, corrupt recovery)          |                                ◐ (library JSON persistence; export/import flows ☐)                                |                                                  |
| Ephemeral vs persistent profiles                           |                ✅ (private partition)                |                   ◐ (per-tab private stores)                   |                              ✅ (Personal/Ephemeral switch, separate WebKit stores)                               |                                                  |
| Session cookies encrypted snapshot                         |                   ✅ (safeStorage)                   |                               ☐                                |                                                         ☐                                                         |                                                  |

### §8 Network & proxy

| Feature                                     |                         Electron                         |                                    NSH                                     |                                                                    Blood                                                                     | Notes          |
| ------------------------------------------- | :------------------------------------------------------: | :------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------------------------------: | -------------- |
| SOCKS5 toggle / shared port for local apps  |            ✅ (loopback-only + shared helper)            |                      ✅ (shared listener, LAN share)                       |                   ✅ (shared broker on 1088, `SO_NOSIGPIPE`/`TCP_NODELAY`, poll relay, live connection count + rate ring)                    |                |
| Managed SSH tunnels                         | ✅ (ssh2 **and** OpenSSH engines; ProxyJump/Match/agent) |               ✅ (system OpenSSH, batch mode, backoff ≤30 s)               | ✅ (`/usr/bin/ssh` supervisor, Include-aware `~/.ssh/config` expansion, streaming stderr + 80-line ring log, end-to-end SOCKS5 CONNECT test) |                |
| Kill switch (fail-closed)                   |                ✅ (WebRTC leak guard too)                |                    ✅ (state machine + banner + Retry)                     |                                               ✅ (fail-closed broker mode; arms/disarms live)                                                |                |
| Direct fallback when tunnel off             |                ◐ (LAN direct by default)                 |                            ◐ (loopback exempt)                             |                                       ✅ (RFC 1928 direct passthrough; `direct_fallback` default true)                                       | Blood polish 8 |
| Per-site routing                            |                ✅ (Proxy/Direct per site)                | ◐ (domain-suffix exclusions; no named extra proxies — store-global config) |                                                  ✅ (per-site routing in shelf Proxy panel)                                                  |                |
| Auto-reconnect across restarts & sleep/wake |                 ✅ (powerMonitor resume)                 |                            ◐ (backoff retries)                             |                     ✅ (`auto_connect` persisted, launch auto-start, `NSWorkspaceDidWakeNotification` reset + reconnect)                     |                |
| Network inspector / HAR / mocks / overrides |         ✅ (CDP capture, 1,000-ring, HAR, mocks)         |          ◐ (main-document navigation log → HAR; sub-resources ⊘)           |                                                             ☐ (proxy logs only)                                                              |                |
| Certificates                                |               ✅ (events + inspect viewer)               |                        ✅ (SecTrust chain → panel)                         |                                            ◐ (Basic-auth challenge answered + counted; viewer ☐)                                             | Blood F15      |
| Background network (own fetches)            |                  ✅ (restricted-fetch)                   |                  ✅ (`fetch_via_socks`, SOCKS5h + rustls)                  |                                             ◐ (NSURLSession favicon fetch; store fetches native)                                             |                |
| Local network discovery (Bonjour)           |                      ✅ (Cast mDNS)                      |                                     ☐                                      |                                                                      ☐                                                                       |                |

### §9 Ad blocking & content rules

| Feature                             |                                                          Electron                                                           |                                                  NSH                                                   |                                                                                                           Blood                                                                                                            | Notes |
| ----------------------------------- | :-------------------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | ----- |
| Engine                              | ✅ Ghostery (utilityProcess compiler, cached engine + codec, 8 h refresh, 5 lists, scriptlets, cosmetic, stats, UA shaping) |                   ✅ curated `WKContentRuleList` (network + cosmetic inside WebKit)                    | ✅ pure-Blood EasyList/uBO-syntax parser compiles fetched lists into content-hash-versioned multi-slot shards (`compile_filter_list_sharded`) + curated 21-rule `adblock-v1.json` floor; rule-count/shard/feed diagnostics |       |
| Rule subscriptions                  |                                 ✅ (uBO defaults + EasyList/EasyPrivacy/Peter Lowe/URLhaus)                                 | ✅ (fetch on add + 6 h; domain/URL/CSS/allow parsing; `$` options folded; scriptlets/redirect skipped) |                   ✅ (six uAssets lists — filters/privacy/quick-fixes/unbreak + easylist/easyprivacy — fetched natively, cached as `adblock-lists.txt` + `adblock-shards.cache`, "Update Lists" action)                    |       |
| Shield toggle + per-site exceptions |                                               ✅ (per-site off, stats panel)                                                |                          ✅ (global toggle, per-site shield, per-rule toggle)                          |                                              ✅ (shield bit + per-host exceptions; PageHost keeps an exception `NSMutableSet`, NSH's legacy 4-slot record maps in on import)                                               |       |
| Scriptlets                          |                                          ✅ (uBO-style helpers, per-frame preload)                                          |                                   ☐ (skipped in subscription parser)                                   |                                                                 ✅ (`build_shield_scriptlet_js`: YouTube ad-prune/skip scriptlet shipped in the shield JS)                                                                 |       |
| uBlock Origin Lite                  |                                                ✅ (as an extension over DNR)                                                |                                     ✅ (CWS install verified live)                                     |                                                                            ✅ (staged + classified X05–X09; packaged-rule matching unverified)                                                                             |       |

### §10 Extensions & Bramble

| Feature                                                  |                                Electron                                |                                     NSH                                     |                                                                               Blood                                                                                | Notes                                                                                                                                     |
| -------------------------------------------------------- | :--------------------------------------------------------------------: | :-------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------- |
| WebExtensions host                                       |    ✅ (Chromium + shims: DNR, tabs, service-worker preload bridge)     |      ◐ (WKWebExtension* over Rust delegate; chrome.* beyond WebKit ☐)       |                   ✅ (registry, grants, popups, options, toolbar buttons, overflow, per-extension pins, reload/unload, `didChangeTabProperties`)                   | Blood declares support for storage/tabs/activeTab/scripting/DNR/webNavigation/contextMenus/alarms/cookies/commands/nativeMessaging/action |
| Store installs (CWS + AMO)                               |                 ✅ (paste link/ID, store-page button)                  | ✅ (CRX from update server, XPI SHA-256 + Mozilla GUID, `amo:` pinned keys) |      ✅ (CWS/AMO links, CRX2/CRX3 unpack, `.crx`/`.xpi` intercept, manifest compatibility sheet, pinned store IDs, extension update checks in `store.blood`)       |                                                                                                                                           |
| Extension action UI                                      |                      ✅ (toolbar buttons, menus)                       |                  ✅ (per-extension icons, popups, options)                  |                         ✅ (real 32×32 icons, dark-mode variants, glass popover, pin toggles, in-window floating cards + detached popouts)                         | Blood polish 2/3/5                                                                                                                        |
| Bramble quick unlock (PIN/Touch ID)                      |          ✅ (crypto, vault, overlay, biometrics, setup-close)          |       ◐ (session master password + Touch ID w/ Mac-password fallback)       | ✅ (SFT1 key contract, LARightStore→LAContext+Keychain fallback, unlock ceremony over the real popup, session slot, off/gated/enrolled/unlocked/rejected verdicts) | Blood F16/F19                                                                                                                             |
| Bramble desktop native messaging (`app.bramble.desktop`) |                                   ✅                                   |                 ◐ (local adapter; persistent host bridge ☐)                 |                         ✅ (4-byte framed JSON port, `bramble-proxy` handshake verified live against Bramble.app, native permission sheet)                         | Blood polish 2                                                                                                                            |
| Bramble QR join (camera)                                 |                  ✅ (BarcodeDetector + jsQR fallback)                  |                                      ☐                                      |                                                           ☐ (camera permission prompt wired; QR flow ☐)                                                            |                                                                                                                                           |
| WebAuthn / passkey bridge                                |                          ✅ (Chromium-native)                          |      ⊘ (extension PRF blocked: RP-ID `SecurityError`, no entitlement)       |                   ✅ (webAuthenticationProxy bridge, 5 s timeout, capability overrides, RP-ID fallback, privacy-permission shim — beta.2/3/4/6)                    |                                                                                                                                           |
| Extension API host + shortcuts + compat                  | ✅ (api-host, shortcuts, popup sizing, compat matrix, password-compat) |           ◐ (WebAuthn RP retry script; blank-anchor popup trick)            |                                           ◐ (WebAuthn relax JS; compat analysis `analyze_webkit_compat` + install sheet)                                           |                                                                                                                                           |
| Chromium service-worker shim / DNR parity                |              ✅ (DNR over one webRequest hook; bench:dnr)              |                          ⊘ (no per-resource hook)                           |                                          ◐ (DNR listed as supported via WKWebExtensionController; webRequest parity open)                                          |                                                                                                                                           |

### §11 Libraries

| Feature                                          |                              Electron                               |                                                        NSH                                                        |                                                                                  Blood                                                                                   | Notes                     |
| ------------------------------------------------ | :-----------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------: | ------------------------- |
| Downloads manager                                | ✅ (⇧⌘J popover: pause/resume/open/reveal, history, private listed) | ✅ (WKDownload registry, shelf panel, reveal, cancel, live progress, clear finished, open folder; pause/resume ☐) | ◐→✅ **in flight (uncommitted)**: Downloads shelf — received/expected progress, cancel, open, remove, clear finished, folder picker, `Downloads Folder`/`Show in Finder` | Blood F13 ledger + WIP UI |
| Feeds (RSS/Atom/JSON, discovery, GitHub presets) |                                 ✅                                  |                   ✅ (read state, intervals 15 min–12 h, notifications, pause/resume, discover)                   |                                                                                    ☐                                                                                     |                           |
| Page watchers                                    |                                 ✅                                  |                       ✅ (digest on media tick, ≤1/min fetch, change history, pause/resume)                       |                                                                                    ☐                                                                                     |                           |

### §12 Page tools

| Feature                        |                              Electron                               |                              NSH                              |                                       Blood                                       | Notes     |
| ------------------------------ | :-----------------------------------------------------------------: | :-----------------------------------------------------------: | :-------------------------------------------------------------------------------: | --------- |
| Find in page                   |                                 ✅                                  |            ✅ (count, next/prev, both split panes)            |             ✅ (find bar, ⌘F, prev/next, query survives tab switches)             | Blood F13 |
| Per-origin zoom                |                                 ✅                                  |                      ✅ (⌘+/−/0 + pinch)                      |               ✅ (50–300 %, persisted per profile, shelf controls)                |           |
| Reader mode                    |            ✅ (Readability + DOMPurify, font/size/theme)            |     ✅ (injected-JS extraction, serif column; controls ☐)     |                                         ☐                                         |           |
| Read Aloud                     |      ✅ (Phonon on-device, 37 voices, sentence highlight, PDF)      | ◐ (AVSpeechSynthesizer, voice picker, 0.5–2×; models + PDF ☐) |                                         ☐                                         |           |
| Screenshots                    |            ✅ (region/visible/full/scrolling, annotate)             |   ✅ (viewport 2× PNG; scrolling tile-stitch 16,384 px cap)   |                                         ☐                                         |           |
| PDF viewer & editor            | ✅ (pdf.js + forms/calculations/signatures/annotate/rotate/reorder) |        ◐ (WebKit viewer only; editor ⊘ Chromium-side)         |                    ◐ (WebKit's built-in PDF viewing; editor ☐)                    |           |
| Cast (Chromecast)              |          ✅ (own mDNS + CASTV2 + mirror tab via WebCodecs)          |        ◐ (mute/volume only; discovery ⊘ Chromium/DIAL)        |                                         ☐                                         |           |
| Glance (link peek)             |             ✅ (promote to tab, split from, preconnect)             |          ✅ (floating sheet, promote, Esc/backdrop)           |       ✅ (Shift+click peek, promote URL, presets, Esc close, focus restore)       |           |
| Page popups                    |               ✅ (popup-as-tab, unapproved blocking)                |                    ✅ (WKUIDelegate paths)                    | ✅ (popup-as-tab, hidden redirector tabs for Gmail, popout windows, ⌘⇧L autofill) |           |
| Picture in Picture             |                                 ✅                                  |                       ? (WebKit-native)                       |                                 ? (WebKit-native)                                 |           |
| Screen share / desktop capture |                   ✅ (source picker, permissions)                   | ✅ (document-start getDisplayMedia wrapper, ask bar, ⧉ mark)  |            ◐ (media-capture permission prompt granted + counted; UI ☐)            |           |
| Page fullscreen / theater      |                                 ✅                                  |         ✅ (`fullscreenState` + DOM theater polling)          |                 ◐ (KVO observation + mirrors; theater polling ☐)                  | Blood F18 |
| Certificate viewer             |                                 ✅                                  |                              ✅                               |                                         ◐                                         |           |
| Translate                      |                                 ✅                                  |                              ✅                               |                                         ☐                                         |           |
| Keyboard shortcuts reference   |                                 ✅                                  |                      ✅ (keymap + menus)                      |                          ✅ (Shortcuts settings section)                          |           |

### §13 Spaces, groups, split, mini

Covered in §3 rows: Spaces (E ✅ / N ✅ / B ◐), groups (E ✅ / N ✅ / B ☐),
split view (E ✅ / N ✅ / B ☐), mini windows (E ✅ / N ✅ / B ☐).

### §14 Platform, diagnostics & performance

| Feature                            |                          Electron                          |                                                                             NSH                                                                             |                                                                       Blood                                                                       | Notes |
| ---------------------------------- | :--------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------------------------------: | ----- |
| Diagnostics surface                |       ✅ (task manager ⇧Esc: per-tab CPU/mem, kill)        |                                                ◐ (frame state; per-process CPU/mem ☐ — WebKit exposes none)                                                 |          ✅ (Page Details: site/security/shield/profile; rule/audio/fullscreen/geolocation/download counters; Web Inspector toggle ⌥⌘I)           |       |
| Perf harness                       | ✅ (62 CI metrics, sticky PR comments, Linux pods + macOS) |                                                          ☐ (no harness; recorded manual profiles)                                                           |                                  ✅ (`lab.sh perf`/`cost`/`audit`/`budget`/`report`, headless, 5-launch medians)                                  |       |
| Idle-CPU policy                    |                       ✅ 0.3 % idle                        | ✅ 0.1–0.7 % idle after fixes (was ~33 % per-frame relayout; `7adc78c` storms fixed; `mach_msg` wait verified over 90 s; fresh 2026-12-25 sample 0.4–0.7 %) | ✅ 0.1–0.6 % (cost harness, 20 tabs included); production app idles at 0.3 % (live `ps`); "adaptive zero-idle-CPU event polling" (`poll_wait_ms`) |       |
| Auto-update                        |           ✅ (GitHub feed + cask + npx launcher)           |                                         ◐ (channel picker + check/install ported; signed distribution not produced)                                         |                                                    ◐ (zip + cask + tap; in-app update check ☐)                                                    |       |
| Crash guard / stability            | ✅ (counters, signatures, recovery budgets, log throttle)  |                                                        ◐ (crash bookkeeping module, auto-reload cap)                                                        |                                                                         ◐                                                                         |       |
| Menu-bar utility (second consumer) |                             ☐                              |                                                                       ☐ (no NSH API)                                                                        |                                      ✅ (`FishStatus.app` — 164 KB, shared settings readouts, F7 probe S01)                                       |       |
| Windows / Linux                    |          ◐ (dev runs on Linux; mac-only release)           |                                                          ? (crate cfg-gated; other targets empty)                                                           |                                                       ☐ (macOS 15.4+ arm64 only, by design)                                                       |       |
| Notarised distribution             |                             ✅                             |                                                                              ◐                                                                              |                                               ☐ (ad-hoc signed; `xattr -cr` note in release notes)                                                |       |
| npx/bunx launcher                  |                ✅ (`@pylotlight/surffish`)                 |                                                                              ☐                                                                              |                                                                         ☐                                                                         |       |

### §15 Explicitly not ported (⊘, with reason)

Recorded in NSH CHECKLIST §15 and still true there: DNR/webRequest
interception parity · DevTools request capture · overrides/mocks ·
renderer-process CPU/memory metrics · DOM-driven sidebar morph + compositor
backdrop blur · Chrome-only extension APIs (service-worker shim) ·
Google/WebKit cookie-import sign-in helper (unneeded on WKWebView) ·
spellcheck API surface · system-wide global shortcuts + tray/status icon ·
Bramble desktop native-messaging host (external app). Blood's equivalents:
several became ✅ (native messaging, spellcheck-less WebKit defaults,
`FishStatus` for the tray need); DNR-per-resource and per-tab CPU/mem remain
engine limits on WebKit.

### §16 Reservoir-only today (Electron ✅, both rewrites behind)

Ranked by user visibility, from the Tier-4 audit + this matrix:

1. Tab overview, tab groups, split view, mini windows, multi-window — the windowing family (NSH has all; Blood has none yet).
2. Reader mode, Read Aloud, feeds, page watchers, screenshots (scrolling), PDF editor, Cast, local AI, translation.
3. Task manager (per-tab CPU/mem — WebKit-exposed-metrics limited on both rewrites), network inspector/HAR/mocks, certificate viewer, bookmark manager + browser-source imports, history UI.
4. Tab volume, tab archive, prewake, memory-saver policy, wake-snapshot disk persistence, session-cookie encryption, easter eggs.
5. Distribution: notarisation, update check, npx launcher, Linux dev runs.

---

## 4. Performance

All figures 2026-12-25 unless dated otherwise; one machine (M5 Pro, macOS
27.3.1); medians of 5 launches for the Blood hosts, 3 for Electron.

### 4.1 Disk & distribution

| Metric                             |                                                                           Electron v0.2.7 |                                                                 NSH PoC |                                                    Blood v0.3.0-beta.6 |
| ---------------------------------- | ----------------------------------------------------------------------------------------: | ----------------------------------------------------------------------: | ---------------------------------------------------------------------: |
| Release zip                        |                                                                 ~117–121 MB (0.1.x–0.2.x) |                                        n/a (packaged via `nsh package`) |                                                             **5.1 MB** |
| Installed / packaged app           | ~284 MB uncompressed (128 files; 15.4 MB asar payload approx + Electron framework 266 MB) | ~23 MB (23.6 MB stripped-LTO binary + 2.96 MB bytecode bundle + assets) |                              **6.3 MB** (2.65 MB executable, 19 files) |
| Dev artefacts                      |                                                                              `out/` 13 MB |                debug host 113.6 MB; `target/debug` 30 GB; `.nsh/` 82 MB |                                  `out/` builds + 18 system libs linked |
| Runtime profile dir (this machine) |                                                            `Surffish_Electron` **2.5 GB** |                           `com.pylotlight.surffish-nsh-frame` **96 KB** | `Surffish` **42 MB** (+ `Surffish-Dev` 9.1 MB; legacy `FishKit` 14 MB) |
| Update download                    |                                                                       ~120 MB per release |                                                                       — |                                                  **~5 MB** per release |
| Min OS / arch                      |                                                                         macOS 13+ / arm64 |                           macOS 14+ / arm64 (crate cfg-gated elsewhere) |                                               macOS 15.4+ / arm64 only |

The 2.5 GB vs 42 MB vs 96 KB profile spread reflects usage age as much as
design (Electron carries V8 compile cache, HTTP cache, wake-snapshot JPEGs
under a 48 MB/7-day cap, Chromium GPU caches). The honest read: **a Blood
install is ~24× smaller on disk and ~24× smaller per update than Electron;
NSH's storage model is the lightest but its binaries are the heaviest**
(23.6 MB packaged vs Blood's 2.65 MB — Rust + NSH runtime statically linked,
strip + fat LTO already applied).

### 4.2 Cold start (fresh launches, medians of 5)

| Mark                 |                                                              Surffish (Blood) | FishKitLab (Swift+Blood) | FishKitControl (Swift) |                                      Electron |              NSH |
| -------------------- | ----------------------------------------------------------------------------: | -----------------------: | ---------------------: | --------------------------------------------: | ---------------: |
| attach / first-frame |                                         **28 ms** / **135 ms** (first-layout) |                   317 ms |                 319 ms | window **349 ms**; first paint 3.59 s (§4.2b) | no marks emitted |
| first present        |                                                                    **180 ms** |                        — |                      — |                                             — |                — |
| first usable         | **375 ms** (first-launch outlier 2.34 s: session + extension + proxy restore) |                   477 ms |                 460 ms |                 site-tab paint 102 ms (§4.2b) |                — |

- The beta.1 claim "**sub-150 ms first frame**" still holds on M5 Pro for
  the layout mark (first-layout median 135 ms; first-present 180 ms). The
  first _launch_ of the day pays ~2.3 s to first-usable (restoring a real
  session with extensions and the SSH broker); subsequent launches settle
  at ~300–390 ms.
- Blood's Surffish is the fastest-to-usable of the three fishkit hosts
  _despite_ shipping the most features — the Swift lab hosts carry the same
  WebKit startup with less chrome work off the critical path, while Blood's
  `poll_wait_ms` loop presents the first frame before deferred disk/network
  setup (`kit/ui` README §7 pattern).
- Electron cold-start numbers: see [§4.2b](#42b-electron-bench-fresh-2026-12-25) below (harness: one full-suite launch; phase table, bundle metrics and the full responsiveness/memory set).
- NSH emits no `FISHKIT_PERF` marks; its startup story is qualitative
  (QuickJS AOT bytecode, "precompiled, tiny, fast-cold-start") and its
  packaged binary is the heaviest of the three.

#### 4.2b Electron bench (fresh, 2026-12-25)

One complete suite launch on this Mac (`scripts/perf/bench.cjs`, 30-tab
config, fixture ad engine, visible window). Two robustness fixes were needed
first — `PERF_TIMEOUT_MS` in `run.ts` and occlusion caps on the frame/FCP
waits in `bench.cjs`: an occluded window stops `requestAnimationFrame`, which
hung the multi-run harness after the idle step (the Linux pods run 20–30 s a
launch; this machine, with windows on top, needed the caps). When the window
is visible everything paints normally — the switch medians below show the caps
never biting. Single sample, not a median; one run of the machine.

| Metric (Electron 46.0.0-beta.6 / Chromium 160) | Value                           | Notes                                                                                                                                   |
| ---------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Cold start → window                            | **349 ms**                      | app marks: ready 178 ms, window created 334 ms, toolbar ready 535 ms                                                                    |
| Cold start → first paint                       | **3.59 s**                      | toolbar commit 202 ms, content commit 199 ms; deferred start-up (adblock + extensions) done at 2.13 s; 176 IPC messages during start-up |
| Bundle: main JS at startup / all chunks        | 2.11 MB / 3.16 MB               | preload 107 KB; renderer eager JS 519 KB (all renderer JS 3.18 MB + 393 KB CSS)                                                         |
| Packaged payload (asar approx)                 | 15.46 MB / 881 files            |                                                                                                                                         |
| Memory: 1 / 10 / 30 tabs                       | 687 / 1,494 / **3,176 MB**      | GPU process 103–114 MB throughout                                                                                                       |
| Processes: 1 / 10 / 30 tabs                    | 7 / 16 / **36**                 | one renderer per site                                                                                                                   |
| IPC opening 20 tabs                            | 197 messages / 87.6 KB          | wall 1.37 s, main CPU 446 ms, longest block 11.4 ms, 0 long tasks                                                                       |
| Idle (5 s, 30 tabs open)                       | 3 IPC, 27 timer fires           | background tabs 5.8 ms CPU/s, main 18.4 ms/s (~1.8 % of one core), shell 5.7 ms/s                                                       |
| Tab switch (API)                               | median **15 ms**                | main 11.7 ms + shell 28.7 ms CPU per switch; 1 long task — the run's worst 175 ms block, in this phase                                  |
| Keyboard tab switch                            | median 15.2 ms                  | main CPU 40.1 ms/switch (wake-snapshot encode included)                                                                                 |
| New site tab first paint                       | **102 ms**                      | blank New Tab page swap-in 16.6 ms                                                                                                      |
| Close tab → next painted                       | median 15.8 ms                  | main 9.9 ms/close                                                                                                                       |
| Window cycles ×3 (leak check)                  | 0 growth                        | processes/webContents/shell growth 0; memory −46 MB after forced GC                                                                     |
| 16 tabs over 4 sites                           | 16 renderers, 1,370 MB          | distinct-process placement, as designed                                                                                                 |
| Adblock cosmetics per navigation               | 18 KB frame-start, 0.37 ms main | 1 frame-start + 1 frame-update; nothing injected on same-document navigations                                                           |

Read against Blood (§4.2–4.3): Electron's app-side marks are fast too
(window 349 ms, toolbar 535 ms, new-tab paint 102 ms) — its cost is the
resident footprint and the process tree: **687 MB and 7 processes at ONE
tab, 3.2 GB and 36 at 30**, versus Blood's 280 MB and 5 processes at 20
(Blood's sleep policy keeps restored background tabs unmounted; the bench's
30 Electron tabs are all live and loaded — different lifecycle points, same
direction). The 175 ms block during tab switching is Electron's worst
responsiveness row on this machine; Blood has no equivalent rows yet (P04).

### 4.3 Memory & CPU by tab count (`lab.sh cost`, fresh 2026-12-25)

Process-tree RSS (shared pages double-counted), `ps` attribution incl.
WebKit XPC services, settled 2 s + idle 2 s per sample:

| Target               | Tabs | Processes | WebKit helpers |        RSS | Idle CPU (`ps %cpu`) |   Idle Δ |
| -------------------- | ---: | --------: | -------------: | ---------: | -------------------: | -------: |
| **Surffish (Blood)** |    0 |         5 |              4 |     290 MB |            0.2–0.4 % | −24.6 MB |
|                      |    1 |         5 |              4 |     280 MB |            0.1–0.6 % | −24.6 MB |
|                      |    5 |         5 |              4 |     280 MB |            0.1–0.5 % | −24.6 MB |
|                      |   20 |         5 |              4 | **281 MB** |            0.1–0.5 % | −38.5 MB |
| FishKitLab           | 0–20 |         6 |              5 | 216–266 MB |              0–0.1 % |   ±10 MB |
| FishKitControl       | 0–20 |         6 |              5 | 215–251 MB |              0–0.6 % |   ±30 MB |

Workqueue threads: 39–50 across all targets and tab counts (the Dec-24 run
measured 40–70). Blood's idle CPU is **6–20× lower than the Dec-24 run's
0.3–1.9 %** and in the same band as the NSH PoC's post-fix 0.1–0.5 %.

**The flat row is the feature.** Blood's auto-sleep keeps 20 restored tabs
at the same 5 processes / ~280 MB as an empty launch: sleeping tabs hold a
URL + snapshot, no `WKWebView`, no WebContent process, until woken (instant
wake with `interactionState` restore). The Dec-24 run (pre-polish) showed
WebContent scaling with tabs (6→11 helpers, 242→396 MB); the shipped
sleep policy flattened it.

Recorded comparisons (different dates/methods — read as direction, not
decimals):

| Stack                                                  |                                       Processes |                               RSS |                     Idle CPU | Source                                                                           |
| ------------------------------------------------------ | ----------------------------------------------: | --------------------------------: | ---------------------------: | -------------------------------------------------------------------------------- |
| Electron (dev, 2026-12-20)                             |                                              10 |                          1,108 MB |                       ~0.3 % | stack-map                                                                        |
| Electron bench (Linux, 40 restored tabs)               |                                               7 |                       ~375 MB PSS |                            — | docs/perf.md                                                                     |
| Electron bench (macOS, fresh 2026-12-25 — §4.2b)       |                       7 → 36 (1 → 30 live tabs) | 687 MB (1 tab) → 3.2 GB (30 tabs) | main 18.4 ms/s idle (~1.8 %) | this doc; single run                                                             |
| NSH PoC (2026-12-20, the debt day)                     |                                               2 |                            162 MB |                    **~33 %** | stack-map                                                                        |
| NSH PoC (2026-12-21/22, post-fix)                      |                                               2 |                        124–204 MB |                **0.1–0.5 %** | CHECKLIST/FEATURES profiles; 20-tab soak: RSS 136–173 MB, 0.4 %                  |
| NSH PoC (2026-12-25, fresh live sample)                | 1 app + ssh tunnel + per-tab WebContent helpers |               host **160–164 MB** |                    0.4–0.7 % | this doc; debug build, ~10 restored tabs still mounted at 27 s, bench contention |
| Blood Surffish (2026-12-25, cost harness)              |                                               5 |                        280–290 MB |                    0.1–0.6 % | this doc                                                                         |
| Blood Surffish (production, live `ps` during this run) |                                               — |                                 — |                    **0.3 %** | `~/Applications/Surffish.app`                                                    |

Headline: **NSH has the lightest host process (~124–204 MB, 0.1–0.7 % idle
across every profile) but keeps every restored tab mounted from launch — one
WebContent helper per tab until the 15-minute sleep policy kicks in. Blood
costs more at rest (~280 MB, 5 processes) but its tree is flat from launch at
20 tabs, and its idle CPU now matches NSH's. Electron is the heaviest at
every point measured: 10+ processes and ~1.1 GB in dev, and on the fresh
bench 7 processes / 687 MB at one tab growing to 36 / 3.2 GB at 30 live
tabs, with ~1.8 % main-process CPU while 30 tabs idle.**

### 4.4 Processes & threads

- **Electron**: browser + GPU + one renderer per site + utility processes
  (adblock compiler, local AI) + 3 native addons; the bench counts
  processes, GPU memory and webContents left after window cycles (leak
  check). 16 tabs over 4 sites exercise distinct-process placement.
- **NSH**: one AppKit process; WebKit XPC helpers (GPU/Networking/
  WebContent) sit outside it. Soak fixture: 20 real tabs → host RSS _fell_
  173→136 MB and stayed flat over 90 s; main thread 99 % in
  `__psynch_cvwait`/`mach_msg`. The fresh 2026-12-25 sample confirms the
  host level (160–164 MB, 0.4–0.7 % CPU across three samples 5 s apart,
  plus a ~5 MB `ssh` tunnel child and the dev-server process) — but unlike
  Blood, **every restored tab keeps its mounted `WKWebView` from launch**,
  so a ~10-tab session spawns ~10 WebContent helpers immediately (32–597 MB
  each in the sample, contention-ambiguous with the concurrent Electron
  bench) and only sleep brings the tree down.
- **Blood**: app + WebKit XPC helpers, attributed by the cost harness via
  ppid + XPC naming (helpers reparent to launchd); workqueue threads 39–50
  across tab counts (the Dec-24 run measured 40–70). The Dec-24 harness
  additionally caught a latent `WKWebExtension` trap when its resource URL
  sat inside the main bundle — both host families now stage fixtures
  outside the bundle.

### 4.5 Engine & runtime

|                    | Electron                 | NSH                                                             | Blood                                                                                                                                                            |
| ------------------ | ------------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page engine        | Chromium 160 / V8 16     | System WebKit                                                   | System WebKit                                                                                                                                                    |
| App-layer engine   | V8 (renderer processes)  | QuickJS via LLRT-pinned runtime, AOT `.nshc` bytecode (2.96 MB) | native Blood (no JS in the shipped app)                                                                                                                          |
| Optional JS bridge | —                        | —                                                               | QuickJS 2025-04-26 pinned: 14.7 µs/dispatch vs 0.1 µs hand-written Swift mirror; 16 MiB heap, 1 MiB stack, 32-call interrupt budget; **left unlinked** (J01–J02) |
| Native code        | ObjC/Swift addons + Node | 9,068 lines Rust (objc2, tokio, rustls)                         | 11,231 lines ObjC adapter + 18 system libraries; zero first-party Rust (audit-enforced)                                                                          |

Both rewrites ride the _same_ system WebKit — page-side performance
(scrolling, JS, media) is now engine-identical on macOS; the differences
are all chrome-side, which is exactly what the rewrites moved.

### 4.6 Build, test & verification cost

|                    | Electron                                                                      | NSH                                                                                         | Blood                                                                                                                |
| ------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Build              | electron-vite (1.3 s incremental) + 3 cached native addons                    | cargo (offline cache; debug host 113.6 MB, target dir 30 GB) + `nsh build` (TSX → bytecode) | `lab.sh` (Bun tools, zero Python since F11): Blood compile + ObjC + Swift, SHA-256-pinned toolchain (Blood 0.0.23)   |
| Unit/feature tests | 141 files / 1,245 cases                                                       | `nsh test` 145 + `cargo test` 29                                                            | 95+ Blood tests (incl. exhaustive model-checking of the tab ABI) + 13 headless probes                                |
| GUI smoke          | ~52 `test:electron-*` scripts                                                 | 13 real-host fixtures (Soak, Visual, StoreUblock, …)                                        | `lab.sh verify` 22 steps + 38 manual window checks (docs/fishkit-manual-checklist.md)                                |
| Perf CI            | 62 metrics, Linux pods + opt-in macOS, sticky comments, confirmation re-bench | none                                                                                        | perf/cost/audit/budget headless, `report` validation                                                                 |
| Supply chain       | electron-builder + node_modules closure                                       | crates.io offline cache                                                                     | per-target audit: compiler/shader digests, package origins, link-input categories, signatures, Rust-symbol rejection |

### 4.7 Where each stack wins (summary)

- **Electron**: feature depth (everything in §16), per-tab metrics (task
  manager), Chromium extension parity (DNR, service workers), cross-platform
  dev, mature perf CI. Cost: 120 MB updates, 1.1 GB RSS, 10+ processes.
- **NSH**: lightest host process (~124–204 MB, 0.1–0.7 % idle across every
  profile — though one WebContent helper per mounted tab until sleep), the
  highest ported parity (99 ✅/122 rows), AOT bytecode startup, real-host
  test fixtures. Cost: heaviest binaries (23.6 MB), single window, no perf
  harness, Rust-only nshm ABI blocks the Blood migration.
- **Blood**: smallest ship (5.1 MB zip, 2.65 MB binary), fastest to usable
  (375 ms with a real session; 135 ms first layout), flat 20-tab footprint
  (280 MB / 5 processes), zero-Rust audited builds, model-checked state,
  120 Hz zero-reflow animation, zero-idle polling. Cost: ~29k LOC with a
  9,467-line ObjC adapter carrying the WebKit surface, an 8-tab capacity
  cap, the §16 gap list, 38 manual checks pending, ad-hoc signing only.

### 4.8 Methodology & caveats

Reproduce the fresh numbers with:

```sh
cd poc/fishkit && bash lab.sh perf && bash lab.sh cost   # Blood hosts, medians of 5
cd ../.. && env -u ELECTRON_RUN_AS_NODE PERF_TIMEOUT_MS=600000 \
  bun scripts/perf/run.ts --runs 2 --warmup 1 --warm-starts 0 --out out/perf-electron.json
# or the single full-suite launch used for §4.2b:
cd ../.. && env -u ELECTRON_RUN_AS_NODE PERF_APP_DIR=$PWD \
  PERF_OUT=/tmp/bench-probe.json \
  PERF_CONFIG='{"tabsMid":10,"tabsMax":30,"idleSeconds":5,"tabSwitches":12,"newTabs":5,"windowCycles":3,"siteTabs":16,"sites":4,"adblockNavigations":4}' \
  node_modules/electron/dist/Electron.app/Contents/MacOS/Electron scripts/perf/bench.cjs
```

- Fresh Blood/Electron numbers were taken on a machine where the user's own
  production Surffish was running (0.3 % CPU); the NSH live sample overlaps
  the bench's warm-start tail (cargo rebuild + launch) — its numbers carry
  that contention. Medians of 5 absorb single-run outliers for the Blood
  hosts; the Electron figure is **one** suite launch (the multi-run medians
  did not fit the time budget on a busy machine), and the Blood first-launch
  2.34 s outlier is reported, not hidden.
- `cost.json` RSS double-counts shared pages and attributes WebKit XPC
  services born during launch; `ps %cpu` is a sample, not integration.
- The Electron bench needed two local-Mac fixes (both now in-tree):
  `ELECTRON_RUN_AS_NODE` unset (the agent shell exports it; with it set,
  Electron runs as plain Node and the bench crashes), and occlusion caps —
  `twoFrames` (3 s) and `fcpOf` (8 s) in `bench.cjs`, plus `PERF_TIMEOUT_MS`
  in `run.ts`. An occluded window stops `requestAnimationFrame`, which hung
  the suite after the idle step; with the window visible the full suite runs
  in ~28 s and the caps never bite. If a local run's switch/paint rows come
  back at exactly the cap values, the window was occluded — rerun with it
  visible.
- NSH figures are recorded profiles (Dec 20–22) on the same hardware class,
  dev-vs-dev or packaged-vs-packaged as noted; NSH has no harness to re-run.
- Electron profile dir (2.5 GB) vs Blood (42 MB) spans different usage
  periods; compare design (caches, caps, wake-snapshot disk policy), not
  totals.
- FishKitLab/FishKitControl are lab hosts with fixture sessions, not the
  product; they exist to isolate Blood vs AppKit vs WebKit causes.

---

## 5. Optimisation log — the stones already turned

### Electron (`docs/perf.md`, `src/`)

- **Compile cache**: `boot.ts` entry enables Node's on-disk V8 compile cache
  for the ~1 MB main bundle; every launch after the first skips compiling it.
- **Deferred start-up**: page requests gated until first window paint +
  ad-filter engine + extensions (`startup-defer.ts`, `request-gate.ts`).
- **Lazy session restore**: only on-screen tabs get WebContents; 40 restored
  tabs start like 1 (~0.7 s first paint, ~375 MB, 7 processes).
- **Wake snapshots**: memory-first, then disk (0600 JPEGs, 48 MB/7-day cap,
  one deferred write per burst); restored tabs show their picture instantly.
- **Tab lifecycle**: sleep (1–60 min, battery cap), auto-archive, prewake on
  hover, memory-saver discarding ≤2 LRU tabs on `kern.memorystatus_*`
  pressure, crash reload budgets.
- **Deferred writes** coalescing hot paths (session, history, favicons,
  download progress) into one write with a defined flush order.
- **Adblock off the main thread**: utilityProcess compiler + cached engine
  codec; per-frame minified preloads; nothing injected on same-document
  navigations.
- **Tried and rejected**: V8 code cache for the chrome (custom-scheme +
  `bypassHeatCheck`) — no better than `file://` streaming over 30 launches.
- UA shaping (drops `Electron/x` tokens), pdf.js wasm brotli (−650 KB in
  asar), IPC coalescing per frame, fixture ad-filter engine for the bench.

### NSH (`poc/nsh/`)

- **Menu + symbol storms fixed** (`7adc78c`): stable menu-spec projection
  killed per-frame menu rebuilds; cached `SymbolIcon` with
  `setAnimates(false)`.
- **The relayout debt** (~33 % idle CPU, the stack-map's "one real perf
  debt") was re-profiled away: settled idle 0.3–0.5 %, fresh launches
  0.1–0.2 % with 5,134/5,139 samples in `mach_msg`; 20-tab soak RSS flat.
- **Adaptive polling**: media polls ask only active/loading/playing/
  downloading tabs (full sweep every 6th tick); unchanged audio/progress
  states emit nothing; `updateTab` no-ops on unchanged values.
- **AOT bytecode**: `nsh build` ships QuickJS bytecode, not source — tiny,
  fast cold start; `quickjs-jit` adds an LLVM tier where needed.
- **Storage journal replay** (`storage.log` on top of `storage.json`) so
  recent settings survive compaction gaps — later reused by Blood's F17
  importer.
- Offline cargo cache (no new deps without pre-cache) keeps rebuilds bounded.

### Blood (`poc/fishkit/`)

- **Zero-idle-CPU event polling**: `poll_wait_ms` + `scene.wants_frame()` +
  animation flags — the loop presents only on events, hovers, animations or
  invalidation (`kit/ui` README §7; production idles at 0.3 %).
- **120 Hz zero-reflow sidebar/shelf animation**: `step_width_anim`
  interpolates widths via the `fish_set_insets` FFI (Auto Layout constants
  only, no tab/shield reconciliation); `CATransaction
setDisableActions:YES` freezes page width during the slide; VSync-paced
  16 ms loop; 100 ms hover-leave grace.
- **Instant-wake auto-sleep**: `interactionState` capture + ≤1280 px
  snapshot (LRU 24) before page removal, cross-fade wake overlay, audio/
  fullscreen/pinned guards — 20 tabs cost nothing while asleep.
- **Accurate audio detection**: `checkPageAudible` combining
  `WKMediaPlaybackStatePlaying` with a default-client-world JS audit
  (unmounted/paused/zero-volume elements don't count); 2 s poll +
  immediate outgoing-tab poll on switch; phantom-audio teardown
  (`pauseAllMediaPlayback` + `closeAllMediaPresentations` + blank load).
- **Shared SOCKS5 broker**: `SO_NOSIGPIPE`/`TCP_NODELAY`, `poll()`
  bidirectional relay, live connection count + 3 s rate ring, 1–30 s
  backoff, terminal-vs-transient SSH error taxonomy, sleep/wake reconnect,
  close-sync before rebind, RFC 1928 direct passthrough when the tunnel is
  off, fail-closed kill switch.
- **Favicon pipeline rewrite** (beta.2): CORS-constrained canvas capture
  replaced by DOM icon discovery + native `NSURLSession` fetch + host-keyed
  disk cache; sleeping/restored tabs keep real favicons.
- **Safari UA memoisation** (`dispatch_once`) — sites stop showing
  unsupported-browser banners with no WebKit update.
- **Extension staging outside the bundle** — fixes the `WKWebExtension`
  constructor trap when the resource URL sits inside `Contents/Resources`.
- **Model-checked state**: the tab/slot ABI is proven by an exhaustive
  finite model-checking harness (F0.5) on both ABIs — the bounded
  8-tab collection caught a duplicate-id witness the forward-iteration
  shift introduced.
- **Session-write batching**: history flush debounced ≥10 s; session saved
  on mutations with pre-layout URL queuing so restore never races
  `newtab.html`.
- Download-transition race absorbed by a per-page flag (WebKit's
  provisional failure landing before `didBecomeDownload`).

---

## 6. Untuned — gaps, caps and next steps

### Blood: product gaps (the §16 list, in backlog order)

The TESTS.md "Coverage after the feasibility decision" order still holds:

1. **Settings migration completion** (FishWindow-side import; per-origin
   zoom, toolbar layout, quick-unlock flags, ad subscriptions, spaces/groups
   keys), session recovery hardening, permissions UI, downloads ledger UI
   (**in flight, uncommitted** — shelf with progress/cancel/open/remove/
   clear/folder-picker).
2. **Filter subset growth** (the six uAssets lists fetch and compile now;
   scriptlets beyond YouTube, `redirect=`/`csp` options, per-rule toggles
   and a richer per-host ledger remain), store verification/update
   lifecycle, reviewed credential adapters, media/video/fullscreen product
   surfaces, page tools and sharing.
3. **Spaces, groups, split view, mini windows, shelf content, New Tab
   widgets (clock/weather/photos), feeds, reader, read-aloud, screenshots,
   task manager, network inspector, diagnostics soak, distribution.**

### Blood: measured caps worth revisiting

| Cap             |                         Value | Where                        | Question                                                                 |
| --------------- | ----------------------------: | ---------------------------- | ------------------------------------------------------------------------ |
| Tab capacity    |                             8 | `core/lib.blood` `CAPACITY`  | Product needs more; the model checker proves bounds cheaply — raise it.  |
| New Tab pins    |                            12 | `library.blood`              |                                                                          |
| Omnibox history |    200/profile, 8 suggestions | F10 `History.swift`/PageHost |                                                                          |
| Wake snapshots  | LRU 24, ≤1280 px, memory-only | `PageHost.m`                 | Disk persistence (Electron's 48 MB/7-day policy) would survive restarts. |
| Download ledger |         in-memory per session | `downloads.blood`            | Retry-across-restart (NSH's open question) and a persisted history.      |

### Blood: evidence & distribution

- **38 manual window checks pending** (`docs/fishkit-manual-checklist.md`,
  status at `db5926e`: "unrun is not a pass") — R/W/A/X real-window cases,
  the F2 comparison run, IME/focus/overlay/clipping verification.
- P02 human idle review, P04 frame-time workloads, the NSH comparison row
  in the perf matrix, idle-CPU policy sign-off.
- Notarisation + stable signing identity for public beta; update check;
  the `xattr -cr` workaround should disappear with notarisation.
- Swift-budget backlog: the pure-logic Swift files (`Downloads`, `History`,
  `Perf`, `Policy`, `Session`, `Settings` — `BrambleKeys` already moved to
  ObjC in F19) are "replaceable by Blood once a store or clock service
  lands" — the store service is the unlock.

### Blood: storage direction

SQLite was deferred "until history or a second workload needs queries".
History now exists (bounded, debounced) and the NSH import reads another
app's SQLite — the trigger has arguably arrived. The Electron schema
(WAL, uuidv7, tombstones, change-log trigger) is the tested reference.

### NSH: debt if it stays the reference

- Single window (no multi-window manager), no system-wide shortcuts/tray
  (no NSH API), trust boundary unestablished, spellcheck absent, Chromium
  service-worker shim absent, named extra proxies impossible (store-global
  config), beta update channel unsigned.
- Its CHECKLIST remains **the** product backlog for Blood (TESTS.md says
  so explicitly); the crate (`browser_import.rs`, `ssh_proxy`,
  `site_data.rs`) is the port source for the library/import gaps.
- Rust-only nshm ABI is the migration blocker stack-map ranked; Blood's
  C-ABI route (what fishkit does) sidesteps it entirely.

### Electron: residue

- `src/` stays as reservoir + ~52 smoke scripts (the only CI surface for
  Electron-era behaviour); README badge and `docs/storage.md` still say
  "Electron 44 / Node 24.21" (drift vs the 46-beta pin).
- The 2.5 GB profile dir shows what Chromium-era caches accumulate; the
  wake-snapshot disk policy and compile cache are the patterns worth
  keeping in Blood.

### Ranked recommendations

1. **Land the downloads batch** (uncommitted now) and close W06/W07 manual
   cases — downloads is the most-used reservoir gap.
2. **Run the 38 manual checks** once (COMPARE.md runbook) — F2's decision
   is provisional on them; record evidence in `out/evidence/`.
3. **Raise the tab cap + snapshot persistence** — both are model-checkable
   and directly felt in daily use.
4. **Port the windowing family** (overview → groups → split → mini windows)
   in NSH-CHECKLIST §13 order; Blood's `fishkit_ui` kit already carries the
   components.
5. **Reader + read-aloud + screenshots** (page tools §12) — high frequency,
   WebKit-friendly, no engine limits.
6. **Grow the shield's filter subset** — scriptlets beyond YouTube,
   `redirect=`/`csp` options, per-rule toggles; the six-list fetch/compile
   pipeline and the curated floor are in place.
7. **SQLite when the history store needs queries** — schema reference in
   `docs/storage.md`.
8. **Notarise + in-app update check** for the public beta.
9. **P04 frame-time harness** — the last unmeasured performance axis
   (Electron has responsiveness rows; Blood has none yet).

---

## 7. Verdicts on record

- **F2 host decision**: Blood-owned Surffish primary; FishKitLab fallback
  if live checks expose focus/IME/overlay/clipping/resize failures needing
  a renderer fork. "A failure in both hosts is a reason to inspect shared
  AppKit/WebKit code before blaming Blood."
- **Browser replacement**: NSH/Electron stay until gates close; the NSH
  CHECKLIST is the backlog, `src/` is the reservoir. Six betas in, Blood
  ships the product on `main` with Electron archived — the replacement is
  de facto, the gates are de jure.
- **The three-way lesson**: Electron proved the product (180k lines of
  features), NSH proved the frame (99/122 rows ported, lightest tree,
  AOT startup, WebKit-native parity), Blood ships it (5 MB, 375 ms to
  usable, flat 20-tab footprint, zero Rust, model-checked state). Each
  rewrite kept the previous one's tests as its specification.
