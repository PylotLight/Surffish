# FishKit Lab evidence

2026-12-23 · `poc/fishkit-lab` skeleton over `2d84275` · Apple Silicon,
Swift 6.4.4, SDK 27.3, Blood 0.0.19 (`54f5e63e`). Run the commands in
[README](README.md) from this directory. Generated artifacts live under `out/`.

| Probe    | Observed                                                                                                                                                   | Still open                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| F0 / B01 | Generated C header + Apple arm64 static archive. Swift-only, Swift/Blood and standalone Blood UI bundles compiled and locally signed. Clean replay passed. | Independent machine replication.                                                  |
| F0 / B02 | Manual pending.                                                                                                                                            | Finder launch, quit, reopen, persistent setup checks.                             |
| F0 / B03 | All three app inventories passed; no project Rust or Cargo step. Unexpected archive rejected in a disposable bundle.                                       | Compiler/runtime and Apple SDK internals remain trusted inputs.                   |
| F0.5     | Three Blood tests passed. Both headless host variants passed lifecycle, delayed callback and material tests.                                               | Live WebKit event delivery belongs to W04.                                        |
| F1A      | Unpatched Blood window, glass control and dynamic WebKit siblings linked from one workspace. Six Blood tests passed, including 100 tab/profile cycles.     | Metal composition, input handoff, accessibility, contrast and live layout.        |
| F1B / F2 | Native Swift chrome kept after checking reverse embedding. Two Swift variants build with profile, popup, observer and retry paths.                         | Real navigation, error handling, session persistence, screenshots and R/W matrix. |

Replayed `bootstrap`, `test`, `build`, `control`, `window` and `audit` from a temporary
source copy excluding `out` and `.blood` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`.
Neither Cargo nor rustc was available on that PATH. All commands passed,
including archive checksum and signature checks. Machine-level caches remained
available. `otool -L` showed only system libraries for all three executables.
`tools/audit.ts` checks compiler and Metal library digests, package origins,
Swift and Blood link input categories, four native host object markers,
signatures, resources, linked frameworks and common Rust symbols. It
rejects unknown object categories. It cannot prove the source language of
every byte or detect tampering by a compromised compiler. Reproduce this
on a second system before drawing distribution conclusions.

## F0.5 — bounded state checks

`bash lab.sh test` exercises the real reducer through the generated header
and a separate Swift control. Cases include closing during a load, reusing
a slot, superseding a request, wrong-tab tokens, cancellation, duplicate
completion, background completion and reopening after the last close.
The ABI test also checks short, inconsistent and exhausted snapshots.

`verify` exhaustively explores two reusable slots with at most four
allocations total (opening a tab and starting a load each cost one).
Rail changes, selection, closure, cancellation and completion remain
available at the bound. The production model must return `Proved`; a
truncated search fails. A nonempty model must have a selected live ID;
completions must preserve both slot IDs. Negative control: open ID 1,
begin request 2, close ID 1, deliver completion (1, 2). The deliberately
broken test model recreates ID 1 and trips the invariant. The production
model leaves the empty snapshot unchanged. This does not test real input,
timing or WebKit process failures.

## F1 and F2 — what actually ran

- Blood `ui.FakeShell` and `ui.OutlineText`: all 12 committed page slots
  matched expected x/y/width/height for 800, 1100 and 1440 pt widths and
  four sidebar/shelf states. This checks the Metal scene's intended rect;
  the AppKit child must still be compared on screen.
- Swift and Swift + Blood: 36 frame layouts per target, typed URL and popup
  policy, material selection, and 1,000 request-double lifecycles each.
  Superseded loads did not consume the new token. Closed and cancelled
  handles released. Isolated-world favicon callbacks reject stale document
  generations. These are headless tests, not the real WebKit soak.
- Loopback fixture server: no-store pages, redirect, invalid method and
  missing route tested; server stopped after the test. Visit counter,
  popup, clipboard, focus and slow page behavior remain manual.
- `test-stores` exercised real `WKHTTPCookieStore` instances without a
  window. Clearing one ephemeral store preserved the other's cookie. An
  initial unbundled immediate-exit probe missed the persistent cookie and
  crashed during removal; the generated store was subsequently removed.
  With a dedicated probe identifier, three seconds after each mutation
  and WebKit initialized before cleanup, separate processes observed the
  cookie, cleared it, confirmed absence and removed the UUID store. This
  leaves immediate-quit durability, app profile switching and DOM storage open.
- `bash lab.sh verify` passed including signing and report validation.
  No windows launched. No adblock, extensions, Bramble or performance claims.
- Workspace migration: `core` and `window` share one root `workspace.blood`
  and `package.lock`; the native header path resolves from that root. A
  clean copy with no `out` or `.blood` built all three signed bundles,
  passed six Blood tests and the inventory with no Rust toolchain on PATH.
- Dynamic FishWindow: close/reopen and profile switch retire old page
  identities, remove the native surface when no tab is selected, and create
  fresh WebKit views. Error/retry, stop, persistent test profile and clear
  site data paths compile and pass strict Objective-C checks. Live behavior
  is still pending the manual checklist.

## F3 — native blocking (headless probe)

- `window/ShieldRules.{h,m}`: `FishRuleManager` compiles a content-hash
  versioned `WKContentRuleList`, retains the last valid revision on compile
  failure, and rejects completions from superseded generations.
  `FishShieldSettings` persists the shield bit and up to four host-ID
  exceptions (FNV-1a of the normalized hostname; no hostnames stored).
- Fixture server gained `/guard/` pages plus a per-run request ledger
  (`/guard/ledger`) and accepts both `127.0.0.1` and `localhost`.
- `bash lab.sh test-blocking` drives real offscreen `WKWebView`s:
  A01 shield off → on → off shows candidate script/image requests in the
  ledger only when unprotected, with the control script always served and
  the cosmetic element hidden only when protected. A02 checks per-host
  exception persistence across recreated settings, tab separation and a
  redirect target staying protected. A03 checks bad-JSON retention,
  out-of-order stale compile rejection via an injected compiler, and
  toggling during a slow navigation followed by reload.
- WebKit content-rule regexes reject alternation (`(ad.js|pixel.png)` and
  `(\?|$)` both failed compilation); the default rules use one anchored
  prefix rule per resource.
- App integration: all three hosts own a `FishRuleManager` and persisted
  `FishShieldSettings`. FishWindow keeps shield/exception state in Blood and
  saves it through the native adapter; the Swift hosts own the same state in
  AppKit. Toolbar and shelf expose Shield and per-site exceptions, navigation
  applies the compiled list before each top-level request, and diagnostics
  report rule readiness and the exact failure. The layout ABI carries shield
  and four host-ID exception slots; the audit recognises the new object.
  App-level A01–A03 remain manual.

## F4 — owned local extension (headless probe)

- `fixtures/test-ext` is an owned MV3 fixture with a content script,
  non-persistent service worker, action badge/title, popup, options page and
  icons. `fixtures/test-ext-invalid` supplies the negative manifest case.
- `bash lab.sh test-extensions` loads it through
  `WKWebExtensionController` into offscreen WebKit tabs:
  - X01: stable identity, one context per load, duplicate-load error,
    explicit grant and denial, and invalid/missing manifest diagnostics.
  - X02: per-tab run nonces, content → worker → app → worker → content
    round trip, denied-host non-injection and activation without crosstalk.
  - X03: action label/icon, popup presentation, options page in a tab and
    an extension-requested tab through the controller delegate.
  - X04: close/unload, fresh reload and a controller-free disabled page.
- The probe records delegate events and identities rather than timing.
  App-level extension UI and real-window interaction remain manual.

## F5 — pinned real extensions (headless classification)

- `tools/stage-extensions.ts` reuses the NSH Bramble directory when present
  and downloads the published Safari build of uBlock Origin Lite into ignored
  `out/extensions/`. It records version, source and manifest SHA-256 in
  `out/extensions/inventory.json`: Bramble 1.48.1 (the NSH stager's newest
  release; earlier F5 evidence used 1.47.0) and uBlock Origin Lite
  2026.1223.54, both MV3.
- `bash lab.sh test-real-extensions` loads each unmodified package into an
  offscreen WebKit controller, opens the owned loopback fixture, exercises
  action/popup/options and reports DNR availability. Both classify with zero
  manifest errors, an action, a popup and a loadable options page.
  `hasContentModificationRules` is false for both in this build, so uBlock's
  actual matching-rule blocking stays unverified rather than inferred.
- The same probe loads both contexts on one controller: distinct stable
  identifiers, attributable action labels, two popup requests and a native
  shield toggle that still blocks/restores the guard fixture (X09).
- Still manual or separately gated: Bramble vault fill on the owned form,
  website passkey vs extension-origin registration vs PRF, app-managed Touch
  ID/native messaging, store install/update and a uBlock fixture actually
  matched by an enabled packaged rule.

## F7 — menu-bar utility (build and audit)

- `examples/status/main.swift` builds `FishStatus.app`: an accessory-only
  NSStatusItem, transient popover, launch counter, resolved material, shared
  shield/rail/profile settings readouts, relaunch and quit. It reuses
  `Material` and `Profile` from the browser policy layer but owns no window,
  WebKit page, JS engine or background polling.
- The independent audit now includes FishStatus: signed arm64, 21 system
  libraries, zero Blood objects, no WebKit dependency, no Rust symbols and
  only its expected Swift link inputs. It ships no HTML fixture or Blood
  notices because it uses neither.
- S01 remains manual: launch, toggle, dismiss, relaunch, quit and no leaked
  status item or browser instance.

## F6 — hardening and cost harness

- `lab/Perf.swift` plus optional Objective-C marks emit `FISHKIT_PERF` lines
  only when `FISHKIT_PERF=1`. Swift hosts mark `start`, `first-frame` and
  first successful page `first-usable`; FishWindow marks native `attach`,
  first layout and first navigation completion.
- `bash lab.sh perf` launches each browser build five times, terminates each
  run, writes `out/perf.json` and prints medians. On this machine the
  five-sample medians were approximately FishWindow attach 0.014 s,
  first layout 0.106 s, first usable 0.249 s; FishKitLab first frame 0.253 s,
  first usable 0.392 s; FishKitControl first frame 0.280 s, first usable
  0.407 s. The staged NSH reference launched but emits no FishKit marks.
- P03's headless portion now runs 100 open/load/complete/close transitions
  through the real Swift model and request registry, returning live loads
  to baseline each cycle.
- P01's cold/warm distinction, P02's 1/5/20-tab idle footprint and process
  attribution, and P04's frame-time distribution under load remain manual.

## F8 — optional QuickJS/TSX bridge

- `kit/js` pins QuickJS 2025-04-26 (archive SHA-256 in
  `kit/js/vendor/VENDOR.json`) and compiles it beside the C bridge
  `FishJS.c`; Bun transforms TSX with an explicit `h`/`Fragment` factory.
  Scripts only see the injected `native.emit`; memory is capped at 16 MiB,
  stack at 1 MiB and the interrupt budget at 32 handler calls (QuickJS
  polls every 10,000 points), so long jobs fail as interrupted while
  ordinary interactions never reach the bound.
- `bash lab.sh test-js` runs J01: the trusted counter fixture keeps stable
  identities and keyed tabs, emits exactly one action per dispatch, fails a
  500k-iteration job on budget and leaves the context usable afterwards.
- J02 ports the real `TabInterstitial` NSH component onto the FishKit JSX
  factory: rendered tree, button labels, action names and busy state match
  pure-host expectations across crashed, unresponsive and HTTPS variants,
  including `canGoBack`.
- Measured: bundles are 1,274 B (counter) and 2,995 B (tab notice);
  probe-level interaction cost is 14.7 µs per dispatch+snapshot cycle
  through the bridge versus 0.1 µs for a hand-written Swift mirror of the
  same state machine. Shutdown frees the runtime with no outstanding GC
  objects. No app target links the bridge, so in-product startup and
  footprint remain unmeasured.
- Decision: keep the bridge optional. The port reproduced a real component's
  behavior but did not shrink it, and adoption would add vendored C plus a
  bridge to every host; revisit when a component with real signals, effects
  or store state demonstrates reuse.

## F9 — decision and migration inventory

- [MIGRATION.md](MIGRATION.md) maps every NSH checklist area to FishKit
  evidence or future work, records the Blood UI / WebKit / Rust / TSX /
  browser-replacement gate decisions and estimates the six missing adapter
  areas from measured changes.
- Proposed next bounded port: ordered tabs + session restore + omnibox
  history, paired with the manual R/W/A checklist.
- J01–J02 closed with the optional F8 bridge: reuse stays optional until a
  component with real signals, effects or store state proves it.

## F10 — ordered tabs, session restore, omnibox history

- The two-slot Fishcore model is a bounded ordered collection: `Browser`
  carries `count` and eight `(id, pending)` pairs in insertion order,
  `Move` reorders by destination index, `Open` appends and refuses at
  `CAPACITY` 8, and closing the selected tab promotes its neighbour. The
  20-word `fish_step` ABI, the Swift mirror fallback and the workspace
  model-checking harness prove the invariants on both ABIs (`72ebd4e`); the
  left-move shift needed a descending loop — the model checker caught the
  forward-iteration overwrite as a duplicate-id witness.
- Host wiring (`0c1fd16`) puts the ordered model into all three browser
  hosts: the Swift rail renders `model.slots` in order with per-tab
  reorder chevrons and a `Tabs n/8` diagnostics line; FishWindow's Blood
  rail iterates `fishcore.CAPACITY` slots with index-carrying select and
  move messages, and `Pages.layout` / `fish_layout` now carry the ordered
  id list so PageHost.m re-stacks its WKWebViews in tab order. A new Blood
  test proves the rail lists every tab, reorder moves identities and edge
  moves are ignored.
- Session restore is per profile (`lab/Session.swift`): ordered URL
  strings, selected index and rail pin as value-only JSON in UserDefaults;
  launch replays `.open` per URL, loads committed URLs and selects the
  clamped persisted index; profile switches save the outgoing session and
  restore the incoming one. Omnibox history (`lab/History.swift`) keeps
  200 most-recent-first URLs per profile and offers up to eight
  case-insensitive prefix suggestions as an NSMenu completion; FishWindow
  gets the same history natively in PageHost.m.
- Gates at `0c1fd16`: `lab.sh test/control/build/window/status/audit` and
  full `lab.sh verify` green; `format:check`, `typecheck` and `lint` pass.
  Reorder, restore and completion are headless-verified only; the
  real-window cases stay on the manual checklist (W01/W02).
- FishWindow session restore lands with it: `fish_session_count` and
  `fish_session_selected` report the persisted record for the current
  profile, `restore` replays it (opening each saved tab and clamping the
  selection) and PageHost.m keeps a value-only per-profile record in
  UserDefaults, saving on every settled layout and finished navigation and
  latching saved URLs into restored tabs. A headless `test-session` probe
  compiles the real adapter with stubbed ui seams and proves save/load, the
  reorder index and the profile split.

## F11 — Rewrite composition: no Python, Swift budget

- All eight lab tools are Bun/TypeScript now (`tools/*.ts`, `93d5c23`); a
  repo-wide `find` for `*.py` returns zero and `tools/__pycache__` is gone.
  Success stdout stayed byte-identical to the Python originals (audit.json
  and perf.json were diffed); failure paths print one stderr line and exit 1
  instead of tracebacks; `doctor` reports `bun --version`.
- The NSH reference area follows (`c2e123e`): `get-bramble.ts` (fetch plus
  `unzip`) replaces the python3 heredoc and `serve-fixtures.ts` replaces
  `python3 -m http.server`; both were run end to end.
- `bash lab.sh budget` (`bd4ce1b`) enforces the Swift/Blood verdict: one
  blood-backed file (`lab/Model.swift`), four native-glue files importing
  AppKit/WebKit, and a declared pure-logic backlog (`History`, `Perf`,
  `Policy`, `Session`) that fails the check on growth until replacing it is
  an explicit decision. MIGRATION.md carries the summary.
- Full `lab.sh verify` — fifteen steps including `test-session` and `budget`
  — is green at `93d5c23` with no Python in any step.

## F12 — Extension action UI in the apps

- `lab/ExtensionHost.swift` is the shipping Swift-host registry: one
  controller per load, app-granted match patterns and permissions (a `nil`
  grant set means exactly the manifest's request), tab adapters identical to
  the F4 probe, the native-messaging one-shot and port channels, and popup
  and options accessors. `bash lab.sh test-host-extensions` compiles that
  real adapter file against the fixture and proves grants, denial, both app
  channels, popup identity and a fresh identifier after reload.
- The Swift hosts load the bundled fixture at launch and again on profile
  switch (fresh identifier, because WebKit breaks a recycled one), attach
  and reload live pages once the registry is ready, and expose a toolbar
  action button with an NSPopover popup, an "Extension options" shelf button
  and an `Extension loaded / badge` line in the diagnostics shelf. Pages
  created after the load carry the controller in their configuration.
- The fixture ships in every browser bundle at `Resources/test-ext`; the
  audit digests every bundled fixture file against `fixtures/test-ext` and
  the Swift source sets include `ExtensionHost`.
- Both probes pin WebKit's view-configuration rule: `webkit-extension://`
  commits only in a view built over the context's `webViewConfiguration`
  (NSURLError -1008 otherwise), and that configuration keeps its own data
  store — overriding it traps as a related-web-view mismatch. FishWindow
  swaps views for options navigation; the Swift hosts build the options tab
  over the context configuration at creation and the host probe asserts the
  options URL commits.
- FishWindow gets the same registry natively in `window/PageHost.m`: one
  controller per load with a fresh `fishwindow-<n>` identifier,
  manifest-granted host patterns and permissions, tab adapters the Blood
  side never manages, the native-messaging one-shot and port channels, an
  NSPopover popup and options navigation that swaps the selected tab onto
  the context configuration WebKit requires for extension URLs (or latches
  onto the next page). A profile switch reloads with a fresh identifier and
  a late-loading context rebuilds live pages. The probe
  `bash lab.sh test-window-extensions` compiles the real adapter against
  the fixture and proves load, state bits, markers, nonces, both app
  channels, popup identity, options, the switch and unload; the toolbar
  button's badge/title and the real-window popover anchoring stay manual.

## F13 — Page tools and downloads

- **Find-in-page and zoom (`a350d05`).** The Swift hosts gain a find bar
  over the page (toolbar button, ⌘F or the Browser menu) with previous and
  next stepping through `findString`, a hit label — `WKFindResult` reports
  a hit flag, not a count — and a query that survives tab switches and
  re-runs on the new page. Page zoom steps 50%–300% from shelf buttons or
  ⌘+/⌘− through `pageZoom`, persists per profile and labels the current
  factor. FishWindow gets the same surface natively: a find bar over the
  clip, Blood shelf find/zoom controls and `fish_find_toggle`/`fish_zoom`/
  `fish_zoom_percent` over FFI, with the zoom percent mirrored into the
  diagnostics. The F12 extension probe pins the behaviour: find toggle,
  forward/backward hits and the 100→120→144→120 zoom ladder.
- **Downloads.** Both host families turn attachment responses into
  `WKDownload` objects through the navigation-response policy and mirror
  every record — suggested filename plus in flight, done or failed — into
  the diagnostics shelf. The Swift hosts share a Blood-backed ledger
  (`lab/Downloads.swift` over `fish_download_step`, budget blood-backed)
  refreshed live on each transition; the line reads `Downloads N · M in
flight · D done · F failed`. FishWindow mirrors natively (`FishDownloadRecord` plus
  `fish_download_*` getters polled on every Blood sync) and prints NSH's
  wording; because Blood rounds are message-driven, its line refreshes on
  the next message after a download settles — the recorded deferral until
  a native-to-Blood invalidate seam exists.
- **Probes.** `bash lab.sh test-downloads` compiles the ledger probe under
  both the Swift mirror and the Blood bridge (transitions, out-of-range
  guards, the eight-slot ceiling and the summary wording) and the real
  adapter probe: a session-restore-latch download and a page-navigation
  download, the `fishkit-catch.txt` suggested filename, the destination
  body in the temp folder and independent counts. The fixture server
  gains a `/download` attachment endpoint with `test-fixtures` assertions.
  WebKit emits harmless `sandbox_extension_issue_file` lines during the
  navigation-driven download; the probe passes through them.
- **Deferred.** A deterministic native failure trigger (the ledger probe
  pins the transition; WebKit's failure path needs a server fault),
  subframe downloads (main-frame responses only), playback state (an
  autoplay-policy decision plus a media fixture) and the F12 toolbar
  badge mirroring.
- **Manual.** W06/W07 in TESTS.md and the tracked checklist: real-window
  find/zoom notes and the attachment-download line per host.

## F14 — Idle cost harness (P02 process side)

- `tools/cost.ts` and `bash lab.sh cost` seed the F10 session record per
  target at 0/1/5/20 tabs — the `lab/Session.swift` Codable shape as
  UserDefaults data for the Swift hosts, the value-only dictionary for
  FishWindow, empty URL strings for fixture tabs — launch each browser
  build with `FISHKIT_PERF=1`, wait for `first-usable` (bounded at 10 s),
  settle 2 s, idle 2 s, sample the process tree with `ps` and write
  `out/cost.json` plus one aligned row per (target, tabs). `verify` runs
  the step after `budget`. The prior defaults domain is exported, deleted
  and re-imported per target, so repeated runs stay deterministic.
- The PID method attributes the app, its ppid descendants and WebKit XPC
  services born during the launch; the helpers reparent to launchd, so a
  pure ppid walk finds none of them. A teardown pass keeps only processes
  that exit with the app, which drops a concurrent WebKit app elsewhere on
  the machine. Recorded per sample: process count, summed RSS (shared
  pages double-counted), per-process comm names, WebKit helper count,
  summed `ps %cpu` and `wq` workqueue threads, and the RSS idle delta.
- Measurements on this machine (after the two in-app fixes this batch
  landed): FishWindow WebContent processes scale with restored tabs — the
  blank, 1, 5 and capacity-clamped 20-tab records measured 6, 5, 7 and 10
  WebContents plus one GPU and one Networking service each; idle RSS ran
  229–452 MB and idle deltas were both signs, since RSS can shrink while
  WebKit reclaims purgeable memory. Both Swift hosts now present a window
  and loaded pages: they had been windowless since F10 because `TabRow`
  never added its tab button and chevrons as subviews, so
  `NSLayoutConstraint.activate` threw "no common ancestor" and the run
  loop swallowed it inside `applicationDidFinishLaunching` — every gate
  since F10 is headless, so `verify` stayed green while the harness
  recorded `usable=false`, one process and zero WebKit helpers. The
  `addSubview` fix in `lab/Chrome.swift` restored the windows; the rerun
  records six processes and five WebKit helpers per Swift host.
- The same launch path exposed a second latent failure: `WKWebExtension`
  misbehaves when its resource URL sits inside the process's main bundle —
  the Swift hosts trapped inside WebKit's extension constructor while
  FishWindow silently recorded a manifest error — while the identical
  fixture loaded headlessly from any path outside the bundle. Both host
  families now stage the bundled `test-ext` copy into a temp directory
  outside the main bundle before loading (`stagedFixture` in the Swift
  hosts, `stageFixture:` in PageHost); `FISHKIT_PERF` runs print
  `ext-loaded=1` for all three targets.
- Host-side findings the rows expose: the 20-tab record clamps to
  `CAPACITY` 8 in both hosts, and a FishWindow empty session still
  restores two fixture tabs — an empty record is indistinguishable from a
  missing one — so its "blank" row is a 2-tab launch.
- Deferrals: wakeups have no honest headless source (`ps wq` counts
  workqueue threads, not wakeups) and live views exist only in the app's
  diagnostics shelf, so both stay on the manual checklist; P02's 60 s
  settle and 5 min idle windows stay human-sized, with the harness at
  2 s + 2 s inside its three-minute budget.

## F15 — Certificate challenges and media permissions

- Both host families answer WebKit's two remaining cheap delegate surfaces:
  `didReceiveAuthenticationChallenge` replies with the fixture's Basic
  credential and counts the challenge, and `requestMediaCapturePermission…`
  grants the media-capture prompt and counts it. The Swift hosts print
  `Certificate` and `Permission` diagnostics lines; FishWindow mirrors the
  counts through `fish_challenge_count` / `fish_permission_count` into its
  shelf, polled like the download ledger.
- FishPages had no `UIDelegate` at all — the permission prompt is a UI
  delegate surface, so `makePage` now sets one. Before F15 the prompt could
  not have been answered in FishWindow even in a real window.
- `bash lab.sh test-diagnostics` compiles the real adapter against the
  fixture server: `/challenge` returns 401 + `WWW-Authenticate`, the
  credential answers it and the page commits as _Challenged_; `/capture`
  commits as _Capture_. The media query itself parks headlessly —
  `getUserMedia` stays pending without a real window's TCC context — so the
  probe pins the zero mirror there and the granted prompt stays manual
  W03 evidence. The probe's `evaluateJavaScript` also never awaits promises
  (err 5), which is why its waits read committed state, never JS results.
- The fixtures gain `/challenge` and `/capture` with `test-fixtures`
  assertions for both.

## F16 — Extension parity port: Bramble native stack, adblock list, store IDs

- **BrambleKeys** (`lab/BrambleKeys.swift`) ports NSH's `bramble_touch_id.m`:
  the SFT1 key contract (36-byte id = "SFT1" + a base64 32-byte salt; the
  released secret is a base64 32-byte value), a `BrambleSecretStore`
  protocol with a keychain implementation, and the enroll/open/cancel and
  validation flows. NSH prefers LARightStore and falls back to LAContext +
  the login keychain when the build lacks the Data Protection entitlement;
  the FishKit builds are ad-hoc signed, so the port treats that fallback as
  the primary path. The authorizer and the secret store are injected, so
  headless probes exercise enroll, open, cancel and validation without
  biometrics.
- **Touch ID channel routing:** `ExtensionHost.onTouchID` answers the
  `com.pylotlight.surffish.touchid` messages NSH's `bramble_touch_id.js`
  sends with the `{id, value}` / `{error}` dicts the wrapper expects; other
  app messages keep the app-reply round trip. Both Swift hosts wire the
  channel at start-up — the fixture never sends it. FishWindow defers: its
  binary carries no Swift (Blood + the ObjC adapter), so its native
  sendMessage keeps the generic app-reply and records the deferral in the
  adapter comment.
- **Unlock body** (`resources/bramble_unlock.js`) is NSH's
  `bramble_unlock.js` with the same contract — the `masterPassword` field
  selector, the trusted-submit capture, the multi-locale submit-label
  whitelist — and three recorded deviations. NSH's completion block reads
  WebKit's undefined completion as `""`, so the body ends with an explicit
  `return result;`. WebKit loses the first completion of a fresh document
  ("Completion handler for function call is no longer reachable"), so the
  host retries once — NSH's poll loop hid the same quirk. A named client
  world also lost the completion, so the body runs in the page world; it is
  a wrapped function that leaks no globals.
- **App ceremony (Swift hosts):** the extension action now runs the unlock
  flow over the real Bramble popup. The first run waits for the user's
  trusted submit and seals the master password into a process-local session
  slot — NSH's `bramble_unlock.rs` Slot minus the ring seal; later runs
  auto-fill it and `requestSubmit`. The diagnostics shelf reports
  `Bramble off / gated / enrolled / unlocked / rejected`. With
  `FISHKIT_EXTENSION_DIR` pointing at the staged Bramble, X07 becomes
  real-window-testable.
- **Curated adblock list:** NSH's 21-rule `adblock.json` ships as the
  versioned `resources/adblock-v1.json` and is bundled into every browser
  target. Both hosts compile `FishCombinedShieldJSON` — the 3 fixture rules
  followed by the 21 curated rules, 24 in total — instead of the fixture
  list alone; bad or missing curated JSON degrades to the fixture list.
  `FishRuleManager` gains `ruleCount`, the FishKitLab shelf line reads
  `Native rules ready — 24 rules (curated v1)` and FishWindow's Page
  Details reports the count. `test-blocking` pins the 21-rule list, the
  version tag and the combined compile.
- **Pinned store IDs:** the stager records each extension's store id in
  `inventory.json` — Bramble's is its manifest gecko id `firefox@bramble.app`
  (asserted against the manifest at staging time), and uBlock Origin Lite's
  is the addon-store guid `uBOLiteRedux@raymondhill.net` because its Safari
  build ships no gecko id. `ExtensionHost.pinnedStoreIDs` and
  `storeKey(for:)` reproduce NSH's `amo:{guid}` install key
  (`firefox_store.rs`), and the real-extension probe cross-checks the
  inventory against the map against Bramble's manifest. Loads keep minting
  fresh identifiers (X04); the store feed consumes the pins when it lands.
- **Budget and audit:** LocalAuthentication and Security join the allowed
  Swift frameworks; `BrambleKeys.swift` enters the pure-logic backlog — key
  and secret storage plus validation are pure logic, only the injected
  authorizer and secret-store protocols touch Apple surfaces. The audit
  learns the new link input and digests the bundled `adblock-v1.json`.
- `bash lab.sh test-bramble` compiles the real adapters and proves the key
  flows through an injected gate and store, both channel round trips and
  the unlock body over a synthetic vault form (stored secret unlocks; a
  non-whitelisted submit label gates). Three consecutive runs passed.

## F17 — Versioned settings store and the NSH import

- **`lab/Settings.swift` is the versioned FishKit settings store**: one
  owner for the defaults keys the browser hosts and FishStatus share
  (shield bit and exception slots, rail pin/width, per-profile zoom, the
  FishStatus launch counter), the schema-version key that gates the import,
  typed accessors with the hosts' real validation windows (rail width only
  inside the grip's 164–350 pt), and NSH's legacy-shape coercion
  (`decodeFlag`/`decodeNumber` — `String("true")` flags and numeric strings
  mean the same as their typed twins, per NSH's own decoders). It stays
  pure logic — Foundation only, injected readers — and enters the
  blood-backlog; the hosts pass `FishHostID` in so the file needs no
  shield header and FishStatus keeps linking no shield object.
- **The wire format is unchanged**: the import writes the legacy keys the
  hosts already read, so FishKitLab/FishKitControl read the rail and zoom
  through the store's typed accessors and FishStatus's readout now resolves
  shield/rail through it too, plus a `Settings schema` line. Session and
  history records keep their own versioned-blob accessors.
- **`FishNSHStore` reads NSH's harness storage** — the survey found
  `~/Library/Application Support/com.pylotlight.surffish-nsh-frame/storage.json`
  (a flat map of JSON-encoded strings) plus the `storage.log` change
  journal that must be replayed on top (`["set", key, value]`,
  `["remove", key]`, `["clear"]`; compaction is deferred, so the snapshot
  alone can miss recent settings). Values decode twice — the outer file
  maps key to string, the inner string is the JSON value, and bare
  fragments like `false` or `249.78` need `.allowFragments`. The directory
  is NSH's app id, not FishKit's, and no native NSH call is involved: the
  app crate exposes no Storage module.
- **The one-time import maps the keys FishKit has consumers for**:
  `surffish.rail` → the legacy `railPinned` key, `surffish.railwidth` →
  `railWidth` (rejected outside the grip window), `surffish.blocking` →
  the shield bit, and `surffish.adexceptions` — a Record of origin to
  "blocking off" — → up to four host-ID exception slots, sorted origins,
  padded to the wire format. FishKit's own values always win; the schema
  stamps even when nothing was written, so the import never runs twice.
  Keys without a FishKit consumer (per-origin zoom, toolbar layout,
  quick-unlock flags, ad subscriptions, spaces/groups) stay on the
  inventory for their consumer slices. FishWindow defers the import —
  its binary carries no Swift — like F16's ceremony.
- **Evidence**: `bash lab.sh test-settings` runs the whole store against
  injected suites and a fixture `storage.json`/`storage.log`: coercion
  shapes, once-only semantics, absent-key and out-of-range policies, the
  journal replay rules, and the shield mapping through an injected host
  hash. On this machine the real import then produced schema 1,
  `railWidth` 249.78125, `railPinned` false and the duckduckgo.com FNV
  hash in exception slot 0 — with the shield key correctly skipped because
  NSH's current store has no `surffish.blocking`.

## F18 — Playback and fullscreen observation

- **The delegate-surface tail of MIGRATION item 2, minus geolocation.**
  Both host families now observe per-page media playback and element
  fullscreen, mirroring NSH's contracts:
  - _Playback_: `requestMediaPlaybackState` polling on NSH's policy — the
    selected tab, loading tabs, tabs already playing, downloads in flight,
    and a full sweep every sixth five-second tick so a background tab
    starting audio is noticed. The playing set feeds the diagnostics
    mirrors; the per-tab rail indicator stays a model-dependent deferral
    (the 20-word ABI carries no audio bit, and FishWindow's shelf is
    message-driven like the download line).
  - _Fullscreen_: the web view's `fullscreenState` is the documented
    observation point — the SDK carries no `WKFullScreenDelegate` — and
    WebKit flips it when the page's video goes fullscreen, replacing the
    view with a placeholder and moving it into a fullscreen window. The
    Swift hosts KVO it through their existing observe helper; FishPages
    KVO it per page behind a context token and recounts on every flip.
- **FishWindow mirrors through FFI**: `fish_audio_count` /
  `fish_fullscreen_count` join the challenge/permission getters, Blood's
  State grows `audio`/`fullscreen`, the shelf gains `Audio playing` and
  `Fullscreen pages` lines, and package.blood declares the symbols.
- **The fixture gains `/media` and `/media.wav`**: a muted looping video
  over a synthesized two-second silence WAV (no binary fixture), with
  `?fs=1` requesting element fullscreen once metadata lands — the
  readyState check avoids the loadedmetadata race. The fixture tests pin
  both routes and the WAV header.
- **Evidence**: `bash lab.sh test-diagnostics` drives `/media?fs=1`
  against the real adapter: the audio mirror counts the playing page
  through the host's poll, and the fullscreen mirror is proven wired —
  the request stays pending while the page reports hidden visibility
  (the probe's window has no screen session, the same park class as
  /capture's TCC query), so the probe pins its zero and the flip stays
  manual W08 evidence. The Swift hosts' `Audio`/`Fullscreen` shelf line
  and the FishWindow shelf rows ride the app binaries.

## F19 — The Bramble ceremony in ObjC: FishWindow closes the F16 deferral

- **`window/BrambleKeys.m/.h` is the key contract in Objective-C** — the
  same SFT1 validation, login-keychain store and LAContext ceremony the
  Swift port had, moved so the FishWindow binary (Blood + the native
  adapter, no Swift) can link it. `lab/BrambleKeys.swift` is deleted: one
  implementation now serves all three browser targets, the budget loses a
  backlog entry, and the audit learns the new link input (`BrambleKeys.o`)
  with `_FishBrambleChannel` as its native marker. The exported
  `FishBrambleChannel()` is the single source for the
  `com.pylotlight.surffish.touchid` name in both families.
- **FishWindow's side**: `FishPages` owns a `FishBrambleKeys` and the
  extension delegate routes the touchid channel to it — the F16 deferral
  (generic app-reply in that binary) is closed. The delegate also runs the
  F16 unlock ceremony over the real Bramble popup: wait for the popup
  document, run the bundled `bramble_unlock.js` in the page world with the
  one-retry first-completion workaround, seal the trusted submit into the
  session slot, and report `off / gated / enrolled / unlocked / rejected`
  on a new Page Details line — the same verdicts as the Swift host's
  diagnostics shelf.
- **The Swift hosts bridge the ObjC completion through a Sendable box**:
  the toolchain compiles in Swift 6 with warnings-as-errors, and the
  unannotated ObjC block crosses the continuation boundary with a
  non-Sendable dictionary — the box keeps the region isolation honest in
  `main.swift` and the probe alike. `NS_SWIFT_UI_ACTOR` marks the handle
  method MainActor, matching the main-thread ceremony.
- **The probe now pins the shipping implementation**: `test-bramble`
  compiles `window/BrambleKeys.m` + `ExtensionHost.swift` + the probe, so
  the F16 assertions (SFT1 enroll/open, cancellation, validation, the
  no-match error, channel routing, the unlock body) run against the exact
  object both host families link. The store protocol's Swift conformance
  needed `NSObject` + the throwing/optional import rules — recorded here so
  the next injected store doesn't rediscover them.
- **Evidence**: `test-bramble`, `test-host-extensions`, the four
  PageHost probes, all three browser builds and the audit/budget gates
  pass. X07 is now real-window-runnable in both browser families via
  `FISHKIT_EXTENSION_DIR`.

## F20 — Geolocation: item 2's last delegate

- **The macOS 27 `requestGeolocationPermissionFor…` delegate is wired in
  both host families** — grant, count and mirror. NSH has no precedent
  here, so this is FishKit's own addition: the Swift hosts count grants on
  a `Geolocation` diagnostics-shelf line, and `FishPages` mirrors through
  `fish_geolocation_count` into Blood's `Geolocation grants` shelf line.
  The optional-method conformance was compile-checked by member reference
  — WKUIDelegate methods fail silently when the label is wrong.
- **The fixture gains `/geo`** — a `getCurrentPosition` call with
  position/error dataset markers. `test-diagnostics` drives it: the page
  commits, but the permission query parks headlessly — the callback never
  resolves without a real window's location context, the same park class
  as /capture's TCC query — so the probe pins the zero mirror and the
  grant stays manual W09 evidence.
- **This closes MIGRATION item 2's delegate surface**: find-in-page, zoom,
  downloads (F13), certificate challenges and the media-capture prompt
  (F15), playback and fullscreen (F18) and geolocation (F20) are all
  wired; what remains there is product work, not delegates.

## F21 — Ad-blocking parity pass: SABR no-ad flag, scriptlet/nav/style subsets, userscripts, auto-refresh

The YouTube-ad investigation mapped every option WebKit offers against what
Shields shipped. This batch closes the gaps that do not need Chromium's
network stack; the DNR-only remainders (`redirect`/`csp`/`method`, element
picker, system-wide NEURLFilter) stay open and are recorded in MIGRATION §9.

- **Shield scriptlet v2 (`kit/core/adblock.blood`)** — the YouTube bundle
  now stamps `isInlinePlaybackNoAd` onto outbound player request bodies
  through both a `JSON.stringify` hook and an `Object.assign` proxy, so
  InnerTube serves no ad payload and GVS sends no fake-buffering backoff.
  The `Object.assign` proxy is the locker-proof path: YouTube's `bc-def`
  script freezes `fetch`/`JSON`/`Array` but not `Object.assign`. The
  cosmetic sweep now scopes inside `<ytd-app>`, so YouTube's element-hiding
  detection probes (which append bait trees straight to `document.body` and
  check computed display) no longer fire, and the host gate covers
  `youtube-nocookie.com` embeds.
- **Anti-adblock unblocks (`resources/adblock-v1.json`)** — the curated list
  grows two `ignore-previous-rules` entries after the doubleclick block:
  `static.doubleclick.net` (the `ad_status.js` DCLKSTAT probe) and
  `googleads.g.doubleclick.net/pagead/id` (the biscotti id XHR), the two
  requests YouTube's detection reads back. 23 curated rules; the F16
  combined-compile probe pins the new count.
- **Bounded filter subsets** — `compile_filter_list` now also compiles the
  syntax a `WKContentRuleList` cannot express: `##+js(name, args)` scriptlets
  (`set` with dotted paths and an assignment-intercepting accessor,
  `removeattr`, `remove-class`, `add-class`, `json-prune`,
  `abort-on-property-read`, plus `trusted-` aliases) into one page-JS bundle
  appended after the base scriptlet; `$removeparam=` into nav rules the
  native `FishNavRuleEngine` applies in `decidePolicyForNavigationAction`
  (exact names and trailing-`*` globs, `if-domain`/`unless-domain` scoping,
  rewrite-then-reload so the cleaned URL wins the address bar, history and
  new-tab handoff); `#$#` style injection into native `css-display-none`
  rules when the declarations hide, or an injected `<style>` scriptlet
  otherwise. Caps: 64 scriptlets, 64 styles, 256 nav rules. The shard cache
  format gains `@@fishkit-extras-v2@@`/`@@fishkit-nav-v2@@` sentinels plus a
  stats CSV line; a pre-F21 cache is a miss and recompiles once.
- **Variable-length exceptions** — `FishSettings.exceptions`/
  `exception_hosts` replace the fixed `e0..e3` slots (capped at 64, parallel
  display names), with a one-time decode migration that zeroes the legacy
  fields; `fish_save`/`fish_sync_tabs`/`fish_layout` take the list over the
  FFI as a slice. Settings → Privacy grows a site-exception ledger with
  per-slot remove, a rule-compile diagnostic line, and per-layer compile
  stats (network/cosmetic/scriptlet/nav/skipped) on the shield row.
- **Userscripts** — `.js` files in `support_dir/userscripts` load as
  `WKUserScript`s: `@name`, `@match`/`@include`, `@exclude`, `@run-at`
  (document-start default; document-end/idle both map to end) and
  `@noframes` are parsed natively (`FishUserScript`), a `GM_getValue`/
  `GM_setValue`/`GM_deleteValue`/`GM_listKeys`/`GM_info` shim backed by
  `localStorage` is prepended, and per-page attachment re-arms on host
  changes through a name-signature check in `applyShield`. A
  `fish_userscript_reload` action re-scans the folder from Settings.
- **Auto-refresh** — `FishPages` fetches the filter lists at startup when
  `adblock-lists.txt` is missing or older than 8 hours and re-fetches every
  8 hours on a run-loop timer, matching the README's documented behaviour
  for the first time.
- **Evidence**: `test-blocking` pins the 23-rule curated list and the two
  unblocks, six-slot and 64-cap exception round-trips, nav-rule stripping
  (exact, glob, domain-scoped, full-query) and userscript metadata parsing
  (including `@namespace` not corrupting `@name`). Blood tests cover the
  scriptlet v2 bundle, the three subset compilers, the cache round-trip of
  extras, legacy-slot migration and the exception toggle/remove/cap paths.

## F22 — Tab overview: per-Space grid with select and close in place

Cmd+Shift+\ opens the tab overview — the rewrite-comparison list's top
windowing gap, since neither the Blood app nor (post-retirement) NSH had a
"show all tabs" surface. The stage swaps the native surface for a grid of
every tab in the active Space; clicking a tile selects that tab and closes
the overlay, and the tile × closes just that tab while the overview stays
open, matching the native surfaces' in-place behaviour.

- **Pure helpers (`kit/core/tabs.blood`)** — `TabStore.overview_indices_in_space`
  returns the store-order indices of one Space (pinned cluster first, space
  ids modulo-3 like `switch_space`), `overview_row_count` sizes the
  4-per-row grid, and `overview_section_title` pluralises ("Work · 3 tabs").
  Zero UI or Apple dependencies.
- **Window (`window/main.blood`)** — `State.overview` + `Msg.ToggleOverview`
  (`.None` effect, like `.Palette`): opening closes Settings and the
  command palette, and every overlay-close site (Select, SwitchSpace,
  OpenQuick/Bookmark/History, ReopenClosed, Esc, native commands) now clears
  the overview too. `layout` reports `shown_selected = 0` while the
  overview is open so the Metal surface hides behind it. `draw_overview_page`
  renders a header (title, count, New Tab pill, close button) and a scroll
  grid of 262×118 pt tiles — `draw_tab_icon` favicon/monogram/private
  visuals, title and host labels, a `mini_symbol_button` × — padded to the
  grid width with fillers on partial rows.
- **Native menu (`window/PageHost.m`)** — Browser ▸ "Tab Overview" with
  `FISH_CMD_TOGGLE_OVERVIEW = 42` (⇧⌘\\), routed through the existing
  `menuCmd:`/`postCmd` tag path.
- **Evidence** — core tests pin the index order (pinned head), modulo
  space filter, row-count bounds and title pluralisation; a FakeShell
  contract test steps the real `draw`, asserts the surface hides, the
  header/tiles/rows/fillers exist at their ids, tile selection closes the
  overview and jumps to the tab, and `CloseId` shrinks the grid without
  closing it. `bash lab.sh test` 105/105.

## F23 — Tab groups: collapsible per-space sections with menu-driven membership

Chrome-style tab groups land in the sidebar: a tab can belong to a named,
coloured group; grouped tabs leave the flat list and render under a
collapsible header (colour dot, name, member count, chevron), indented one
level. Groups are per-space views — a group's members only show while the
member's Space is active — and empty groups prune themselves.

- **Core (`kit/core/tabs.blood`)** — `Tab.group` + `TabGroup { id, name,
color, collapsed }` with `TabStore.groups`/`group_clock` (ids never
  reused). `new_group`, `group_tab`, `ungroup_tab`, `ungroup_group`,
  `toggle_group_collapse`, `rename_group`, `group_member_indices`; every
  membership change (including `close` and reopen) prunes empty groups, and
  `reopen_closed` restores `was_group` membership when the group survived.
  `SessionSnapshot` gains `group_ids`/`group_names`/`group_colors`/
  `group_collapsed`/`tab_groups`/`group_clock`; restore rebuilds groups
  first and applies membership by tab id (snapshot rows are not store
  order once pinned tabs cluster), and pre-group snapshots decode to empty
  group vectors.
- **Window (`window/main.blood`)** — `draw_rail_tab_row` extracted from the
  sidebar loop (shared by flat rows and indented group members), plus
  `draw_group_header` and the six-hue `group_color` palette. The tab
  context menu gains a **Group** submenu: New Group, one item per existing
  group (move), and Ungroup; the group list rides the existing
  `fish_tab_menu` FFI as `id␟name␟color␟collapsed` records joined by `␞`
  (`group_menu_payload`), and `CMD_NEW_GROUP`/`CMD_GROUP_TAB`/
  `CMD_UNGROUP_TAB` (43–45) route through the tag-packed `menuCmd:` path.
- **Evidence** — core tests pin assignment, id rejection, empty-group
  pruning on ungroup and close, collapse/rename validation, member
  indices, reopen re-grouping, the session round-trip and legacy-snapshot
  tolerance; a FakeShell contract test steps the real `draw` and pins the
  header/member row ids, collapse hiding members, the native tag-packed
  move, and ungroup flattening. `bash lab.sh test` 107/107.

## F24 — Split view: the companion page beside the selected one

⌃⌘S (or Browser → Split View) pairs the selected tab with a companion in
the right half of the window: `PageHost` positions both WKWebViews inside
the existing clip container — selected page left, companion right, 1 pt
separator — so split view needs no second Blood surface slot and no new
page plumbing.

- **Native (`window/PageHost.m`)** — `splitActive`/`splitCompanion` ride
  `fish_sync_tabs`/`fish_layout` (two trailing u32s; the four probe
  harnesses' `fish_layout` declarations and calls follow). `refresh`
  resolves the companion — missing, failed, sleeping, or the selected tab
  itself all fall back to the single pane — and `layoutSplitPrimary:
companion:` sets the half frames with autoresizing masks (the
  companion's left margin flexes, so both halves track clip resizes); the
  lazy `NSBoxSeparator` divider follows the same mask. The inset-animation
  resnap paths now call `refresh` so the split survives a rail drag.
- **Window (`window/main.blood`)** — `State.split`/`split_companion` +
  `Msg.ToggleSplit`: the companion is the most recently active other
  unpinned tab of the Space (ties fall back to the first store-order
  candidate), and a single-tab Space opens the missing pair member.
  Switching Spaces reverts the split; closing or sleeping the companion
  degrades to one pane until it returns. `CMD_TOGGLE_SPLIT = 46`.
- **Evidence** — a contract test pins companion selection (most recent /
  first-candidate fallback), the revert-to-zero on toggle-off, the
  single-tab pair-open, and the Space-switch revert; the four headless
  page probes rebuild against the widened `fish_layout` ABI.
  `bash lab.sh test` 108/108.

## F25 — Reader view: the extracted article in one readable column

⇧⌘R (or Browser → Reader View) swaps the current page for its extracted
article: a readability-lite pass prefers `<article>`/`<main>`/`[role=main]`,
otherwise scores block containers by text length minus link weight, strips
chrome, resolves relative URLs, and loads the result into an overlay
`WKWebView` above the clip — the live page stays intact underneath, so
toggling back is instant.

- **Native (`window/PageHost.m`)** — `kFishReaderScript` extracts
  `{title, html}` JSON; `readerDocumentFromJSON` wraps it in a styled
  document (680 px column, system serif body, `color-scheme: light dark`
  with a dark palette that follows the window's appearance). The reader
  view is created lazily, re-raised in `refresh` (a rail reorder re-adds
  pages to the clip), and closed by a fresh navigation or a tab switch.
  `fish_reader_toggle`/`fish_reader_active`/`fish_reader_ready` mirror the
  state; `readerDocReady` sets on the overlay's own
  `didFinishNavigation`, which is the probe's proof the extraction
  produced a loadable article.
- **Window (`window/main.blood`)** — the reader is pure PageHost state;
  Blood only routes `CMD_READER_VIEW = 47` through `Pages.reader_toggle`,
  like the other pure-native surfaces.
- **Evidence** — the headless page probe loads `/lagoon` (a `<main>`
  page), toggles the reader on, waits for `fish_reader_ready`, toggles
  off, then navigates away and pins the navigation close.
  `bash lab.sh test` 109/109.

## F26 — Save Screenshot: the page as a PNG in Downloads

⇧⌘4 (or Browser → Save Screenshot) captures the current page's visible
viewport with `WKWebView takeSnapshotWithConfiguration:` and writes
`screenshot-<yyyyMMdd-HHmmss>.png` into the app's downloads folder —
the same resolution order the download ledger uses (probe env override →
saved setting → ~/Downloads) — then reveals it in Finder, honouring the
`FISHKIT_DOWNLOADS_QUIET` probe guard.

- **Native (`window/PageHost.m`)** — `saveScreenshot` snapshots the
  current page, converts the image through `NSBitmapImageRep` to PNG and
  writes it atomically; `screenshotCount` mirrors successful saves for
  the probe wait. The capture is pure PageHost state like the reader, so
  Blood only routes `CMD_SCREENSHOT = 48` through `Pages.screenshot`.
- **Evidence** — the headless page probe captures after the reader
  checks and pins `fish_screenshot_saved >= 1`: WebKit rasterises the
  off-screen alpha-zero probe window, so the full save-and-reveal path
  runs headlessly (the reveal itself stays quiet there).
  `bash lab.sh verify` 111/111 Blood tests + 13 probes.

## F27 — Read aloud: the page spoken by WebKit's speechSynthesis

⇧⌘A (or Browser → Read Aloud) speaks the current page: the injected
state machine extracts the article/body text, splits it into sentences
(≤600), and queues them through `speechSynthesis` — each sentence's end
advances the queue and reports `i|n` progress through a new
`surffishReadAloud` script-message bridge (`FishReadAloudBridge`, the
`surffishNewTab` pattern). Re-running replaces a previous run; a fresh
navigation or tab switch stops it — reading follows its page.

- **Native (`window/PageHost.m`)** — `kFishReadAloudScript` owns the
  queue, the `stop()` handle and the `none`/`done`/`stop` posts;
  `readAloudActive/Sentence/Total` mirror the state for the probes and
  `fish_read_aloud_start/stop/active/progress` expose it. `stopReadAloud`
  runs on navigation and tab switch so speech never outlives its page.
- **Window (`window/main.blood`)** — `State.reading/read_progress/
read_total` + `Msg.ToggleReadAloud` (`.ReadAloudStart`/`.ReadAloudStop`
  effects); `CMD_READ_EVENT` decodes the kind byte — progress (kind 3)
  raises the active flag and updates the counters, `none`/`done` lower
  it. `draw_read_strip` renders a quiet accent-tinted bar between the
  topbar and the workspace: speaker icon, "Reading · host · i/n" and a
  stop control.
- **Evidence** — a contract test pins the toggle effects, the progress
  decode, the terminal events and the strip's stop control; the headless
  page probe settles on the first synchronous progress post and the stop
  cancel (headless `speechSynthesis` may never fire `onend`, so the probe
  pins the start/stop path, not full playback). `bash lab.sh verify`
  114/114 Blood tests + 13 probes.

## F28 — Check for updates: the GitHub latest release, pulled on sync

The app ships as an ad-hoc zip + Homebrew cask, so update discovery now
lives in-app: `PageHost` fetches `api.github.com/repos/PylotLight/Surffish/
releases/latest` at attach and on demand, compares the tag (minus a `v`
prefix) with `CFBundleShortVersionString`, and mirrors the result as
`""`/`checking`/`up-to-date`/`available:<tag>`/`error:*`. Dev builds are
up to date by definition and an unreachable network settles as
`error:fetch`, so Blood's pull always terminates.

- **Native (`window/PageHost.m`)** — `checkUpdates` runs one
  `NSURLSession` task with a 12 s timeout and hops to the main queue
  before touching the mirror; `fish_check_updates`/`fish_update_status`
  expose it. The Browser menu gains **Check for Updates**.
- **Window (`window/main.blood`)** — `State.update_status` is pulled next
  to the adblock feed status on every sync; `.CheckUpdates` arms
  "checking" and its effect fetches; `.OpenUpdatePage` opens the releases
  page in a new tab. The About section renders the status line plus a
  **Check Now** / **Open Release Page** pill depending on the state.
- **Evidence** — a contract test pins the checking arm, the release-page
  routing and the About row's pill swap; the headless probe starts a
  check and settles on any terminal status (up-to-date, available or
  error), so the fetch-and-parse path runs even when the probe machine
  cannot reach GitHub. `bash lab.sh verify` 115/115 + 13 probes.

## F29 — Multi-window: ⌘N opens a second browser window

The app was single-window by construction: one `active` `FishPages`, one
`State`, one event loop. Now every window owns its `FishPages` (a host
registry in `PageHost.m`), its `State`/`Scene` and its slice of the poll
loop, and the Browser menu re-targets at the key window. ⌘N (or Browser →
New Window) opens another window that loads its own settings, proxy, pins
and session; closing the last window exits the app, and Cmd+Q tails every
open window (persist session, flush history, free the Bramble stage,
detach, close) before quitting.

- **Native (`window/PageHost.m`)** — `g_fishHosts` + `fishPagesFor`;
  `fish_attach` accepts multiple hosts and registers a per-window key
  observer; every FFI entry point (~125 guards) shadows a per-host
  `active` lookup so the same bodies serve any window; `windowBecameKey:`
  re-points `active` and re-targets the Browser menu (the tracked menu item
  is replaced); `fish_detach` frees the slot and falls back to a surviving
  window so menus keep routing. New **New Window** menu item and
  `FISH_CMD_NEW_WINDOW = 52`.
- **Window (`window/main.blood`)** — `WinCtx { sh, scene, s, … }` per
  window; `open_window_ctx` loads settings/proxy/pins/notes per window and
  presents the first Metal frame before that window's deferred startup;
  `step_window` runs the former single-window loop body (deferred startup,
  event routing, anim/proxy/sleep sweeps, notes-rect gluing) and reports
  `(closed, quit, new_window)`; `step_all` multiplexes with a two-pass
  poll budget — each window polls `ideal/n` of its ideal wait, clamped to
  the most impatient window's cadence, so an idle window never stalls an
  animating one. The ⌘N menu command sets `pending_new_window`, which the
  multiplexer consumes to open another window.
- **Evidence** — contract tests pin the ⌘N flag path and the shared-wait
  math (divide by window count, clamp to the minimum ideal, floor at 1 ms);
  the headless probe attaches a second host while the first is live (39:
  co-existence, 40–41: an independent update check), detaches and
  re-attaches host 1 (42: the slot frees), refuses a double attach of
  host 2 (43) and keeps host 2 serving FFI as the fallback window (44).
  `bash lab.sh verify` 118/118 Blood tests + 13 probes.

## MVP polish — Surffish identity, sidebar hover, real favicons, pinned strip

- **The shipping bundle is `Surffish.app`** (was `FishWindow.app`): window
  title "Surffish", `CFBundleDisplayName` Surffish, and the test fixture
  (`page.html`, `test-ext`) no longer ships in it — lab hosts keep theirs.
  The bundle id stays `com.pylotlight.fishkit.FishWindow` so cookies,
  logins and defaults survive the rename. The Settings → Diagnostics
  section and the shelf counter line (test elements) are removed; Page
  Details now reads site/security/shield/profile in product terms.
- **Sidebar hover replaces toggle-only**: an unpinned rail expands at the
  left edge and collapses past the rail or on pointer exit (`mouseExited`
  arrives as `EV_MOVE` at (-1,-1), which the first cut treated as
  "inside"); the toolbar button pins it open. The old opt-in setting is
  retired (field kept for persisted-settings compatibility), and address
  focus no longer force-pins the rail.
- **Real favicons**: `FishPage` captures a 32×32 RGBA raster inside the
  page on navigation finish (the NSH `readFavicon` body via
  `callAsyncJavaScript` in the default client world — WebKit decodes,
  chrome only receives texels), exposed as `fish_tab_favicon` and uploaded
  once per URL via `WindowHost.image`. A first-cut race recorded failed
  captures before the async JS returned; sync now retries until a raster
  exists. Sites that block canvas capture keep the monogram badge, whose
  letter now keys off the www-stripped host (`www.github.com` → G, not W)
  in both the badge hue and the collapsed/pinned tiles, which previously
  showed a generic globe for every tab.
- **Pinned tabs are an icon-only horizontal strip** above the vertical
  list in the wide sidebar (tooltip/accessibility label carries the
  title) and exclude themselves from that list; the collapsed rail shows
  the same tiles for every tab in the active Space. Space pills show the
  label only on the active pill, which no longer truncates at compact
  rail widths.
- Verified live in the background (no focus or pointer theft) against
  this machine's restored session: GitHub/righto favicons render in all
  three rail forms, hover expand/collapse cycles, and the app launches
  and identifies as Surffish.

## MVP polish 2 — edge resize, extension buttons, Bramble setup end-to-end

- **Window edge resize**: titled full-size-content windows get AppKit
  corner/titlebar/left-edge zones but no right/bottom edge zones, and the
  stage WKWebView sits inside those edges — right/bottom drags did
  nothing (reproduced with exact-coordinate drags). PageHost now installs
  local monitors claiming the outermost 6pt right/bottom bands (skipped
  in Glance/fullscreen) and drives the frame directly; Blood's
  `setFrameSize` relayout adopts the size. Verified live: right edge
  +100pt and bottom edge drags resize and relayout.
- **Extension buttons split & real icons**: each loaded extension gets
  its own topbar button rendered with its real 32×32 icon via
  `fish_extension_icon` (preferring dark-mode `icons/icon-32-dark.png`
  when shipped, such as Bramble's mark, and reused as the sidebar tab
  favicon for `webkit-extension://` tabs), and the puzzle button is now
  an overflow menu (`fish_extension_menu`): per-extension Open Popup /
  Options, Reload Extensions, Manage Extensions… (posts the settings
  toggle).
- **Extension setup pages & window routing**: Bramble's Create/Join
  vault (`tabs.create`), `runtime.openOptionsPage()` (opened in a new
  tab), `windows.create` ("Open in window" / "Continue in a window"),
  and `tabs.update` (`loadURL:`) all swap into the owning
  `WKWebExtensionContext` configuration cleanly; `swapPage:` now cleans
  up KVO observers before retiring the old view; tab URL/title/loading
  changes notify `WKWebExtensionController` (`didChangeTabProperties:`);
  switching tabs dismisses open popups; and `⌘⇧L` triggers Bramble's
  `fill-login` command directly.
- **Bramble desktop-app native messaging (`app.bramble.desktop`)**:
  `FishExtensionDelegate` now answers `promptForPermissions:` with a
  native macOS confirmation sheet and bridges
  `connectUsingMessagePort:` for `app.bramble.desktop` via
  `FishBrambleNativePort` — validating `app.bramble.desktop.json`
  across macOS `NativeMessagingHosts` dirs (or `Bramble.app` fallback)
  and pumping 4-byte little-endian framed JSON bidirectionally with
  `bramble-proxy` (leaving non-`.app` headless probes on the X01–X12
  echo stub). Verified live against the installed `Bramble.app`:
  Join → Link → native permission sheet → `bramble-proxy` handshake
  returned Bramble Desktop's live "Open Connect a browser in the
  desktop app, then try again." response.

## MVP polish 3 — tab context menu, animated sidebar/shelf, Extensions popover & Chrome/Firefox store installer

- **Right-click / Option-click / Control-click tab menu**: `PageHost.m`
  forwards sidebar right-clicks into Blood's hit-tester with `MOD_ALT`,
  and `main.blood` handles Option-click, Control-click, and right-click
  on any pinned tile, vertical tab row, or collapsed rail icon to open
  the full native tab menu (`Copy Link → Copy URL / Copy Clean Link`,
  `Bookmark Tab`, `Add to Reading List`, `Pin/Unpin Tab`,
  `Duplicate Tab`, `Reload Tab`, `Sleep Tab`, `Move to Space → Home /
Work / Play`, `Close Other Tabs`, `Close Tab`). Pure-Blood helpers
  `TabStore.move_to_space` and `TabStore.close_others` added with unit
  tests.
- **Smooth sidebar & shelf transitions**: Pure-Blood `step_width_anim`
  interpolates `rail_anim_w` and `shelf_anim_w` at 120 Hz via the
  lightweight `fish_set_insets` FFI (updating only Auto Layout constants
  without full tab/shield reconciliation), snapping immediately on
  manual grip drag.
- **Extensions glass popover, toolbar pinning & Chrome/Firefox store
  installer**:
  - Clicking the puzzle button now opens a translucent `NSPopover`
    showing `Extensions`, active count, each extension's real icon and
    kind (`Built in` / `Popup` / `Options only` / `Background only`),
    a persisted per-extension toolbar pin toggle (`pin.fill`), and a
    `Manage extensions` footer opening Settings → Extensions directly.
  - Added pure-Blood Chrome Web Store URL/ID parsing + WebKit
    compatibility screening (`kit/core/store.blood`) and native CRX2/CRX3
    unpacking (`unpackCRXAtPath:` + `installExtensionFromChrome:`),
    a paste-any-URL/ID installer sheet (`Install from Chrome Web Store
or Firefox Add-ons…`), `.crx` local-file support, per-extension
    remove, and a curated compatible store catalog (uBlock Origin Lite,
    Refined GitHub, Dark Reader, SponsorBlock, Modern for Hacker News,
    Bramble).

## MVP polish 4 — Blood 0.0.22, Cmd+W/Cmd+T, popup input, Bramble Touch ID bridge, shared SSH SOCKS5 proxy & smooth sidebar

- **Blood `v0.0.22` (`0d07ddcf`, store vintage `#97d9c993`)**: Updated
  `lab.sh`, `package.lock` (`blood pkg update`, UI hash
  `ba006ec0627757f1e1b53ea642fc2f28ef4b506ee068c5f06714096e9d806da4`),
  `tools/audit.ts` (compiler digest updated; Metal shader library digest
  unchanged), `window/PageHost.m`, and `tests/Page*.m` headers.
- **`Cmd+W` & `Cmd+T` / New Tab focus**: Opened the main window with
  `ui.SurfaceMode.Standard { tabbed: true }` so `shell_mac.m` moves
  `Window → Close` to `⌘⇧W` and routes `⌘W` to `Browser → Close Tab`;
  `Open` / `OpenPrivate` now run `layout(s)` followed by
  `Pages.focus_address(s.host)`, with `-focus:` hardened to promote the
  window and focus/select the address field immediately.
- **Extension popup keyboard input & pinning**: Added
  `focusExtensionPopup`, `setExtensionPopupPinned:`, immediate +
  next-turn + 60 ms focus promotion in `presentPopupForAction:`, and a
  local `NSEvent` monitor (`extPopupKeyMon`) that keeps popup clicks
  key, dismisses on Escape when unpinned, passes `⌘Q` through, and
  retargets keyboard events to the open `_NSPopoverWindow` so
  `shell_mac.m` no longer swallows typing.
- **Pure-Blood Bramble Touch ID bridge & WebAuthn relaxation**:
  - Bundled `resources/bramble_touch_id.js` in `lab.sh` and
    `tools/audit.ts`.
  - Added pure-Blood `kit/core/bramble.blood` (pinning Bramble `1.48.1`
    and `1.47.0` tree digests, unique-marker unlock-module patching,
    top-level `manifest.json` `nativeMessaging` promotion, and `0700`
    staging with cleanup on failure) with unit tests in
    `stage34_tests.blood`.
  - Updated `window/BrambleKeys.m` to prefer `LARightStore` and fall
    back transparently to `LAContext` + login Keychain on
    `errSecMissingEntitlement` with `[bramble-touch-id]` stderr logging
    while preserving injected `authorize`/`store` seams.
  - Wired `EXTENSION_WEBAUTHN_RELAX_JS` (document-start `WKUserScript`),
    exact `brambleTouchIDContext` gating in `.app` builds, popup
    pinning around Touch ID prompts, and startup staging/teardown in
    `PageHost.m`, `package.blood`, and `main.blood`.
- **Shared SSH SOCKS5 proxy, OpenSSH supervisor, logs & onboarding**:
  - Upgraded `kit/core/proxy.blood` (default shared port `1088`,
    `auto_connect`, `proxy.json` persistence, `Include`-aware recursive
    `~/.ssh/config` expansion via `std.sys.Fs.list`, target/port
    validation, terminal/summary error helpers, integer byte/rate
    formatters) with unit tests in `stage34_tests.blood`.
  - Replaced the naive port probe and fixed port `1080` in `PageHost.m`
    with a shared SOCKS5 broker on `127.0.0.1:<sharedPort>` (`SIGPIPE`
    ignored, `SO_NOSIGPIPE`/`TCP_NODELAY`, fail-closed when disconnected
    or retrying, `poll()` bidirectional relay, live active-connection
    count and 3 s rate ring) backed by `/usr/bin/ssh` on an ephemeral
    private loopback port (`launchctl getenv SSH_AUTH_SOCK`, Homebrew
    `PATH`, streaming stderr to
    `~/Library/Application Support/FishKit/ssh-proxy.log` + 80-line
    ring, genuine SOCKS5 handshake readiness probe, transient
    auto-reconnect with 1–30 s backoff, and async end-to-end SOCKS5
    CONNECT test to `1.1.1.1:443`).
  - Redesigned Settings → Connection (status banner, 3-step setup guide,
    inline `ui.TextField`s for port and host alias, `Search SSH config`
    picker + refresh, OpenSSH summary, LAN Direct / Kill Switch toggles,
    live activity metrics, Test endpoint / Save & Connect / Stop Tunnel,
    and Proxy Logs with Copy / Reveal) and updated Right Shelf → Proxy.
- **Smooth zero-reflow sidebar slide**: Added `exp_neg` +
  `step_width_anim_dt` with 4 unit tests in `kit/ui/{chrome,ui_tests}.blood`,
  `fish_set_insets_anim` in `PageHost.m` (freezes active page width
  once during animation inside `CATransaction setDisableActions:YES`,
  restores on settle and `fish_sync_tabs`), a 100 ms hover-leave grace
  delay, `let wide = s.rail_expanded || rw > 72.0`, and fixed 16 ms
  loop polling paced by VSync.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 47/47 Blood tests, 13/13 headless probes, 4/4 signed arm64
  builds, `audit`, `budget`, `report`; Surffish: 18 system libraries,
  102 Blood objects). Root `bun run format:check`, `bun run typecheck`,
  and `bun run test` (1,244/1,244) passed (`bun lint` flagged only the
  pre-existing top-level `return result;` in
  `poc/fishkit/resources/bramble_unlock.js`).

## MVP polish 5 — top-frame double-click zoom, in-window popup/popout input, Esc Glance, proxy sync, nav cluster & fixed sidebar toggle

- **Top-frame double-click zoom/minimize (`PageHost.m`)**: Added
  `topbarRightStripWidth` and a double-click handler in `_edgeDownMon`
  for the empty top 44 pt chrome band (excluding traffic lights, right
  utility icons, `addressBox`, `navCluster`, Glance, popups, and
  fullscreen), honoring macOS `AppleActionOnDoubleClick` (`None`,
  `Minimize`, or default zoom).
- **In-window extension popup & detached popout (`PageHost.m`)**:
  Replaced `NSPopover *_extPopup` with an in-window floating card above
  `metal_view` and `_clip` (`presentFloatingExtensionWebView:width:height:`,
  transparent click-outside dismiss backdrop, shadow card + rounded clip,
  focus promotion, and `closeExtensionPopup`), eliminating the
  `_NSPopoverWindow` key-window routing failure so typing works directly
  through Blood's sibling-above-metal path. Added
  `FishExtensionPopupWindow` / `FishExtensionPopupTab`,
  `openWindowsForExtensionContext:` / `focusedWindowForExtensionContext:`,
  and `WKWebExtensionWindowTypePopup` handling in
  `openNewWindowUsingConfiguration:` so Bramble's unlock/autofill icon
  opens in the floating card instead of a full tab. `presentPopupForAction:`
  uses `action.popupWebView` directly without touching `action.popupPopover`
  and preserves the active popup when re-invoked for the same action
  (keeping `PageExtensions.m` intact); `fish_extension_perform_index`
  toggles closed on repeat toolbar clicks. Guarded
  `decidePolicyForNavigationAction:` for non-`FishPage` popup/popout views.
- **`Esc` closes Glance and unpinned popups (`PageHost.m`)**: Focused
  Glance `WKWebView` on open, restored focus to the active page on close,
  and replaced `_extPopupKeyMon` with an `NSEventMaskKeyDown` monitor
  closing Glance or an unpinned extension popup/popout on `keyCode == 53`.
- **Proxy broker close sync, port sync & Connection UX (`PageHost.m`,
  `main.blood`)**: Added `brokerPort` and `brokerClosedSem` so
  `closeSharedBroker` waits for socket close before rebinding, cleared
  stale `_sshTestResult` on stop/start/port change, applied WebKit proxy
  configs immediately on SSH readiness before `wakeBlood`, and tested
  `_brokerPort ? _brokerPort : _proxyPort` in `startSSHTest`. In
  `main.blood`, separated pill button container and label styles (fixing
  `Copy Lo...` truncation across all `.Connection` buttons), added
  dirty-state hints and `Save & Reconnect` when running with unsaved
  edits, switched running `CycleProxyPort` / `SelectSshHost` to
  `.SaveAndConnectProxy`, and committed valid unsaved edits on
  `ToggleSshTunnel` when starting.
- **Nav cluster beside URL bar & fixed bottom-left sidebar toggle
  (`PageHost.m`, `main.blood`)**: Added `FishToolbarButton` and a native
  28×28 `Back` / `Forward` / `Reload`/`Stop` `navCluster` glued 6 pt left
  of `_addressBox` (with `canGoBack`/`canGoForward` KVO and dynamic
  trailing constraint synced to pinned extensions). Removed `toggle`,
  `tb_back`, `tb_fwd`, `tb_stop`, and `tb_reload` from `draw_topbar`, and
  placed the sidebar toggle at the fixed bottom-left coordinates
  (`left: 14.0`, `bottom: 8.0`, 30 pt footer row) in both expanded and
  collapsed states. Added 2 Blood unit tests covering proxy reconnect/commit
  logic and expanded/collapsed/dirty `.Connection` rendering.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 49/49 Blood tests, 13/13 headless probes, 4/4 signed arm64
  builds, `audit`, `budget`, `report`; Surffish: 18 system libraries,
  102 Blood objects). Root `bun run format:check`, `bun run typecheck`,
  and `bun run test` (1,244/1,244) passed (`bun lint` flagged only the
  pre-existing top-level `return result;` in
  `poc/fishkit/resources/bramble_unlock.js`).

## MVP polish 6 — Safari UA, dark defaults, cleaned sidebar, Cmd+drag pins, Cmd+Click bg tabs & instant-wake sleep

- **Authentic Safari User-Agent (`PageHost.m`)**: Added
  `dispatch_once`-memoized `fishSafariApplicationNameForUserAgent()`
  reading `CFBundleShortVersionString` from
  `/Applications/Safari.app/Contents/Info.plist` (OS major fallback) and
  set `config.applicationNameForUserAgent` for non-extension web
  configurations so sites like Gmail no longer show an unsupported-browser
  banner (no WebKit update required).
- **Dark mode defaults (`PageHost.m`)**: Set `NSApp.appearance` to
  `NSAppearanceNameDarkAqua` in `attach:` and added
  `fishApplyDarkWebViewDefaults(...)` (dark `appearance` + dark
  `underPageBackgroundColor`) across tabs, Glance, popout windows, and
  extension popups.
- **Cleaned sidebar top & bottom Spaces (`main.blood`)**: Removed the
  hardcoded 4-button `fav_grid` from the expanded sidebar so pinned tabs
  and open tabs start cleanly at the top, and moved `space_bar`
  (`Home` / `Work` / `Play`) down above `rail_footer` behind a subtle
  hairline.
- **Cmd+drag pinned-tab sorting (`tabs.blood`, `core_tests.blood`,
  `main.blood`)**: Added space-aware pure-Blood helpers
  (`TabStore.pinned_ids_in_space`, `TabStore.move_pinned_in_space`,
  `pin_hit_from_coord`, `pin_slot_from_coord`) with unit tests. Wired
  `EV_MODS`, `EV_BLUR`, `EV_DOWN`, `EV_MOVE`, and `EV_UP` in `main.blood`
  for Cmd+drag reordering in both the expanded horizontal pin strip and
  the collapsed vertical rail (with subtle armed/active borders, tap-to-select
  when released without moving, hover-leave suppression while dragging,
  and fixed `is_alt` bit mask for Option/Control).
- **Cmd+Click / Middle-Click lazy background tabs (`PageHost.m`,
  `tabs.blood`, `main.blood`)**: Intercepted Cmd+Click and middle-click
  HTTP(S) links in `decidePolicyForNavigationAction:` (leaving
  `Cmd+Shift+Click` for foreground tabs and plain `Shift+Click` for
  Glance) and `createWebViewWithConfiguration:`, posting
  `FISH_CMD_OPEN_URL_TAB` with `arg: 1` for background. Background opens
  use `TabStore.open_background` (inserted right after the active
  unpinned tab, keeping selection unchanged) in a sleeping state so no
  WebKit view spawns until the user clicks the tab.
- **Instant-wake auto-sleep (`PageHost.m`, `settings.blood`,
  `tabs.blood`, `core_tests.blood`, `main.blood`)**: Added
  `FishSettings.sleep_after_secs` (default `300 s`, cycling
  `Off / 1 / 3 / 5 / 15 min` via Settings → General
  `Auto-Sleep Background Tabs`, preserving legacy JSON files),
  `Tab.last_active_ns`, `TabStore.mark_active`, and
  `TabStore.sleep_idle` (skipping selected, pinned, audio, fullscreen,
  and non-HTTP tabs). `PageHost.m` captures `WKWebView.interactionState`,
  pauses media, saves a `<= 1280px` snapshot (LRU cap 24) before removing
  the page, restores `intendedURL` + `interactionState` on wake, and
  cross-fades a full-size `_wakeOverlay` over `0.12 s` on commit/finish.
  `fish_tab_url` falls back to `intendedURL` so `wake_selected_tab` does
  not clobber restored `interactionState`.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 57/57 Blood tests, 13/13 headless probes, 4/4 signed arm64
  builds, `audit`, `budget`, `report`; Surffish: 18 system libraries,
  102 Blood objects). Root `bun run format:check`, `bun run typecheck`,
  and `bun run test` (1,244/1,244) passed (`bun lint` flagged only the
  pre-existing top-level `return result;` in
  `poc/fishkit/resources/bramble_unlock.js`).

## MVP polish 7 — context clicks, reopen closed, audio visibility & sleep guard, auto-reconnect proxy, shelf/extensions redesign & regression contracts

- **Option / Control / Right-click tab context menu (`PageHost.m`,
  `main.blood`)**: Fixed `_edgeDownMon` sidebar right-click posting
  Blood's right-button bit (`1uLL << 16`) instead of `2u` (`MOD_SHIFT`).
  Added `is_context_click_mods(mods)` (Option, Control, or non-Left
  button) in `main.blood`, guarded `update_with_effect` under
  `alt_context_click` so only `.Select`/`.TabMenu` pass through, and
  routed all three context-click gestures through the same immediate
  `EV_DOWN` synthetic dispatch (also excluding them from Cmd+drag pin
  reordering).
- **`Cmd+Shift+T` reopen closed tab (`PageHost.m`, `main.blood`)**:
  Uppercased shifted menu key equivalents in `installMenu` (`@"T"` for
  Reopen Closed Tab, `@"P"` for Pin/Unpin Tab, `@"L"` for Autofill
  Login) to match AppKit/Blood shifted event matching. Synced active tab
  metadata before `CMD_CLOSE_TAB`, cleared `settings_open`/`palette` and
  returned `.OpenActiveUrl` only when `reopen_closed()` succeeds, and
  marked reopened tabs active on wake.
- **Phantom audio fix, playing-tab auto-sleep guard & cross-space audio
  UI (`PageHost.m`, `chrome.blood`, `tabs.blood`, `main.blood`)**: Added
  `silenceAndStopWebView:` (`pauseAllMediaPlayback`,
  `closeAllMediaPresentations`, delegate clear, `stopLoading`, blank
  load) in `removePage:` and `closeGlance`. Lowered playback polling to
  2 s across all live pages plus an immediate poll of the outgoing tab
  on switch. Guarded `sleepTabWithIdentity:` against `_audioPlaying` and
  live `requestMediaPlaybackStateWithCompletionHandler:` (aborting via
  `CMD_ABORT_SLEEP_AUDIO = 35` and `TabStore.abort_sleep_audio`), kept
  sleeping tab URLs intact (`savedSleepURLs` fallback in `fish_tab_url`
  plus non-empty guard in `TabStore.update_meta`), and cleared
  `sleeping` when `audio` is true. Added `PLAYING AUDIO` strip in the
  expanded sidebar (`audio_strip`), other-space audio tiles in the
  collapsed rail (`c_audio_strip`), persistent teal speaker badges on
  playing tab rows even with favicons, and teal rings on playing rail
  tiles.
- **Proxy auto-reconnect across restarts & sleep/wake (`PageHost.m`,
  `main.blood`)**: Persisted `ProxyConfig.auto_connect` (`true` on
  connect/save, `false` on explicit stop, toggleable via
  `ToggleProxyAutoConnect`), auto-started the tunnel on launch when
  enabled, narrowed `fishIsTerminalSSHError` to permanent
  auth/hostkey/config errors, and added `NSWorkspaceDidWakeNotification`
  handling (`handleSystemWake:`) to reset retry backoff, ensure the
  shared broker is listening, and reconnect after 1.5 s.
- **Right Shelf redesign (`main.blood`)**: Upgraded `.Proxy` with a
  condensed live status banner, `Connect` / `Save & Reconnect` / `Stop`
  - `Test` buttons, inline editable SSH host & custom SOCKS5 port
    fields, `Auto-Reconnect`, `Kill Switch`, `LAN Direct`, per-site
    routing, `~/.ssh/config` host picker with refresh, and `Full Settings
& Logs…`. Cleaned `.Tools` by removing legacy extension/session probe
    stubs and adding `Sleep Inactive Tabs`, `Manage Extensions…`, and
    `Open Settings…`. Updated `.Settings` with Quick Settings (`Window
Glass`, `Auto-Sleep Tabs`, `Glance Shift+Click`, `HTTPS-Only Mode`)
    and real installed extensions instead of the hardcoded catalog.
- **Direct store installs & transparent WebKit API check (`PageHost.m`,
  `store.blood`, `core_tests.blood`, `main.blood`)**: Removed the baked
  `COMPATIBLE STORE CATALOG` from Settings → Extensions (keeping
  `pinned_default_extensions()` in `store.blood` for `cli` and
  `stage34_tests`), added direct Chrome Web Store & Firefox Add-ons
  links (`OpenStoreUrl`), and documented supported/partial/unsupported
  WebKit APIs. Added `analyze_webkit_compat` and `store_page_kind` in
  `store.blood` with unit tests. In `PageHost.m`, added a top-center
  `_storeBanner` (`Add to Surffish`) on Chrome Web Store & Firefox AMO
  detail pages, intercepted `.xpi`/`.crx` downloads, and routed all
  four install paths through a unified temp staging directory and
  `NSAlert` manifest compatibility sheet listing Supported, Partial /
  Limited, and Unsupported APIs before committing.
- **Regression contract tests (`core_tests.blood`, `main.blood`)**:
  Added unit tests for `analyze_webkit_compat`, `store_page_kind`,
  sleeping-tab URL protection, `abort_sleep_audio`,
  `audio_tab_indices`, `ProxyConfig.auto_connect`,
  `is_context_click_mods` / `alt_context_click`, `ReopenClosed`,
  cross-space `audio_strip` / `c_audio_strip`, and layout contracts
  locking down the sidebar, topbar, shelf, and Extensions settings.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 67/67 Blood tests, 13/13 headless probes, 4/4 signed arm64
  builds, `audit`, `budget`, `report`; Surffish: 18 system libraries,
  102 Blood objects). Root `bun run format:check`, `bun run typecheck`,
  and `bun run test` (1,244/1,244) passed (`bun lint` flagged only the
  pre-existing top-level `return result;` in
  `poc/fishkit/resources/bramble_unlock.js`).

## MVP polish 8 — URL/newtab race, accurate audio, dynamic SOCKS5 fallback, shelf polish & standalone `fishkit_ui`

- **URL, Gmail & store link navigation + `file://` guard (`omnibox.blood`,
  `history.blood`, `tabs.blood`, `PageHost.m`, `main.blood`,
  `PageSession.m`)**: Queued pre-layout navigations in
  `_pendingInitialURLs` and invoked `open_url_in_host` before `layout(s)`
  so WebKit never drops an `https://` load behind `loadHTMLString`
  `newtab.html`. Added `fishIsInternalNewTabURL()` guards across
  `fish_open_url`, `displayURLStringForPage:`, `fish_tab_url`,
  `fish_tab_title`, and `reload:`. Added hidden transient
  `_popupRedirectors` `WKWebView` handling (5 s timeout) in
  `createWebViewWithConfiguration:` so Gmail `window.open("", "_blank")`
  redirects open real tabs. Rejected `file:`, `javascript:`, `data:`,
  `blob:`, and `http(s)://file///` in `resolve_omnibox`,
  `HistoryStore.record`/`decode`, and `TabStore.update_meta`. Expanded
  `PageSession.m` to pin pre-layout URL queuing, blank-tab `file://`
  non-leakage, and `file:///etc/hosts` rejection.
- **Accurate audio detection & removed `PLAYING AUDIO` strip (`PageHost.m`,
  `main.blood`)**: Removed `audio_strip` and `c_audio_strip` from the
  sidebar while retaining persistent audio icons on playing tabs. Added
  `checkPageAudible:completion:` combining
  `WKMediaPlaybackStatePlaying` with a `defaultClientWorld` JS audit in
  `.app` bundles (checking unmuted, non-paused, non-ended, `volume > 0`,
  `readyState >= 2` `<video>`/`<audio>` elements while preserving the
  headless `PageDiagnostics.m` F18 contract), cleared `_audioPlaying` on
  `didStartProvisionalNavigation:`, and re-polled on
  `didFinishNavigation:`.
- **Dynamic always-on shared SOCKS5 broker (`proxy.blood`, `window/package.blood`,
  `PageHost.m`, `main.blood`, `PageDiagnostics.m`)**: Added
  `ProxyConfig.direct_fallback` (default `true`), `BrokerMode`, and
  `desired_broker_mode(phase, kill_switch, direct_fallback)`. Added
  `fishConnectRemote`, RFC 1928 `handleSocksDirectClient:brokerGen:`
  (IPv4/domain/IPv6 `CONNECT`), `stopSSHKeepingBroker:`, broker socket
  reuse, and `fish_broker_configure` (shutting down active direct FDs
  when Kill Switch arms) so local apps pointed at `127.0.0.1:<port>`
  keep internet access via direct passthrough when SSH is off and fail
  closed when Kill Switch is armed. Updated `startSSHTest`, shelf `.Proxy`
  banner, and Settings → Connection banner to report exact tunnel,
  direct-passthrough, or kill-switch state. Added loopback RFC 1928
  direct-passthrough, Kill Switch fail-closed, and clean-close checks
  to `PageDiagnostics.m` (using `Host: 127.0.0.1:<port>` for the fixture
  server).
- **Shelf typography, duplicate control removal & `HostText` rendering
  (`components.blood`, `main.blood`)**: Switched live window rendering to
  `scene.step_host_with(s, mut sh, draw)` so CoreText (`HostText`)
  measures labels accurately (keeping `ui.OutlineText {}` for `FakeShell`
  tests and `poll_window`). Enforced `text_input` single-line vertical
  centering (`h - pad.top - pad.bottom <= font_pt * 2.2`). Condensed
  Right Shelf spacing with side-by-side `HOST`/`PORT` fields and a
  `Direct Fallback` toggle. Removed Reopen Closed UI buttons (keeping
  `Cmd+Shift+T`) and removed duplicate sidebar footer/collapsed buttons
  (`f_lib`, `f_hist`, `f_prefs`, `c_prefs_row`), leaving only the fixed
  bottom-left sidebar toggle.
- **Cmd+drag pinned-tab reorder & anti-regression contracts
  (`main.blood`)**: Switched pinned-tab hit-testing and slot targeting to
  `scene.rect_of` (`hit_pinned_tab_in_scene`, `target_pin_slot_in_scene`,
  `handle_pin_drag_down`/`move`/`up`), stopped `EV_UP` (`mods == 0`) from
  clearing `s.cmd_held`, and added `FakeShell` contract tests covering
  Cmd+drag reordering, removed `audio_strip`/`reopen`/footer duplicates,
  side-by-side shelf fields, `OpenStoreUrl`, and
  `ToggleProxyDirectFallback`.
- **Standalone reusable `fishkit_ui` kit (`kit/ui/package.blood`,
  `tokens.blood`, `chrome.blood`, `components.blood`, `shell.blood`,
  `ui_tests.blood`, `README.md`)**: Decoupled `fishkit_ui` from
  `fishkit_core` (depends only on `ui`), extracted base Liquid Glass
  components (`symbol_button`, `mini_symbol_button`, `rail_icon_tile`,
  `list_row`, `compact_row`, `setting_row`, `pill_button`, `text_input`,
  `status_banner`, `segment_icon_tab`, `segment_text_tab`, labels,
  separators, `monogram_badge`, `site_badge`) and shell scaffolds
  (`GlassShellState`, `glass_window_apply`, `topbar_frame`,
  `inspector_frame`, `settings_frame`), and added documentation plus
  standalone `FakeShell` tests (with top-level draw helpers in
  `ui_tests.blood` matching `window/main.blood`). Fixed the
  `inspector_frame` 2-closure snippet in `kit/ui/README.md`.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 75/75 Blood tests, 0 refused, 13/13 headless probes, 4/4
  signed arm64 builds, `audit`, `budget`, `report`; Surffish: 18 system
  libraries, 102 Blood objects).

## MVP polish 9 — New Tab `file://` fix, persisted pinned tabs, New Tab pinned sites & full Private View

- **Eliminated `file:///.../Contents/Resources/` address-bar leak on New
  Tab (`PageHost.m`, `PageSession.m`)**: Updated `navigate:` to fall back
  to `[self displayURLStringForPage:self.current]` instead of raw
  `self.current.URL.absoluteString`; updated `focus:` to sync `_address`
  and `currentEditor.string` to `display` before `selectText:nil`; ended
  active address-bar editing on tab switches in `syncOrder:` before
  `refresh`; snapped `controlTextDidEndEditing:` back when unfocused
  input is empty or `file:`; and guarded `contextMenuCopy:` against
  internal New Tab URLs. Extended `PageSession.m` to assert
  `fish_focus_address` on a blank New Tab never leaks `file://`.
- **Persisted pinned tabs, pin order & Spaces across restarts
  (`tabs.blood`, `core_tests.blood`, `main.blood`)**: Extended
  `SessionSnapshot` (v2, backwards-compatible with v1 JSON) with
  `active_space`, `titles`, and `spaces`, excluding `private_tab`s and
  scrubbing `file:`/`about:`/`javascript:`/`data:`/`blob:` URLs. Added
  `session_filename`, `load_session`, and `save_session`
  (`session-persistent.json` / `session-ephemeral.json`). Wired
  `restore(mut s)` in `main.blood` to restore the Blood session first
  (queuing HTTP(S) URLs via `open_url_in_host` before `layout(s)` and
  falling back to `NSUserDefaults` only for first-run migration) and
  saved session state on tab mutations, Cmd+drag pin reorders, metadata
  commits, profile switches, and clean shutdown.
- **Persisted New Tab pinned sites (`library.blood`, `chrome.blood`,
  `package.blood`, `PageHost.m`, `newtab.html`, `main.blood`,
  `core_tests.blood`)**: Added `NewTabPin` and `NewTabPinsStore`
  (`newtab-pins.json`, max 12 pins, bare-host normalization, maps URL
  preservation, explicit empty-list preservation) in `library.blood` with
  unit tests. Added `surffishNewTab` `WKScriptMessageHandler` (origin-
  gated to internal New Tab pages) plus `fish_set_newtab_pins` /
  `fish_pending_newtab_pin`, `CMD_NEWTAB_PIN_ADD` (36),
  `CMD_NEWTAB_PIN_REMOVE` (37), `CMD_PIN_TAB_TO_NEWTAB` (38), and a
  `"Pin to New Tab"` tab context-menu item. Upgraded `newtab.html` to
  render persisted pinned sites dynamically with monogram + lazy favicon
  overlays, hover/right-click removal, inline `+ Add site` form, and
  persisted wallpaper/dim preferences.
- **Full Private View (`tabs.blood`, `PageHost.m`, `newtab.html`,
  `main.blood`, `PageSession.m`)**: Disabled `webExtensionController`
  for private tabs (keeping proxy + Ad Shield active), wiped
  `_privateStore` immediately when the last private tab closes, excluded
  private tabs from `recordHistory:`, `sessionRecord`, `SessionSnapshot`,
  `TabStore.sleep_idle`, and `closed` recovery, and inherited private
  mode when opening new tabs from a private tab (`arg` bit 1 on
  `CMD_OPEN_URL_TAB`). Added purple `_privateBadge` pill + violet
  address-box tint in `PageHost.m`, desaturated violet backdrop + Liquid
  Glass `#privateHero` card (read-only pinned sites) in `newtab.html`,
  violet private tab styling and a collapsed-rail `New Private Tab`
  button (`c_priv_row`) in `main.blood`, and `Cmd+Shift+N` menu shortcut.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.22`, 85/85 Blood tests, 0 refused, 13/13 headless probes, 4/4
  signed arm64 builds, `audit`, `budget`, `report`; Surffish: 18 system
  libraries, 103 Blood objects). Root `bun run format:check`,
  `bun run typecheck`, and `bun run test` (1,244/1,244) passed.

## MVP polish 10 — Blood 0.0.23 toolchain bump

- **Blood `v0.0.23` (`f3fc22c`, store vintage `#ce5d0f30`)**: Re-pinned
  `lab.sh` (SHA-256-checked `blood-0.0.23-macos-arm64.tar.gz`) and
  `package.lock` (`blood pkg update`; `ui` package hash
  `2d8c5fc9a8c72a319e504cd822a4dd6c45770d2f3694f727d7c91d4114fbfb63`).
- **User-cache store**: 0.0.23 moves locked packages and the workspace
  store out of the repo `.blood/` into `~/.cache/blood/v1/…`. The native
  seam now resolves `ui` headers at build time instead: `lab.sh` passes
  the locked package root (`blood pkg info ui --json`) as `-I` to the
  probe compiles and exports `FISHKIT_UI_PKG`; the `BLOOD_CC` wrapper
  (`tools/compiler.sh`) injects the same `-I` for `blood build`/`blood
test`; `window/PageHost.m` and `tests/Page*.m` include
  `mac/ui_abi.h` / `mac/ui_types.h`. `tools/audit.ts` resolves locked
  packages through `blood pkg info`, accepts absolute user-cache object
  paths, and counts the new shared `libblood_std` archive members;
  CI/release no longer preserve the unused `.blood/` across runs.
- **0.0.23 source updates**: `assert … is .Some(x)` bindings must live in
  the same expression as their uses (merged the settings round-trip
  asserts); `DownloadLedger.remove`/`clear_finished` clone ledger items
  before pushing (view-escape borrow rule); `draw_shelf` match arms are
  qualified `ShelfTab.X`. The downloads probe's "Frame load interrupted"
  race — WebKit's provisional failure landing before `didBecomeDownload`
  — is absorbed by a per-page `downloadTransition` flag that `finish:`
  consumes, and hold selection falls back to a previous download's held
  URL so download-chained navigations keep presenting the page URL.
- **Verification**: `bash poc/fishkit/lab.sh verify` passed (Blood
  `0.0.23`, 95/95 Blood tests, 0 refused, 13/13 headless probes, 4/4
  signed arm64 builds, `audit`, `budget`, `report`; Surffish: 18 system
  libraries, 190 Blood objects). Root `bun run format:check`,
  `bun run typecheck`, and `bun run test` (1,245/1,245) passed.

## F2 host decision

**Continue with Blood-owned FishWindow as the primary route.** The initial
UI check was positive, the workspace now shares one reducer, and the native
adapter demonstrates page creation, teardown, profile switching and glass
without modifying Blood. FishKitLab stays as the Swift + Blood fallback and
comparison host. This is a route decision, not a pass of W01–W05: real
window checks in [COMPARE.md](COMPARE.md) remain open. If they expose
focus, IME, overlay-order, clipping or resize failures that need a renderer
fork or competing event loop, switch to FishKitLab and record why.

## Stack review — persistence, shield, status and the F8 verdict

The post-wipe stack review ranked five migrations. Item 1 (the six
Foundation-only lab files) landed in [MIGRATION](MIGRATION.md); items 2–5
close here.

- **PageHost persistence — converged, not migrated.** `history.json` and
  `library.json` already have a single writer: Blood
  (`fishkit_core.save_history`/`save_library` called from
  `window/main.blood`), one schema each. `PageHost.m` never wrote them;
  its `refreshOmniboxDiskCaches` is an mtime-cached reader feeding the
  native omnibox completion, and its per-store UserDefaults URL array is
  the native host's own history feed for the same menu. Reader versus
  writer, not two writers — the review's premise predated the Blood
  writers taking over the files.
- **ShieldRules selection — migrated.** The pure shield surface delegates
  to fishcore under BLOOD: `fish_content_hash` and `fish_host_id` (the
  FNV-1a pair; the host hash mirrors `kit/core/omnibox.blood`'s
  `fnv1a_host_id` and the Obj-C `FishHostID` bit-for-bit),
  `fish_shield_rule_count` (the quoted-`"trigger"` scan) and the
  default/combined JSON builders — the combined JSON splices the curated
  array body into the fixed-order default rules without reparsing either.
  A dual-variant compile keeps both stories honest: `out/ShieldRules.o`
  still backs the control app and the PageHost probes, while
  `out/ShieldRules-blood.o` backs FishKitLab and `test-blocking`, which
  now links the bridge and confirms the spliced JSON compiles (26 rules:
  3 fixture + 23 curated v1). The WKContentRuleList pipeline and the
  bundle lookup stay Obj-C, as planned.
- **examples/status — kept.** The F7 menu-bar companion is a shipped
  surface (verify builds it; it shares the persisted settings keys), not
  a demo. It stays native-glue in the budget.
- **F8 QuickJS bridge — parked, with a reason.** The bridge's emit
  callback must invoke a Swift-owned function pointer from inside
  QuickJS's CFunction. Blood's `std.ffi.CFn` carries function pointers,
  but std exposes no invoke surface for them — every ui-package use
  forwards C→Blood→C — so a Blood bridge would rework emission into a
  deferred queue. Feasible, but a semantic change to a probe-only
  optional bridge; the 221-line C bridge and the pinned QuickJS stay,
  gated by `test-js`. Revisit when the app itself needs the bridge.

## Adblock pass 2 — aliases, separator carets, cookie notices; YouTube parked

A pass over the live fetch (`fishkit adblock` on `adblock-lists.txt`) plus
the shield's known leaks. Compiled at the shipping caps: 143,496 rules
(116,054 network / 24,689 cosmetic / 2,753 allow) and 256 scriptlets — the
160k shard ceiling is not the constraint.

- **Scriptlet aliases and the cap.** uAssets spells the common scriptlets in
  uBO's short form — `aopr` alone is ~630 lines, the anti-adblock workhorse —
  and the compiler only knew the long names. `aopr` / `aopw` / `rmnt` now map
  onto the bounded subset, `abort-on-property-write` and `remove-node-text`
  join it, and `SCRIPTLET_CAP` moves 64 → 256: the old cap sat exactly on the
  compiled count, so everything past the first 64 lines of the first list was
  dropped. The injected bundle stays near 40 KB.
- **Separator carets and line anchors.** ABP's `^` was escaped as a literal
  and mid-pattern carets skipped whole lines (~13k, mostly cosmetic attribute
  selectors, a few hundred network rules). Carets now compile to a separator
  class (`[^A-Za-z0-9_.-]`), which WebKit rule regexes already take (`[^/]`
  ships in every rule); leading and trailing `|` anchors compile to `^`/`$`.
- **Cookie-notice lists.** uBlock's and EasyList's cookie-notice lists join
  the eight-hour fetch, so banners are hidden rather than answered.
- **Shard-cache invalidation.** The cache fingerprint covered only the raw
  list text, so a compiler change never invalidated a stale cache and pages
  kept the old rules. The fingerprint carries a version tag (v4 now).
- **`#@#` scope split.** Procedural-cosmetic scriptlet lines
  (`domain#@#+js(...)`) lost their domain scope — the compiler only split on
  `##` — so `pcgames.de,t-online.de#@#+js(set, CustomEvent, noopFunc)`
  stringified `window.CustomEvent` on every page and YouTube's boot died on
  `new CustomEvent(...)` with a "noopFunc is not a constructor" TypeError,
  leaving the whole site as skeletons. The scope now ends at the first of
  `##` or `#@#`; the v4 cache tag forces the recompile.
- **CLI.** `fishkit adblock <file> [max-rules]` prints the per-layer compile
  stats for any raw list, which is how the caps above were measured.
- **Sidebar titles stop moving on hover.** `draw_rail_tab_row` and
  `draw_group_header` now reserve the hover-revealed action slots in the
  title's width budget and trim the label with the cached text metrics
  (`fishkit_ui.fit_label`), so idle, hover and active rows render the same
  string on one line — previously a hovered row wrapped its title to two
  lines inside the 34 pt pill.
- **Parked: YouTube content blocking.** On the watch page the in-player ad
  still reaches the player and gets seeked to its end (the "skip" leaves the
  ad's end frame sitting there), and the right-rail sponsored engagement
  panel leaks past the sweep's selector list. The sweep now hides the
  promoted-sparkles, engagement-panel and player-overlay containers, but the
  SABR `isInlinePlaybackNoAd` stamp misses the current ad path, so blocking
  is still messy there. Saved for later: a watch-page probe (TESTS A04) that
  asserts no ad plays and no ad frame survives, then either a network-level
  ad-request block or a fresher InnerTube flag.
