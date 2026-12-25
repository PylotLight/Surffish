# Acceptance matrix and evidence

Initial status for every row: **unrun**. Report `pass`, `fail`, `blocked`,
`unsupported`, `manual pending` or `unrun` for each case and environment.
For combined rows record sub-results. An unavailable assertion cannot pass.

**Verification rules:** automated work is headless. Existing NSH reference
checks may use the approved `nsh test --target macos` launch path within
workspace restrictions. Do not script a GUI, inject input, automate dialogs,
change system preferences or use accessibility APIs to drive apps. A human
opens the Lab, exercises physical controls and supplies real-window captures.
An in-app scenario may seed deterministic data and collect counters; it does
not simulate user actions. No production accounts, secrets or browsing data.

## Build and rendering

| ID  | Check                                                                                            | Evidence required                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B01 | Clean arm64 build of counter and UI bundle                                                       | Exact pinned inputs, SDK, build logs, command lines and package inventory.                                                                             |
| B02 | Launch packaged app from Finder offline, quit and reopen                                         | Unique identity, no terminal/runtime prerequisite, no production data changed.                                                                         |
| B03 | Rust audit per target                                                                            | Tool paths, dependency tree, static archives/link map, dynamic library list and bundle contents; no unverified shipped inputs.                         |
| R01 | Frame at 1100×760 and 1440×900, narrow window, 1×/2× where available                             | Geometry tests plus real captures: one 37 pt band, 27 pt field, clear lights, no clipping or seam.                                                     |
| R02 | Same window over two high-contrast backgrounds, active/inactive                                  | Paired context captures including surroundings and reported native class/material. Glass on 26+, vibrancy on 15.x; classify unavailable OS separately. |
| R03 | Reduce Transparency, Reduce Motion, contrast and appearance changes                              | Human visual check of opaque fallback, readable controls and motion disabled; headless policy test separately.                                         |
| R04 | Expand/resize/pin rail, shelf, fullscreen, backing scale and live resize                         | Record settled and transition frames: no bleed, flicker, duplicate tint, gaps, stale hit regions or page recreation.                                   |
| R05 | Traffic lights, draggable space, tab order, right/middle click, keyboard shortcuts and VoiceOver | Human input notes per control, focus and accessibility labels, last-window quit.                                                                       |

Use the same wallpaper, app position, content, theme, OS and scale for
reference and Lab. Include collapsed, expanded, address-focus, New Tab,
page and extension-popover states. A transparent PNG alone may omit the
WindowServer backdrop. Include a human-captured context image over a
controlled background with unrelated windows hidden. Save paired images
and annotated differences; never substitute a mockup or offscreen render.

## WebKit

| ID  | Check                                                                                                                                                                                                                                   | Evidence required                                                                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W01 | New Tab → local A → B → back/forward/reload; second tab at C, third at D; reorder; relaunch with the same profile                                                                                                                       | Title, URL, history flags, favicon and scroll state follow the right tab; original view survives switches; order, URLs and selection restore from the session store.                                                                                                                         |
| W02 | Address field focus, composition/IME, prefix suggestions from profile history, copy/paste, page selection, trackpad scroll, context menus, overlay dismissal                                                                            | Human confirmation that each surface receives only its own events, suggestions stay prefix-bounded, and page regains focus.                                                                                                                                                                  |
| W03 | New window link (refused at eight ordered tabs), allowed redirect, cancelled navigation, unavailable host, denied scheme and invalid certificate                                                                                        | Each completion resolves once; no external launch, certificate bypass or navigation loop. The `/challenge` Basic challenge answers with the stored credential and the page commits; the `/capture` media prompt grants in a real window — headless probes park the query on the TCC context. |
| W04 | Close during load, inactive tab update, stale callback, content process termination                                                                                                                                                     | Deterministic reducer faults plus live evidence where available; recoverable error UI, no cross-tab mutation, pending counts drain. Simulated failure is not a real crash result.                                                                                                            |
| W05 | Relaunch disposable persistent profile, compare ephemeral profile and clear site data                                                                                                                                                   | Test cookies/storage survive only where expected; no cross-profile extension state or production access; history and session restore stay per profile.                                                                                                                                       |
| W06 | Find-in-page and page zoom in a real window: toolbar or menu entry, query, next/previous, hit label, tab-switch persistence, zoom steps, percent label and clamping                                                                     | Human notes per host: the bar opens over the page, matches highlight, the label reports hit/no-match, the query re-runs after switching tabs, and the zoom label tracks steps and survives relaunch per profile.                                                                             |
| W07 | Attachment download from a real window via an address-bar navigation to the fixture `/download`                                                                                                                                         | The file lands in the temp downloads folder and the diagnostics Downloads line counts in flight, done and failed; FishWindow's line refreshes on the next Blood round (recorded deferral, not a failure).                                                                                    |
| W08 | Download manager (headless probe + live shelf): inline octet-stream link keeps the page, `/download-slow` progress and cancel, remove/clear-finished, custom downloads folder, transient explicit-URL download, Cmd+J / ⌘D shelf access | `bash lab.sh test-downloads` passes the whole sequence; the shelf Downloads tab shows progress, cancel/open/reveal/remove rows, and a new download opens the shelf once. The window frame never exceeds its screen's visible frame after zoom/maximize.                                      |

## Native blocking

Serve a deterministic HTML page with a visible control, a candidate script
that sets a marker, an image and a cosmetic selector. Use two distinct
top-level test hosts (e.g. `localhost` and `127.0.0.1` after confirming
their behavior), unique no-store URLs and an origin request ledger.
No live ads, external DNS dependency or production subscriptions.

| ID  | Check                                                                                   | Evidence required                                                                                                             |
| --- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A01 | All extensions off, native shield off → on → off, fresh load each time                  | Candidate requests observed → absent → observed. Control always reaches server. Distinguish CSS hiding from network blocking. |
| A02 | Except site A, leave B protected, switch tabs, redirect, relaunch and remove exception  | Per-host ledger and saved settings; no bleed or unprotected initial navigation.                                               |
| A03 | Bad rule JSON, delayed older compile, toggle during navigation, reload                  | Last valid revision retained, visible diagnostic, no stale install or duplicated list.                                        |
| A04 | YouTube watch page with mid-rolls; `music.youtube.com`; `youtube-nocookie.com` embed    | No ad plays, no ad-blocker enforcement popup, no fake-buffering stall on any of the three hosts.                              |
| A05 | Cold start with no `adblock-lists.txt`; delete the file and relaunch                    | Filter lists fetched automatically at startup (and on the 8-hour timer); per-layer compile counts update on the shield row.   |
| A06 | Except two sites from the toolbar, remove one via the settings ledger, relaunch         | Both rows appear with hostnames; removal persists across relaunch; a fifth exception keeps every slot.                        |
| A07 | `.user.js` with `@match *://*.youtube.com/*` and a `GM_setValue` call in `userscripts/` | Script runs on YouTube only; Settings shows the count; **Userscripts → reload** re-scans without relaunching.                 |
| A08 | Navigate to a URL carrying `utm_source=…`                                               | `$removeparam` strips the parameter before commit; address bar and history record the cleaned URL.                            |

## WebExtensions and Bramble

Use [local probe](fixtures/test-ext/manifest.json) only for loading:
its worker is empty. Treat the archived NSH PoC's options, action and
uBlock-store fixtures (git history) as behavior references, not runnable FishKit
tests or proof of functionality.

| ID  | Check                                                                                              | Evidence required                                                                                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| X01 | Valid/invalid local package, duplicate, denied host, permitted host                                | Stable ID, useful failure, one context, marker only on permitted origin.                                                                                                                                                   |
| X02 | Owned MV3 worker message round trip, injected marker before/after loading, activate another tab    | Distinct per-tab nonces and replies. Report existing-page reload requirements.                                                                                                                                             |
| X03 | Runtime action/icon, popup anchored to button, New Tab action, options and extension-requested tab | Real images, correct active tab and extension URL, popup dismissal, no orphan blank page.                                                                                                                                  |
| X04 | Disable, restart, enable, unload, repeat                                                           | No residual scripts on fresh navigation, duplicate handlers or unexpected permissions.                                                                                                                                     |
| X05 | Pinned Bramble: startup, popup, options, handshake and fill on owned test form                     | Per-step outcome; human uses disposable vault with dummy data only. Record field match as boolean; no values in logs or captures.                                                                                          |
| X06 | Bramble website passkey vs extension-origin registration vs extension PRF                          | Separate manual, opt-in outcomes with OS, signing, origin and sanitized error name. Known NSH `SecurityError` for `rp.id=bramble.sh` is a hypothesis to compare. No RP rewrite or fabricated success.                      |
| X07 | App-managed local Touch ID key, session quick unlock, native messaging                             | Separate design/approval gates. Initially blocked unless separately implemented and reviewed. Later test consent, cancel, relock, restart and recovery independently.                                                      |
| X08 | Pinned uBlock Origin Lite alone, native shield off                                                 | Record manifest/DNR errors and ruleset status. Use an owned resource matched by a verified enabled packaged rule with a control and extension-off repeat. If no safe matching fixture exists, blocking remains unverified. |
| X09 | Both real extensions, then toggle native blocking; separately classify store install/update        | Detect action collisions, grants and attribution. Store UI, download, integrity verification, activation and update rollback each require separate evidence; deferred by default.                                          |
| X10 | Host registries: app grants, denial, both app channels, popup identity, reload identifier          | Headless probes compile the shipping adapters; the anchored popover and options-tab sanity stay manual.                                                                                                                    |

Use a second owned extension with a tiny deterministic DNR rule if the real
package is unavailable. Its pass establishes only that rule on that WebKit
version. Neither a store listing nor a loaded popup demonstrates blocking.

## Performance, second app and optional runtime

| ID  | Check                                                                             | Evidence required                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P01 | Release bundles, matching machine/OS, fixture pages and extension state           | Five fresh-process launches per build; report individual samples and median to first presented frame and first usable page. Distinguish cold caches from warm relaunch.              |
| P02 | Blank, 1, 5 and 20 tabs; quiet 60 s settle then 5 min idle                        | CPU, wakeups, physical footprint, live views and observed WebKit processes. Record PID attribution method including XPC helpers, shared-memory caveats and missing data.             |
| P03 | 100 open/close transitions in lifecycle harness; 20-tab 10 min soak, close to one | Live handles/observers return to baseline after drain, no crashes, pending callbacks or continuous idle redraw. Plot memory trend separately from caching. Multi-hour soak deferred. |
| P04 | Rail animation and page resize under load                                         | Frame-time distribution, display refresh, missed frames and human review. Compare with same NSH workload.                                                                            |
| S01 | Menu bar utility with settings and popover                                        | Launch, toggle, dismiss, relaunch, quit; no browser instance, JS engine or leaked status item.                                                                                       |
| J01 | Trusted TSX counter and keyed tabs                                                | Same identities/actions as Blood; exception, exhaustion and late jobs leave usable host. Inspect shutdown and bytecode version mismatch handling.                                    |
| J02 | Port one representative component twice                                           | Report code changed, dependencies, startup, footprint, bundle size and interaction cost with/without JS.                                                                             |

Proposed review thresholds, not measurements: investigate >10% median
startup or footprint regression against comparable NSH runs, idle CPU
above 1% of one core on static local pages, or repeated frame misses at
the display's refresh budget. Rerun noisy comparisons. A single sample,
incomplete process accounting or different sites cannot support a win.

## Decision record

Store local artifacts under ignored `out/evidence/<run-id>/`; summarize
only sanitized results in `RESULTS.md`. Include test ID, status, revision,
toolchain/OS/hardware, host route, fixture versions, expected and observed
behavior, reproduction steps, artifacts, reviewer and remaining uncertainty.

- **First milestone:** B01–03, R01–05, W01–05, A01–03, X01–04. No green
  claim for missing manual/OS evidence. Publish partial results by cohort.
- **Adopt Blood UI** only if rendering and input pass and the host changes
  are maintainable. Otherwise evaluate the AppKit control on identical cases.
- **Browser decision:** if critical extensions fail, keep the working browser
  path available. A successful frame can still support utility apps.
- **Framework decision:** S01 establishes a second consumer. J01–02 decide
  the optional JS path. Neither permits deleting NSH or shipping a release.

## Coverage after the feasibility decision

Use [the manual checklist](../../docs/fishkit-manual-checklist.md) and this
file as the later product backlog. Record gaps rather than silently treating this
Lab as parity. In order:

1. Settings migration, session recovery, private windows, downloads, search,
   bookmarks, history, imports, permissions, trust and proxy fail-closed tests.
2. Filter subscriptions, store verification/update lifecycle, reviewed
   credential adapters, media/video/fullscreen, page tools and sharing.
3. Spaces, groups, split view, mini windows, shelf content, New Tab widgets,
   feeds, reader, diagnostics, long soak, distribution and signed updates.

Keep unsupported WebKit APIs explicit. Android remains outside this plan.
