# Stack map — the Electron product and the NSH PoC

A single map of what both stacks are made of, how they connect, what the PoC
still misses, and which languages could replace pieces of the native layer as
their tooling matures. Written 2026-12-20 from a full-repo inventory; revisit
on the cadence at the bottom. The **third implementation** (the Blood rewrite,
`poc/fishkit/`, shipping as v0.3.0-beta.x since 2026-12-24) is compared
against both stacks — feature checklist, perf, optimisations — in
[docs/rewrite-comparison.md](rewrite-comparison.md); this doc keeps the
Electron↔NSH correspondence and the language watchlist that motivated it.

## 1. Why this document exists

The PoC (`poc/nsh/`) is a frame and a shell, not a clone: it ports the
Electron product's _pure logic_ module by module and re-implements its native
half on NSH + WebKit instead of Chromium + Node. Two questions kept getting
re-answered from memory in chat instead of from the repo:

1. What is each stack actually made of, and how do the pieces correspond?
2. Where could the native layer stop being Rust (or stop being ours) as
   tooling improves — blood, rattle, or the NSH runtime itself?

This is the answer, with numbers, so the next session does not re-derive it.

## 2. Stack A — the Electron product

### Layers (LOC, measured 2026-12-20)

| Layer          | Files |  Lines | What lives there                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | ----: | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main`     |   244 | 87,436 | The process: adblock compiler/policy/scriptlets/stats, app menu & shortcuts, atomic file IO, background network, bookmark import (+ SQLite DB), bookmarks/bar/IPC, boot, the whole Bramble family (biometrics, camera, host discovery, native messaging, quick-unlock crypto/vault/overlay, releases), `browser/` (window + webview management), shelf, sidebar, proxy/SSH, diagnostics, network tools |
| `src/shared`   |   226 | 56,876 | Pure logic both processes import: shelf geometry, sidebar morph & motion, rail pin clusters, clean-link, https-only, search keywords, toolbar layout, diagnostics shapes, HAR, wake snapshots, tab crash, spellcheck, site routes, screenshot scrolling, external links, …                                                                                                                             |
| `src/renderer` |   121 | 34,288 | React views: `Browser.tsx` (the chrome orchestrator), sidebar/rail/shelf components, settings sections, panels (downloads, bookmarks, network), palette, reader                                                                                                                                                                                                                                        |
| `src/preload`  |    22 |  1,856 | The bridge: typed IPC surface, trackpad swipe preload, extension preload shims                                                                                                                                                                                                                                                                                                                         |

Total ≈ 613 files / 180k lines of TS/TSX.

### Tooling

- **Run/build**: `bun scripts/dev.ts` (dev), `electron-vite` builds,
  `electron-builder` for `dist:mac` / `dist:win`, `bun start` runs the built
  app.
- **Gates**: `bun fmt` / `format:check`, `bun lint` (oxlint, react rules),
  `bun typecheck` (tsc), `bun run test` (bun test, explicit file list),
  `check:dead` (unused exports), `check:bramble-quick-unlock`.
- **Tests**: ~85 `test:electron-*` scripts (one surface each: sidebar,
  multi-window, mini-window family, split view, spaces, tab groups, glance,
  extensions DNR/SW, adblock sites, certificates, reader watchers, feeds,
  safety, sqlite store/session, updates, perf …) plus `test:cli`,
  `test:electron-security`.
- **Perf**: `perf`, `perf:compare`, `test:perf`, `bench:dnr`,
  `screenshots:readme` (README screenshots in CI).
- **CI**: `ci.yml`, `release.yml`, `screenshots.yml`, `windows-build.yml`,
  `mac-uuid-test.yml`.

### Systems worth naming

Chromium webviews behind a window manager (`src/main/browser/`); a SQLite
store for sessions/bookmarks; an SSH tunnel proxy with a kill switch; a
filter-list compiler for ad blocking (with scriptlets and stats); the
extension surface (DNR, service-worker preload); Bramble (password manager)
with native messaging, quick-unlock crypto and camera permissions; the shelf
and sidebar as _native_ card chrome (`src/main/shelf*.ts`, `shelf-page.ts`)
with morph/motion in `src/shared`.

## 3. Stack B — the NSH PoC

### Files (LOC, measured 2026-12-20)

| File                                   |  Lines | What lives there                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `poc/nsh/App.tsx`                      | 11,506 | The whole frame: signals + persist/hydrate, rail/shelf/panels/toolbar/settings/diagnostics, omnibox, tabs/spaces/split, adblock UI, feeds/watchers, reader/read-aloud hooks, the menu spec, the ported pure logic (clean-link, https-only, search keywords, shelf geometry, swipe thresholds, …) |
| `poc/nsh/App.test.tsx`                 |  2,087 | 46 headless frame tests (`nsh test`)                                                                                                                                                                                                                                                             |
| `ext/.../src/macos.rs`                 |  2,734 | The native half: WKWebView delegate (favicons, popups, crashes, fullscreen KVO, swipe monitor, decide-policy, screen-share bridge), `surffish.icon`, keychain/Touch ID, storage                                                                                                                  |
| `ext/.../src/browser_import.rs`        |  1,054 | Chrome JSON / Firefox `places.sqlite` (via `/usr/bin/sqlite3 -json`) / Safari plist import                                                                                                                                                                                                       |
| `ext/.../src/site_data.rs`             |    305 | `WKWebsiteDataStore` record listing, cookie counts, per-site and global clear                                                                                                                                                                                                                    |
| `ext/.../src/ssh_proxy.rs` (+macos.rs) |   155+ | The SSH tunnel + the kill-switch `desired_config` decision                                                                                                                                                                                                                                       |
| `ext/.../src/keychain.rs`              |    149 | Quick-unlock master password / PRF device-owner policy                                                                                                                                                                                                                                           |
| `ext/.../src/lib.rs`                   |    128 | Component registration, commands                                                                                                                                                                                                                                                                 |

Crate total ≈ 4.5k Rust lines; PoC total ≈ 18.1k. Runtime: **nsh 0.10.1**
(`b799cb0`), AppKit host; the crate talks to it through `nsh-core` +
`nsh-platform-macos` + objc2 (`block2`, `objc2-app-kit`, `msg_send!`), plus
`security-framework`, `plist`, `serde`.

### Tooling

- **Gates**: `nsh check` (TS typecheck), `nsh test` (frame + crate tests,
  55 total today), `cargo check --offline` / `cargo test --offline` in the
  crate (the cache is offline: no new deps unless pre-cached), root
  `bun fmt` / `bun lint` / `bun check` / `bun run test`.
- **Run**: `bun run poc:app` → `poc/nsh/run-app.sh` (dev server + bundled
  host) ; `poc/nsh/app-bundle.sh` regenerates `Surffish.app` (Dock identity:
  wrapper bundle + runtime `applicationIconImage`).
- **No** perf harness, no screenshot CI, no per-surface test scripts — the
  55 tests are the whole safety net.

### Systems

One AppKit process hosts WebKit views; the crate is the only native code
(delegate, keychain, proxy, import, site data); storage is NSH's `Storage`
with the app's own `persist("surffish.*")` keys; ad blocking is a compiled
`WKContentRuleList`; the menu is built frame-side and gated behind a stable
spec projection (the per-frame menu-rebuild storm fix).

## 4. Correspondence map

Electron module → PoC counterpart (what a port means here):

| Electron                                    | PoC counterpart                                            |
| ------------------------------------------- | ---------------------------------------------------------- |
| `src/shared/clean-link.ts` etc.             | Same function, inlined in `App.tsx`                        |
| `src/shared/shelf.ts` / `sidebar-morph.ts`  | Ported geometry; morph is a single-surface swap (◐)        |
| `src/main/shelf*.ts` (native card chrome)   | Frame-side right-edge shelf (7a, in flight)                |
| `src/main/adblock-*`                        | Crate `RULES` + frame rows/toolbar shield                  |
| `src/main/ssh-tunnel*`, `proxy-kill-switch` | Crate `ssh_proxy` + frame banner/retry                     |
| `src/main/bookmark-import*`                 | Crate `browser_import.rs`                                  |
| `src/main/bramble-quick-unlock*`            | Crate `keychain.rs` + frame Settings rows (◐ bridge)       |
| `src/renderer` sidebar/shelf components     | Frame-side panels (rail panel, shelf panel)                |
| `src/main/browser/` window management       | One window; mini windows + spaces frame-side (◐)           |
| Chromium webview lifecycle                  | `TabWebView` in `macos.rs` (crash, wake, fullscreen hooks) |

Rule of thumb: **pure logic ports verbatim-ish; native halves are
re-implemented on WebKit primitives; Chromium-only mechanisms (DNR parity,
service workers, cast/DIAL) are ⊘ or ◐ forever.**

## 5. How the two connect going forward

- The Electron product is the **feature reservoir**: every PoC chunk starts
  from an Electron module and its tests.
- The PoC is the **future frame**: when it reaches daily-driver parity, the
  Electron renderer shrinks to the reservoir and the PoC owns the chrome.
- Shared conventions that make ports cheap: the `persist("surffish.*")`
  key space, the gate order (cargo → nsh check/test → bun fmt/lint/check/
  test), FEATURES.md as the single inventory, and the correspondence table
  above.
- The PoC does **not** import from `src/` today (it is standalone); ports
  are manual. If the divergence hurts, the first refactor is a shared
  pure-logic package both consume — `src/shared` is already written that
  way.

## 6. Gap map (what the PoC still misses)

Counts as of 2026-12-20: **68 ✅ / 14 ◐ / 8 ☐ / 4 ⊘** (FEATURES.md).

Absent (☐, Tier 4): spellcheck; network rules/overrides/mocks & HAR;
scrolling screenshots; preconnect & prerender; Cloudflare challenge
handling; Google/WebKit sign-in fixes; the Bramble host bridge; weather
forecasts.

Partial (◐, the honest ones): rail/tabs panel seamlessness (morph is a swap,
not a fly); toolbar customization (buttons, not drag); site routes
(suffix-exclusion collapse); trackpad swipe (no scroll-edge yielding); page
fullscreen (API only, no theater polling); site permissions (location rides
WebKit's prompt); read aloud (no voice/queue/PDF); PDF (viewer only); cast
(mute only); tab groups & split view (no pane/ratio management); wake
snapshots (no bitmap overlay); weather/clock (current conditions only);
Bramble (quick unlock only); library import/export (no other-browser
sources beyond the import chunk).

UI-quality debt (the user's complaints, tracked):

1. **The right-side shelf** — still unimplemented; two agent runs produced
   nothing; the brief now carries 7a's handover plan (reveal zone,
   floating/docked + pin, width clamp, header, panel specs, AI + Bramble
   panels). Third run or solo.
2. **Sidebar modes (7b)** — the segment panel dissolves into the original's
   `BrowserSidebarMode` surfaces (history/downloads/bookmarks as sidebar
   modes, extensions manager as its own surface).
3. **Rail marks** — favicon/monogram marks, state badges, active ring and
   the `+N` pin cluster landed in terra's pass; the cluster and fly-morph
   remain.
4. **Per-frame relayout** — ~33% idle CPU is the runtime relaying out the
   subtree every display cycle (engine and graph idle); menu + symbol
   storms are fixed (`7adc78c`). This is the PoC's one real perf debt vs
   Electron's 0.3% idle.

Perf comparison (2026-12-20, both dev-running, idle, one 3s sample):

| Stack          | Processes |     RSS | CPU idle |
| -------------- | --------: | ------: | -------: |
| NSH PoC        |         2 |  162 MB |     ~33% |
| Electron (dev) |        10 | 1108 MB |    ~0.3% |

The PoC is ~7× lighter on memory (one process, WebKit, no Chromium); the
CPU column is the debt above. Caveats: different sessions and pages,
dev-vs-dev, single sample.

Tooling debt: no perf harness or screenshot CI in the PoC; the offline cargo
cache blocks new crate deps; `App.tsx` at 11.5k lines is the refactor
candidate once it passes ~15k (split into modules the way `src/renderer`
already is).

## 7. Language watchlist

### blood (anomalyco/blood, 3.8k★, 2026-12-23)

A safe systems language: **zero `unsafe`**, typed effects and capabilities
(`needs`/`fails`: `Fs`, `Net`, `Tasks`, `Arena`), value semantics with
lexical ownership, incremental definition-addressed compiler, self-hosting.
The compiler is open-sourced and self-hosting (3.6M lines; a one-line
compiler change checks in ~0.2s); commits land daily (v0.0.19 as of
2026-12-23). Live pure-blood CLI tools benchmark hard: `bgrep` (faster
than ripgrep multi-core), `bfd`, `bdu`, `bjq`, `bawk`.

**The FFI story is now real** (`docs/guide/ffi.md`): `extern service`
imports declare C symbols _and Objective-C classes/selectors_;
`@objc_block` builds blocks; `@export`/`@c_fn` emit C-ABI exports;
`@repr(C)`/`abi.C` give C shapes; `blood build --emit cdylib|staticlib
--emit-header` produces loadable libraries with generated headers;
macOS arm64 and iOS/tvOS/visionos/watchos targets exist. That meets the
old triggers (open-sourced compiler + ObjC interop).

**Why it still cannot replace the crate wholesale**: the boundary that
matters is NSH's module ABI, not the language. An nshm is a _Rust crate_
registered through `#[native_module]`/`#[module]` proc macros and
statically compiled into the host (`nsh-core` has `autolib = false`, no
dlopen; `nsh add` takes crates.io/Git/directories only — all Rust).
Blood emits C-ABI libraries, which NSH 0.10.1 has no way to load. The
WKWebView/ObjC delegate layer (154 `unsafe` in `macos.rs`: objc2
protocols, blocks, thread-locals, tokio) therefore stays Rust until NSH
grows a C-ABI module ABI — the cheapest path is probably a generated C
header + dlopen, which is NSH work, not Blood work.

**What Blood can take now, without touching the nshm boundary**:

1. **The pure compute slice as a staticlib.** `build.rs` already compiles
   Objective-C via `cc`; a Blood `staticlib` with `@export`ed C functions
   slots in the same way, needing no new cargo deps (the offline cache
   stays intact). Candidates, all pure and unit-tested today: the OMSA
   store XML parsing and CRX3/CRX2 stripping, the Chrome/Brave/Edge/Arc
   and Safari import parsers, the ssh `desired_config`/route logic. The
   0-`unsafe` modules (`browser_import.rs`, `ssh_proxy.rs`) are the
   natural first ports — they are Rust today precisely because the crate
   is Rust.
2. **Tooling** (already ranked #1 in §8): `bgrep`/`bjq`/`bfd` in scripts
   and the agent workflow. Trigger: none.
3. **A future full rewrite**, if NSH ever loads a C-ABI module: blood's
   whole pitch is the unsafe ObjC surface without `unsafe`, and its
   capability model maps onto the crate's hand-rolled state
   (`DATA_STORE`, `RULES`, `LIVE_CONTROLLERS`, the kill-switch state
   machine, the proxy's Net/Fs split).

**Caveats that keep this a watch-and-port, not a migration**: pre-alpha,
no backward compatibility before 1.0, ownership-checker gaps listed in
SECURITY.md, crypto/TLS unaudited ("do not use in production"). A
partial port keeps the blast radius at the pure slice; the crate's
ObjC/tokio surface stays Rust regardless.

**Boiling the ocean (2026-12-23, after v0.0.19 — Blood's first public
pre-alpha release, 2026-12-22):**

- _Our own NSH on Blood for mac apps._ Viable shape: a Blood runtime +
  QuickJS (a C library; `nsh-core` already binds it through
  `quickjs-jit`, so re-binding in Blood is ordinary FFI) + a Blood-side
  component runtime implementing the nsh surface Surffish actually uses
  (signals, View/Text/Each/Scroll, keymap, Storage, menus) + the
  AppKit/WKWebView layer. **Not** a port of all of `nsh-core`
  (352k lines) plus `nsh-platform-macos` (91k) — that is the biggest
  ocean and only pays if nsh itself goes Blood.
- _The window question, the real fork._ Two strategies:
  1. **Blood `ui`** — GPU-drawn (wgpu), layout, text, controls, screen
     reader, animation, headless `FakeShell` tests, `ui.app`
     multi-window, `ui.desktop` dialogs/notifications, and a **window
     host ABI** (`ui_host_abi.h`, `window_host_tests.blood`) that is a
     seam for custom hosts. Browser-shaped gaps today: left mouse
     button only on desktop, canvas stroke/triangle caps, single-line
     fields mangle control characters. Embedding a WKWebView inside a
     GPU-drawn window is unproven.
  2. **AppKit-via-FFI in Blood (own thin framework)** — NSWindow/
     NSView/msg_send + WKWebView, mirroring today's
     `nsh-platform-macos` in zero-unsafe Blood. Native traffic lights,
     menus, popovers and WKWebView embedding stay natural; the cost is
     hand-writing the framework subset.
     For Surffish — a browser whose product _is_ WKWebView inside AppKit
     chrome — (2) is the honest first move; (1) is the cross-platform
     future if `ui` matures (right-click, embedding, canvas caps).
- _Update/port nsh._ The cheapest high-leverage change is not a port:
  NSH grows a C-ABI module ABI (generated header + dlopen), and Blood
  modules plug into today's NSH with nothing ported. A full nsh→Blood
  port only makes sense if nsh becomes a Blood project.
- _Cadence._ Blood moves daily (commits through 2026-12-23). Re-check
  per release, not ad hoc: watch the 1.0 compat promise, the `ui` host
  ABI maturing, ownership-checker gaps, and the TLS audit (0.0.19
  says production TLS should link an audited native library over FFI —
  which is exactly what our rustls path already is, Rust-side).
- _Ranked:_ (1) pure-slice staticlib port + CLI tools now (no risk);
  (2) one spike — embed a WKWebView in a Blood window, trying the `ui`
  host ABI first, else AppKit-FFI — which answers "own NSH on Blood"
  for Surffish; (3) if the spike wins, port the nsh surface Surffish
  uses and keep the TSX app code unchanged; (4) full nsh port or an
  NSH C-ABI only if the ecosystem demands it.

### The JS engine landscape (2026-12-23)

NSH's story today is already the "AOT" story: `nsh build` bundles the
TSX and compiles it to **QuickJS bytecode** shipped in the app — a
precompiled, tiny, fast-cold-start engine, with `quickjs-jit` adding an
LLVM JIT tier. The app layer is UI glue (signals/effects driving native
components), not number crunching; the storms we fixed were re-render
logic, not engine-bound. So the engine question is about startup,
memory and synergy, not peak throughput.

| Engine               | Embed                                                                                   | AOT story                                      | Notes                                                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QuickJS / quickjs-ng | C, tiny                                                                                 | bytecode (what nsh ships)                      | Status quo; quickjs-ng is the maintained fork                                                                                                                                                      |
| **JavaScriptCore**   | system framework on macOS/iOS (FFI from Rust/Blood is trivial); bundle on Linux/Windows | bytecode caching, LLInt/Baseline/DFG/FTL tiers | **The standout for a Blood NSH**: WKWebView content already runs JSC, so the app layer and web content share one engine and one warm JIT; fast cold start (Bun's whole pitch)                      |
| V8 (`rusty_v8`)      | C++, ~10MB+, not a system framework                                                     | code caching, WasmGC                           | Best warm throughput; overkill for glue; Chromium-parity option                                                                                                                                    |
| Hermes               | small, AOT bytecode                                                                     | AOT, no JIT                                    | Deterministic startup, weak warm loops; RN-proven                                                                                                                                                  |
| Bun                  | executable, not an embeddable library                                                   | —                                              | Leverage is **build-time** (bundler/transformer/test runner — already used on the Electron side), not runtime; `bun:ffi` is JS→native, so "Bun as the NSH host" is really the Electron model again |
| WasmGC (TS→Wasm)     | any Wasm engine                                                                         | AOT-ish                                        | Engine-agnostic and watchable, but JSX/signals/native-component interop across the Wasm boundary is awkward today                                                                                  |

**Recommendation:** keep QuickJS-bytecode for the current NSH. For a
Blood-built NSH, prefer **JavaScriptCore via the system framework** on
macOS/iOS (engine synergy with WKWebView, fast cold start, zero-size
FFI), with quickjs-ng as the cross-platform fallback and V8 only if warm
throughput ever matters. Bun stays build-time tooling.

### The new stack for Surffish and our other mac apps (2026-12-23)

**Shared base for every mac app: Blood + `ui` (+ `ui.desktop`).** Blood
gives zero-unsafe systems code, a self-hosting compiler with ~0.2s
incremental checks, capabilities/effects for testable services, and
cdylib/staticlib C-ABI FFI. `ui` gives GPU-drawn windows, layout, text,
controls, screen reader, animation, headless `FakeShell` tests, and a
macOS-only `frost` style (native blur); `ui.desktop` adds native file
dialogs, dock badges, notifications, clipboard and a Darwin Keychain
shim, all over a C ABI host seam with per-OS FFI rules. For the small
utilities and menubar apps, that is the whole stack — no QuickJS, no
hand-written AppKit.

**Correction to the AppKit framing:** AppKit-FFI is _not_ for blur or
prettier UI (`ui` already has those on macOS). It is for the
browser-specific platform surface `ui` lacks today: embedding a
WKWebView (the product), right-click context menus (desktop `ui`
delivers left button only), the native menu bar, NSPopover, and IME /
scroll fidelity. Traffic-light window chrome is an open question the
spike answers via `ui`'s window host ABI.

**Surffish specifically: Blood + QuickJS-bytecode + an AppKit-FFI window
shell.** The browser's product is WKWebView inside AppKit chrome and its
UX is right-click/scroll/IME-heavy — exactly where `ui` is weakest. So
the shell is NSWindow + WKWebView + native menus/popovers in zero-unsafe
Blood (mirroring today's `nsh-platform-macos`), the app layer stays
TSX-on-QuickJS-bytecode (the proven AOT story), and `ui` is adopted for
chrome surfaces only if the WKWebView-embedding spike shows it can host
the web view. Engine upgrade path: JSC (system framework, WKWebView
synergy) when the app layer ever needs warm-JIT; V8 only for Chromium
parity; Bun stays build-time tooling.

**Migration shape:** new mac apps start on Blood + `ui` immediately;
existing apps (ActionPulse, MenuBarApp, …) migrate when touched;
Surffish's shell ports to Blood when the spike lands. The zero-unsafe
rule retires the objc2 pain (the `msg_send!` type-code crashes, the
`TIFFRepresentation` selector hunt) that this crate has paid for years.

### rattle (anthropics/rattle, 22.9k★)

A research-preview, dependently-typed Rust-like language: `requires`/
`ensures` contracts proved in AnTT (a cubical type theory with 230k
translated Mathlib theorems), verified self-hosted O3 backends, verified
zlib and ray tracer, a formal x86+Linux model, <100ms incremental builds.
Explicitly **not maintained, not accepting contributions**, x86-64 Linux
only, trusted-base holes listed.

**What it could replace here**: the _pure_ core — the browser-import parsers,
site-data attribution, the ssh state machine, `desired_config`,
`clampShelfWidth`, swipe thresholds — code we test by hand today and could
prove with contracts. Its incremental-build story also targets the compile
pain (host rebuilds, not cargo check).

**Triggers to revisit**: an arm64/macOS target (our host is arm64 — nothing
embeds until then); resumed maintenance; or stealing just the idea (write
contracts for the pure modules first in tests, prove later).

### the nsh runtime itself

Every native primitive the runtime grows (menu gating, shelf/sidebar card
chrome, window management, storage) is crate surface that disappears
_without another language_. On each nsh minor bump, read the release notes
and delete what it now owns. This is the cheapest "replacement" on the list
and the one to check first.

## 8. Where Rust could stop being Rust — the spaces, ranked

1. **Tooling/CLI** (no Rust change): blood's `bgrep`/`bjq`/`bfd` in scripts
   and the agent workflow. Trigger: none — install when useful.
2. **The runtime absorbing native primitives** (delete, not replace):
   trigger: each nsh minor bump.
3. **Pure logic proofs** (rattle): port the pure modules, prove contracts.
   Trigger: arm64 target or maintained rattle.
4. **FFI glue** (blood): rewrite `macos.rs`'s unsafe surface in zero-unsafe
   blood. Trigger: open-sourced compiler + ObjC interop demo — **both met
   (2026-12-23)**; the remaining blocker is NSH's Rust-only nshm ABI, not
   Blood. First port candidate: the pure modules (`browser_import.rs`,
   `ssh_proxy.rs`) as a Blood staticlib linked through `build.rs`.
5. **A headless service layer** (if the PoC ever needs one): crate today;
   node or a blood service only if the frame outgrows it. Trigger: a second
   consumer of the native services appears.

## 9. Review cadence

Revisit this doc when: the blood compiler drops; rattle grows a target or
maintenance; nsh has a minor bump; 7a/7b land; `App.tsx` passes ~15k lines
(split it); or the perf table changes materially (add a perf harness to the
PoC when it does).
