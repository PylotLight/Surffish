# FishKit for macOS — Surffish feasibility study

Design and implementation handoff · 2026-12-23 · **Skeleton builds; window tests pending.**

Build a small standalone Mac browser named **FishKit Lab**. Find out whether
Blood can own the application, draw the Surffish frame over real macOS
materials, and host WebKit with useful extensions without shipping Rust.
The first deliverable is a working browser slice and a record of what broke.
Extract reusable packages after a second small Mac app actually consumes them.

1. [Design and interfaces](DESIGN.md) — what owns each object, where to extend Blood, fallback decisions.
2. [Implementation queue](BUILD.md) — assign **one ticket at a time**, starting with F0.
3. [Acceptance and evidence](TESTS.md) — independent claims, negative controls, manual checks and migration criteria.

## Scope

Branch `poc/fishkit-lab` starts at `poc/nsh-app` commit `2d84275`.
Keep Electron and [NSH](../nsh/README.md) intact as references. The original
design draft on `poc/fishkit-macos` predates this base. Use this branch's
documents. Obtain a matching NSH reference capture and record its revision
before claiming equivalence. Keep Lab evidence in [RESULTS.md](RESULTS.md).

## Build the three probes

Apple Silicon, macOS 15.4+, Swift 6 and a macOS 26+ SDK. From `poc/fishkit/`:

```sh
bash lab.sh bootstrap  # local, SHA-256 checked Blood 0.0.19; first use only
bash lab.sh doctor
bash lab.sh test       # headless; no window launches
bash lab.sh control    # out/FishKitControl.app, Swift only
bash lab.sh build      # out/FishKitLab.app, Swift calls Blood
bash lab.sh window     # out/FishWindow.app, standalone Blood UI; first fetch needs network
bash lab.sh inspect    # inventory, not a full supply-chain audit
```

The control also builds without bootstrap. The first test run may need
network access to fetch the locked `verify` test package. All three bundles are locally
ad hoc signed. Open manually in Finder. Each Swift host starts with two local pages in
an ephemeral store. Type in the page, scroll, change tabs, expand the rail
and compare materials over the same wallpaper. Close a page with × and
reopen with +; the replacement should start fresh. Both slots can be empty.
The stop button cancels an in-flight navigation. Auto selects system glass
on macOS 26+ and vibrancy on earlier systems. Reduce Transparency wins
over all choices. Test only with disposable data. The third probe uses
Blood's window loop with a sidebar toggle; it has no WebKit integration yet.
The two Swift apps share the same native views so their only experimental
difference is the reducer. No renderer choice has been made.

**F2 decision:** compare window ownership and input before moving to extensions.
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
