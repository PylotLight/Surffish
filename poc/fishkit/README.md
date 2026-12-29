# FishKit for macOS — Surffish feasibility study

Design and implementation handoff · 2026-12-23 · **Three WebKit probes build. Blood-owned Surffish (`out/Surffish.app`) is the primary route; real-window checks remain manual.**

Build a small standalone Mac browser named **FishKit Lab**. Find out whether
Blood can own the application, draw the Surffish frame over real macOS
materials, and host WebKit with useful extensions without shipping Rust.
The first deliverable is a working browser slice and a record of what broke.
Extract reusable packages after a second small Mac app actually consumes them.

1. [Design and interfaces](DESIGN.md) — what owns each object, where to extend Blood, fallback decisions.
2. [Implementation queue](BUILD.md) — assign **one ticket at a time**. Review F2 before F3.
3. [Acceptance and evidence](TESTS.md) — independent claims, negative controls, manual checks and migration criteria.
4. [Migration inventory](MIGRATION.md) — NSH checklist mapping, gate decisions and the next bounded port.
5. [Fish Apps Guide (Surffish reference)](FISH_APPS_GUIDE.md) — architecture, startup/CPU perf patterns, and migration checklist for updating other Fish apps.
6. [`fishkit_ui` Component Reference](kit/ui/README.md) — complete standalone Liquid Glass UI kit API, tokens, scaffolds, and minimal app template.

## Scope

Branch `poc/fishkit-lab` starts at `poc/nsh-app` commit `2d84275`.
Keep Electron and [NSH](../nsh/README.md) intact as references. The original
design draft on `poc/fishkit-macos` predates this base. Use this branch's
documents. Obtain a matching NSH reference capture and record its revision
before claiming equivalence. Keep Lab evidence in [RESULTS.md](RESULTS.md).

## Build the three probes

Apple Silicon, macOS 26+, Swift 6 and a macOS 26+ SDK. The full check uses
Bun for every local tool — the proof-of-concept carries no Python files —
and `lab.sh budget` enforces the Swift/Blood replacement budget. From
`poc/fishkit/`:

```sh
bash lab.sh bootstrap  # local, SHA-256 checked Blood 0.0.26; first use only
bash lab.sh verify     # tests, fixtures, three signed builds, audit and report; no GUI
```

Individual commands:

```sh
bash lab.sh doctor
bash lab.sh test       # headless; no window launches
bash lab.sh control    # out/FishKitControl.app, Swift only
bash lab.sh build      # out/FishKitLab.app, Swift calls Blood
bash lab.sh window     # out/Surffish.app, the Blood-native Surffish browser; first fetch needs network
bash lab.sh verify     # workspace tests, three signed builds, audits and report
bash lab.sh inspect    # inventory, not a full supply-chain audit
bash lab.sh audit      # check all built bundles and object maps, write out/audit.json
bash lab.sh budget     # enforce the Swift/Blood replacement budget (see RESULTS.md)
bash lab.sh test-session # headless PageHost session save/load probe
bash lab.sh test-omnibox # headless PageHost omnibox inline URL completion probe
bash lab.sh test-wake   # headless sleep/wake paint-overlay timeline probe
bash lab.sh test-freshnav # headless fresh-navigation paint-overlay timeline probe
bash lab.sh test-glance # headless glance/peek paint-overlay timeline probe
bash lab.sh test-newtab # New Tab icon-only favourites probe + render
bash lab.sh test-stores # synthetic WebKit cookies; temporary UUID store removed on exit
bash lab.sh test-blocking # offscreen WebKit A01-A03 blocking probe against loopback fixtures
bash lab.sh test-extensions # offscreen WebKit X01-X04 local extension probe
bash lab.sh test-host-extensions # Swift-host registry probe against the fixture
bash lab.sh test-real-extensions # stage and classify pinned Bramble + uBlock Origin Lite
bash lab.sh test-js      # QuickJS bridge: J01 counter, J02 NSH component port + cost report
bash lab.sh status     # out/FishStatus.app, menu-bar-only F7 utility
bash lab.sh perf       # five fresh launches per build; writes out/perf.json
bash lab.sh report     # print current hashes and outstanding acceptance cases
bash lab.sh fixtures   # optional loopback site for manual comparison, 15 min max
```

The control also builds without bootstrap. The first test run may need
network access to fetch the locked `verify` test package. All three bundles are locally
ad hoc signed. Open manually in Finder. Each Swift host starts with two local pages in
an ephemeral store. Type in the page, scroll, change tabs, expand the rail
and compare materials over the same wallpaper. Close a page with × and
reopen with +; the replacement should start fresh. Both slots can be empty.
The stop button cancels an in-flight navigation. Auto selects system glass
on macOS 26+ and vibrancy on earlier systems. Reduce Transparency wins
over all choices. Test only with disposable data.

**Surffish** owns its window through Blood `ui.Window` and draws the chrome
in Metal. `core` and `window` form one Blood workspace, so Surffish uses the
same tested tab reducer as the Swift hosts. A small ARC adapter creates and
retires native WebKit pages on demand and attaches them to that window.
Try Sidebar, Shelf, the material cycle, Open/Close tab, Back/Forward/Reload/Stop,
the ephemeral/persistent profile switch, Shield on/off, per-site exceptions,
and Browser → Page Details. To clear
the persistent test store, close both tabs and use Browser → Clear Test Site
Data. Surffish starts in the persistent Personal profile.

**FishKitLab** and **FishKitControl** use the same Swift views with different
reducers. They add close/reopen, hover and pin, resizing, retry, a diagnostics
shelf, native shield on/off with per-site exceptions, and opt-in persistent
test profiles. Browser → Switch Test Profile
closes all tabs; reselect persistent after relaunch to reopen that store.
The diagnostics shelf clears only the selected test store.

Follow [the comparison run](COMPARE.md) for keyboard, layering, screenshot
and storage checks. The tracked checkbox list is
[`docs/fishkit-manual-checklist.md`](../../docs/fishkit-manual-checklist.md).
The Lab is experimental: keep real credentials and
production profiles out of all three apps.

**F2 decision:** continue with Blood-owned Surffish as the primary route.
FishKitLab remains the Swift + Blood fallback and comparison host. If live
checks expose a focus, IME, overlay-order, clipping or resize failure that
needs a renderer fork or competing event loop, switch to FishKitLab rather
than patching Blood. See [results](RESULTS.md).
**First browser milestone:** one arm64 `.app`, Blood state transitions, real window,
continuous native backdrop, fixed toolbar, expanding rail, address field,
two independent WebKit tabs, local navigation, one blocked resource and
one working local extension action. No NSH, Electron, Cargo, Rust runtime
components, JS chrome engine or online account required.

**Decision milestone:** compare real Bramble and uBlock Origin Lite behavior,
accessibility, input, lifecycle and process-tree costs; try a second menu bar
utility and a separately selectable QuickJS build. Decide which pieces can
replace NSH. A failure is a useful result if reproduced and attributed.

**Deferred:** Android and all other platforms, full NSH compatibility, a
renderer rewrite, general extension marketplace, production password vault,
public releases and automatic replacement of any installed Surffish app.
No mobile abstractions or Android toolchain in this project.

## What to report

Record separate verdicts for **Blood UI**, **Blood + AppKit**, **WebKit
compatibility**, **Rust removal** and **optional TSX reuse**. For example,
if AppKit succeeds where `ui` cannot embed views, keep Blood and the native
host under consideration. If an extension fails in both hosts on the same
OS, investigate WebKit and the package before changing the UI framework.
Keep NSH available until the replacement meets the relevant product gates.
