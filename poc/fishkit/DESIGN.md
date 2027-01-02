# FishKit Lab — Mac architecture

## 1. Baseline and constraints

Target Apple Silicon, macOS 26+ for the WebExtension cohort, including
macOS 26 for native glass. Verify actual SDK availability per selector and
runtime; record unsupported configurations. No Intel promise. Pin an
installable Blood compiler and matching packages. The skeleton uses
[v0.0.19](https://github.com/anomalyco/blood/tree/v0.0.19), UI revision
`2d107f137191b2c89b36998034017627a48fbf34` in the workspace `package.lock`.
The following earlier dev snapshot informed the design. Recheck APIs
against the lock before writing a patch. The project currently declines
outside PRs: budget for local maintenance and retest every upgrade.

- [Mac shell](https://github.com/anomalyco/blood/blob/de529135f8a4a2a4536c715f59c16a7a9ad54d50/pkg/ui/mac/shell_mac.m):
  `blood_ui_set_glass`, `NSGlassEffectView`, `NSVisualEffectView`, Metal and overlay views.
  A symbol in host source does not establish a supported Blood API.
- [UI manifest](https://github.com/anomalyco/blood/blob/de529135f8a4a2a4536c715f59c16a7a9ad54d50/pkg/ui/package.blood):
  Mac shell, Metal and accessibility bridges are Objective-C. Check the
  resolved build for additional dependencies. [UI limits](https://github.com/anomalyco/blood/blob/de529135f8a4a2a4536c715f59c16a7a9ad54d50/pkg/ui/README.md)
  include left-button-only desktop input and bounded overlay frost.
- [FFI guide](https://github.com/anomalyco/blood/blob/de529135f8a4a2a4536c715f59c16a7a9ad54d50/docs/guide/ffi.md)
  and [security notes](https://github.com/anomalyco/blood/blob/de529135f8a4a2a4536c715f59c16a7a9ad54d50/.github/SECURITY.md):
  pre-alpha, ownership checks incomplete, native code trusted. Keep transport,
  authentication and key management on established OS APIs. Never implement
  cryptography or TLS in this experiment.

**Rust policy.** Zero first-party Rust; no Cargo, rustc, NSH, Tauri, Rust
bindings or vendored Rust archives in the Lab build. Audit transitive source,
prebuilt objects, static and dynamic dependencies, including optional builds.
Report build tools separately from shipped code. Apple frameworks and the
internals of vendor toolchains are external boundaries; do not claim to have
audited their implementation. Unknown binary provenance means **unverified**.
Historical Rust in this monorepo and the separately built NSH comparator
stay outside the Lab dependency graph. A newly required Rust dependency
stops that route for review; never silently reintroduce it.

## 2. What lives where

Current and proposed layout under `poc/fishkit/`:

```text
core/                Blood reducer and C ABI exports
lab/                 Swift AppKit host, interop and Swift control
window/              Blood UI standalone host experiment
tests/               headless Swift and cross-language tests
lab.sh               local build and package runner
kit/ui/              tokens, geometry, Blood views, accessibility identities
kit/mac/             shared Swift/AppKit services if a second consumer needs them
kit/web/             Blood tab policy, profiles, extension and blocking policy
kit/js/              optional QuickJS C adapter and trusted app bundle
fixtures/            owned test pages, extension probes, deterministic rules
tools/               standalone build, bundle, checks, evidence runner
examples/status/     second consumer: menu bar utility
out/                 ignored build products, profiles and local evidence
```

Blood owns state transitions, layout, policies, configuration and orchestration.
Prefer Swift for Apple protocols, using Objective-C/C for gaps only. ARC adapters own delegate protocols,
object graphs, weak references, completion blocks and OS callbacks. Keep
feature decisions out of Objective-C. `ui.desktop` is optional for supported
desktop operations. Use Foundation for initial small versioned settings
(atomic replacement, defaults on absent data, quarantine corrupt files).
Defer SQLite until history or a second workload needs queries.

**Process model:** one application process with one main-thread AppKit event
loop and WebKit-managed content/network/GPU processes. No background server
in the shipped app. The test runner can own a loopback fixture server. Bun
may orchestrate builds and tests; the base `.app` must run without it.

## 3. Window and rendering decision

**A — Blood-owned window.** The pinned package provides the required
accessor in `mac/ui_abi.h`. `window/main.blood` opens `ui.Window`, reserves
the page with `View.surface` and passes `host_handle()` into `PageHost.m`.
`blood_mac_nswindow` returns an autoreleased object under a host borrow.
The adapter attaches the native siblings on the main thread and detaches
them before host shutdown. `blood_ui_set_glass` drives the actual macOS
host. Sibling hit testing and responder routing exist in `shell_mac.m`;
their live behavior still needs verification. The app compiles with zero
upstream modifications. On a lock change review the header path, native
view order, geometry, accessibility and event delivery together. Check
upstream licensing before redistribution. Never retrieve windows by title, rely on
`keyWindow`, use test-only setters, swizzle classes or edit the global SDK.

**B — Swift-owned window, Blood core.** Begin with the working static-library
boundary and native AppKit controls. Probe the reverse direction: render a
single Blood sidebar inside a Swift-owned child view next to WebKit. Require
one event loop, explicit sizing and invalidation, accessibility and safe
teardown. If no supported surface exists, keep native chrome and the Blood
reducer. Never run `ui.app.run` inside `NSApplication.run`. On 0.0.19,
`Window.adopt` resolves an existing Blood shell via `blood_ui_adopt`.
`present_offscreen` skips the window drawable; neither API creates a live
interactive Blood view in a Swift-owned NSWindow. F1B therefore uses the
native control fallback with no renderer fork.

**C — Pure Swift control.** Same views, data and OS, no Blood code linked.
Keep this deliberately tiny. Its purpose is to isolate ABI issues from
host and WebKit behavior. Compare actual failures in A/B/C before extending
the framework. Swift owns the UI objects; only one reducer controls any
given app. Do not add a parallel Effect UI or JavaScript state loop.

**Glass reference:** [Vetro](https://github.com/ParkerrDev/vetro) is a
Hyprland compositor plugin for Omarchy. Its live adjustment and hold-to-
compare interaction inform the Lab's material selector. Neither its plugin
nor its installer belongs in this Mac build. Use public AppKit materials;
future tint previews affect only the Lab. No private WindowServer calls,
desktop capture, simulated refraction or screen-recording permission.

Logical back-to-front composition:

1. Transparent full-size content window with native traffic lights; keep
   system titlebar hit regions, hide title text. One material behind the
   entire content region. Prefer system glass on 26+, sidebar material with
   behind-window blending on 15.x; opaque high-contrast fill for Reduce
   Transparency. Respond to accessibility and appearance changes live.
2. Transparent chrome with one coordinate system for toolbar/rail/page.
   Metal clears unused pixels to transparent. No double tint, opaque root
   layer, per-panel backdrop seams or desktop screenshots as blur.
   Metal `frost` is an overlay effect, not proof of window vibrancy.
3. Native clipped page container as a sibling above chrome in its assigned
   rect. WebKit handles scrolling, selection, IME, page context menus and
   accessibility. Never render page snapshots as the interactive browser.
4. Native popovers/menus or a verified separate overlay above WebKit. Only
   visible overlay bounds consume events; test click-through after dismissal.
   Keep controls out of window drag areas. Forward secondary/middle clicks
   for chrome only where the Blood host lacks them.

**Reference geometry:** start dark, 1100×760 pt. One 37 pt toolbar, native traffic-light safe area
(reference navigation starts near x=82; measure actual buttons), 27 pt
mounted address field, ~380 pt resting width constrained by available space,
expand on focus. Back/forward, shield, extension action, shelf and overflow.
Tabs in left rail only. Pinned/hover panel pushes page over 380 ms; reduce
motion skips animation. Width is resizable and persisted. Rounded inset page,
right shelf smoke panel, New Tab with a local photo and search. Use SF
Symbols where available, labeled fallback otherwise. No live weather or feeds.

Calculate rectangles in top-left logical points once per layout revision.
Convert to AppKit's flipped/unflipped coordinates once in the adapter; round
edges at backing scale, clamp negative space, disable implicit layer actions.
Apply Metal and native frames in the same main-thread update, including live
resize, display scale changes and fullscreen. Never recreate a page or field
on a geometry change. Stop frame callbacks when idle.

## 4. State and native boundary

These are **proposed contracts**, not existing Blood API names:

```text
State   = windows, profiles, tabs, activeTab, panelWidths, material, shield, extensions
Tab     = id, generation, profile, kind(new|web|extension), url, title, loading, historyFlags
Action  = New | Select | Close | Navigate | Back | Forward | Reload | Resize | SetShield | InvokeExtension
Effect  = CreatePage | SetFrame | Load | Focus | ApplyPolicy | PresentAction | DestroyPage | Persist
Event   = Ready | Navigation | Title | History | Popup | RuleResult | ExtensionResult | Terminated | Closed
Envelope = windowId, tabId?, generation, requestId?, revision?, payload
```

Pure transition `(state, action/event) → (state, effects)`. Use monotonic
IDs and generation checks; revisions reject stale geometry/rule compiles.
No native pointers in state. Export a versioned C header for operations that
need adapters: opaque integer handles, fixed-width enums, explicit lengths,
bounded UTF-8, status codes, version/size checks. Caller owns input until
return; copy for async use. Queue owned event payloads, drain on main loop,
release exactly once. No cross-boundary unwinding. Follow the pinned runtime's
thread entry/trap rules. Keep deterministic fixtures for malformed payloads,
late callbacks, duplicate completions and closure during navigation.

The F0.5 ABI lends Blood a seven-word `UInt32` snapshot for one synchronous
transition: clock, selected ID, rail flag and two `(tab ID, pending request)`
pairs. Zero is reserved for absence. Reopening a slot allocates a fresh ID;
a navigation consumes another generation from the same clock. Exhaustion
rejects allocations. Swift keeps the `WKNavigation` object until completion,
replacement or cancellation; an old object cannot claim the latest token.
Only the `.commit` command can settle a matching completion. Closing removes
the identity before detaching the delegate. This Lab has a two-slot limit.
Use a versioned variable-length snapshot before lifting that limit.

Keep one authoritative model. Inject fake filesystem, clock and WebKit
service results in headless tests. Blood `verify` currently covers tab
closure and selection; extend to profile separation, stale rule compilation
and disabled extension privileges when those services exist. An exhaustive
finite model proves only its specified properties under its stated bounds.

ARC retains delegates for each live view. Main thread owns AppKit/WebKit.
Answer policy callbacks exactly once, including cancellation, with deadlines
and safe defaults. Never synchronously wait on Blood/JS from a WebKit
callback. Invalidate generation before teardown, cancel outstanding work,
resolve pending decisions, detach observers/message handlers/delegates,
dismiss popovers, remove the view and release handles. No state mutation
from a stale callback. Track live pages, observers and pending requests.

## 5. WebKit and extension model

- Unique bundle ID (proposed `com.pylotlight.fishkit.lab`), isolated app
  support directory and per-run profile. Ephemeral website store by default;
  dedicated persistent test profile for relaunch tests. Never open production
  cookies, Keychain groups, browser profiles or user extension directories.
- Per profile: data store, `WKWebExtensionController`, extension registry,
  rule manager. Per page: configuration, user content controller, delegates
  and web view. Attach store, extension controller and applicable rules
  **before** first load. Honor WebKit-supplied configurations for new views;
  verify profile ownership or decline. Keep inactive pages alive initially.
- Route HTTP(S) internally; constrain local fixtures to controlled origins.
  Reject arbitrary file access, untrusted custom schemes and unsolicited
  external launches. Only route `webkit-extension:` URLs to a matching loaded
  context with a legitimate extension request. No universal app bridge
  exposed to page scripts. Preserve default certificate checks: an
  unverifiable chain asks once per host, and Continue records the host in
  `fishkit.certTrustedHosts` so later loads skip the prompt. If that load
  still fails, the error page offers **Allow**, which records the same host
  exception and reloads over HTTPS.
- Implement the window/tab/action/controller delegates required by the
  pinned SDK. Stable extension identifier, explicit permissions/host grants,
  allowlisted local packages, profile isolation. Record unsupported manifest
  entries and APIs. Handle existing and later tabs, active-tab changes, action
  icon, anchored popup, New Tab without a page, options in a tab, unload,
  disabled state and restart. Avoid duplicate contexts and orphan anchor tabs.
- Test Bramble as an unmodified, versioned fixture first. Separate popup,
  options, content-script handshake, synthetic fill, extension WebAuthn,
  app-managed quick unlock and native messaging. Never weaken RP checks,
  strip RP IDs or inject credentials. A separate native adapter requires
  explicit scope, trusted extension identity and a security review. See
  [Bramble notes](../../docs/bramble-quick-unlock.md) and [NSH evidence](../nsh/CHECKLIST.md).
- Native blocking: compile a small generated JSON `WKContentRuleList` via
  `WKContentRuleListStore`, version by content, install before requests.
  Scope per-site exceptions to the top-level site, handle redirects and
  prevent cross-tab leakage. Keep last known good rules on compile failure;
  report errors. Explicit reload for already-loaded resources. Count rules
  separately from observed blocked requests. Later try a bounded filter
  subset; report unsupported options. uBlock Origin Lite is a separate
  WebExtension/DNR experiment with native blocking off.
- F21 bounded non-rule subsets: `##+js(...)` scriptlets compile into a
  page-JS bundle injected after the shield scriptlet, `$removeparam=`
  compiles into navigation rules the page host applies before a load
  commits, and `#$#` compiles to native hide rules or an injected
  `<style>`. The YouTube scriptlet stamps `isInlinePlaybackNoAd` onto
  player requests and scopes its cosmetic sweep inside `<ytd-app>` so
  YouTube's detection bait trees stay visible. Userscripts load from the
  profile's `userscripts` folder with `@match`/`@exclude`/`@run-at` and a
  `GM_*` localStorage shim. Filter lists auto-refresh when stale and every
  8 hours. Per-site exceptions are a variable-length list with a settings
  ledger; `redirect`/`csp`/`method` stay DNR-only (uBOL covers them).

## 6. Optional QuickJS and product boundary

Only after the pure Blood baseline. Pin the C engine and compiler together;
build a trusted local TSX fixture with an explicit JSX factory, transform
with Bun, compile with matching QuickJS tools. No Rust bindings or NSH
bytecode. Start with a text label, button, keyed list, signal update and
one native action. Diff stable IDs into the same reducer; no direct native
pointers. Bound memory, stack, job batches and execution time. Surface errors
and tear down jobs/handles at shutdown. No remote scripts, `std`/`os` access
or page/extension code in this context. WebKit runs its own page JS.

Compare against the same Blood-only interaction. Inventory NSH imports,
signals/effects, keyed identity, storage and native commands before proposing
any TSX port. Preserve pure TypeScript where useful. Do not assume existing
NSH UI files can run unchanged. Keep QuickJS optional if the reuse measured
on one real component does not justify the added runtime.
