# FishKit migration inventory

Maps the [NSH checklist](../nsh/CHECKLIST.md) to FishKit evidence and future
work at the F16/F17 extension-parity and settings batch (F13 page tools,
downloads and the F14–F15 delegate tail land earlier; the batch hashes are
in RESULTS.md). Automated evidence lives in [RESULTS.md](RESULTS.md); manual
checks live in [the tracked checklist](../../docs/fishkit-manual-checklist.md).

## Gate decisions

| Gate                 | Decision                                            | Evidence / caveat                                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blood UI             | **Adopt as primary route** with FishKitLab fallback | F2 host decision; unpatched Metal window, native WebKit siblings, shared reducer. Real-window R/W checks remain open.                                                                                                           |
| WebKit compatibility | **Viable with recorded limits**                     | Content rules A01–A03, owned extensions X01–X04, pinned packages X05–X09. DNR/webRequest parity, extension WebAuthn and process crashes still need per-case evidence.                                                           |
| Rust removal         | **Met for the probes**                              | No project Rust, Cargo step or Rust symbols; clean replay and per-target audits pass. Compiler/runtime internals remain trusted.                                                                                                |
| TSX / QuickJS reuse  | **Keep optional; bridge measured**                  | J01–J02 closed headlessly: pinned QuickJS bridge with budget and clean shutdown, plus a real `TabInterstitial` port matching pure-host output. No app target links it; adoption waits for a component with signals/store state. |
| Browser replacement  | **Keep NSH/Electron until gates close**             | FishKit is a feasibility foundation, not yet a full Surffish replacement.                                                                                                                                                       |

## Swift budget

`bash lab.sh budget` enforces the replacement verdict headlessly.
`lab/Model.swift`, `lab/Downloads.swift`, `lab/History.swift`,
`lab/Session.swift`, `lab/Settings.swift`, `lab/Policy.swift` and
`lab/Perf.swift` are the blood-backed files: they wrap the fishcore C ABI
the Blood UI shares — the tab reducer, F13's ledger
(`fish_download_step`, which owns the record count and the eight state
codes while Swift keeps the filenames and the summary wording), F10's
omnibox history (`fish_history_step`, which owns the record ordering,
dedupe and prefix-suggestion rules over newline-joined URL blobs), F10's
session record (`fish_session_encode`/`fish_session_decode`, which own the
wire format and the corrupt-record fallback), F17's settings coercion
(`fish_settings_*`, which own the legacy-shape decision table and the
rail-width window), F10's navigation policy and frame layout
(`fish_navigation_candidate`/`fish_navigation_permits` and
`fish_frame_metrics`, which own the text rules, the scheme/host policy
and the rail/page geometry) and F6's perf line (`fish_perf_line`, which
owns the "FISHKIT_PERF name=elapsed" contract while the host keeps the
env gate, the clock and the one-shot latch). Swift keeps the UserDefaults
storage, the profile keys, the Foundation URL parsing and the CGRect
assembly and, in every case, the facade's public API; in each file the
BLOOD path delegates to the exports while the bridge-less build keeps its
Swift mirror. `examples/status/main.swift`, `lab/Chrome.swift`,
`lab/ExtensionHost.swift`, `lab/SiteIcon.swift` and `lab/main.swift` are
native-glue because they import AppKit/WebKit controls Blood does not own
(menubars, text fields, popovers, `WKWebView`, extension controllers).
The pure-logic backlog is empty: every Foundation-only lab
file has been absorbed, and a new pure-logic file still fails the check
until it is added to the backlog, so growth is a decision rather than
drift. The same check rejects imports outside AppKit, WebKit, QuartzCore,
CoreGraphics, Foundation, LocalAuthentication and Security.

## NSH checklist mapping

| NSH area                                | FishKit evidence                                                                                                                                                                                                                                                                                                                                        | Remaining work                                                                                                                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §1 window, frame & chrome               | R01–R05; FishWindow Metal toolbar/rail/shelf; materials; DragBand                                                                                                                                                                                                                                                                                       | Toolbar customization, shelf contents, rail footer, FLIP/backdrop morph, VoiceOver and live resize evidence.                                                                                                                                                                                 |
| §2 dragging                             | R05/W02; native drag band and field presses                                                                                                                                                                                                                                                                                                             | Manual drag checks across hosts.                                                                                                                                                                                                                                                             |
| §3 tabs                                 | F0.5 reducer; W01–W05; dynamic FishWindow tabs; Swift hover/pin/reorder controls; F13 find-in-page and zoom                                                                                                                                                                                                                                             | Ordered tab collection, duplicate/reopen, overview, audio, archive, sleep, wake snapshots and private tabs.                                                                                                                                                                                  |
| §4 omnibox & search                     | W02/W03 address policy and navigation                                                                                                                                                                                                                                                                                                                   | Suggestions, search keywords, clean links, HTTPS-only, preconnect, prerender and external-protocol routing.                                                                                                                                                                                  |
| §5 New Tab                              | None yet                                                                                                                                                                                                                                                                                                                                                | Photos, clock, quick links, weather and treatments are future product work.                                                                                                                                                                                                                  |
| §6 settings                             | FishStatus S01 reads shared settings; profile/shelf controls; F17 versioned settings store + one-time NSH import (layout and shield keys)                                                                                                                                                                                                               | Full settings UI, the remaining NSH key inventory (zoom, toolbar, quick-unlock, subscriptions, spaces) and the FishWindow import.                                                                                                                                                            |
| §7 storage, session & trust             | W05 isolated profiles; persistent test stores; F10 session restore and omnibox history                                                                                                                                                                                                                                                                  | History and bookmark UI, imports/exports and site-data management.                                                                                                                                                                                                                           |
| §8 network & proxy                      | None yet                                                                                                                                                                                                                                                                                                                                                | SSH/SOCKS, kill switch, site routes, network log and Chromium DNR/webRequest parity.                                                                                                                                                                                                         |
| §9 ad blocking & content rules          | A01–A03; native `WKContentRuleList`, shield, exceptions; F16 curated 21-rule `adblock-v1` list compiled with the fixture rules; F21 bounded `##+js` scriptlets, `$removeparam` nav cleanup, `#$#` style injection, YouTube SABR no-ad scriptlet, variable-length exceptions with a site list, 8-hour auto-refresh, userscripts, per-layer compile stats | Larger filter subset (regex filters, `#?#`, procedural cosmetics, snippets), `redirect`/`csp`/`method` options (DNR-only), element picker/zapper, system-wide NEURLFilter blocking, and YouTube in-player ad blocking (parked with the A04 watch-page probe — see RESULTS "Adblock pass 2"). |
| §10 extensions & Bramble                | X01–X09 headless probes and pinned classification; F12 extension action UI in both host families (X10); F16 Bramble keys, touchid channel, unlock body and session ceremony (X07), pinned store IDs; F19 the ceremony in ObjC so FishWindow closes the deferral                                                                                         | Website passkey vs extension PRF, store install/update.                                                                                                                                                                                                                                      |
| §11 libraries                           | W02 history-backed suggestions; F13 download ledger (W07)                                                                                                                                                                                                                                                                                               | Bookmarks, reading list, a downloads library UI, feeds and page watchers.                                                                                                                                                                                                                    |
| §12 page tools                          | F13 find-in-page and page zoom (W06)                                                                                                                                                                                                                                                                                                                    | Reader, Read Aloud, translate, PDF, screenshots, cast, Glance, certificates, permissions and screen share.                                                                                                                                                                                   |
| §13 spaces, groups, split, mini         | None yet                                                                                                                                                                                                                                                                                                                                                | Spaces, named groups, split view and mini windows.                                                                                                                                                                                                                                           |
| §14 platform, diagnostics & performance | B01–B03; P01/P03 harnesses; S01; F14 cost harness (P02 process side)                                                                                                                                                                                                                                                                                    | P02 human review, P04 frame-time workloads, NSH comparison, command palette, auto-update and idle-CPU policy.                                                                                                                                                                                |
| §15 explicitly not ported               | Recorded in NSH                                                                                                                                                                                                                                                                                                                                         | Re-evaluate only after the browser gates close.                                                                                                                                                                                                                                              |

## Missing adapters, estimated from measured changes

1. **Ordered tab/session model** — done at the model level in `72ebd4e`:
   bounded 8-tab ordered collection, `Move` by destination index, capacity
   gate and selection promotion, proven on both ABIs and by the workspace
   model-checking harness. Host UI, session restore and omnibox history
   landed in the F10 pass.
2. **WebKit delegate surface** — find-in-page, zoom and downloads are done
   in the F13 batch (`a350d05`, downloads follow): `findString` with a
   per-page query that re-runs on tab switch, `pageZoom` with a persisted
   per-profile factor, and `WKDownload` records mirrored into the
   diagnostics shelf in both host families. Certificate challenges and the
   media-capture permission prompt are wired in F15 (Basic credential
   answer, grant decision, counted mirrors; the prompt parks headlessly on
   the TCC context). Playback-state polling and fullscreen observation
   landed in F18 (NSH's poll policy, the `fullscreenState` KVO point,
   `fish_audio_count`/`fish_fullscreen_count` mirrors; the fullscreen flip
   parks headlessly on hidden visibility and stays W08 evidence).
   Geolocation (the macOS 27 delegate, grant and counted mirrors) landed
   in F20; its query parks headlessly without a real window's location
   context, so the grant stays W09 evidence. That closes item 2's delegate
   surface — the rest is product work, not delegates.
3. **Content-rule subscriptions** — the compiled list and ledger exist and
   F16 added a versioned curated source (`adblock-v1.json`, NSH's 21 rules,
   compiled with the fixture rules and reported by count and version);
   subscriptions, filter parsing and a richer per-host ledger still need
   work.
4. **Extension registry and action UI** — done in the F12 pass: registry,
   app-granted match patterns and permissions, action button, popup
   presentation, options tab and unload in both host families
   (`a5099db`, `800e89c`). F16 ports the Bramble native stack on top: key
   store, touchid channel, unlock body and the session ceremony in the Swift
   hosts (X07), the curated adblock list and the pinned `amo:{guid}` store
   IDs. The anchored popover and options-tab sanity in a real window stay
   manual (X03/X10). F19 moved the key contract to `window/BrambleKeys.m`
   so the FishWindow binary links the same implementation: its delegate
   answers the touchid channel and runs the unlock ceremony over the real
   Bramble popup, closing the F16 deferral.
5. **Settings/schema migration** — the F17 store owns the shared defaults
   domain, the schema gate and the NSH import for the keys FishKit has
   consumers for; the remaining NSH inventory (per-origin zoom, toolbar
   layout, quick-unlock flags, ad subscriptions, spaces/groups) and a full
   settings UI wait for their product slices.
6. **Performance/process evidence** — launch marks and the lifecycle
   harness exist; the F13 cost harness (`bash lab.sh cost`) collects the
   process-side half of P02 headlessly (tab counts × process-tree
   sampling). Frame-time collection (P04) and the human idle review remain.

## Proposed next bounded port

**Extension remainder.** F16–F19 closed the Bramble stack in both host
families, the playback/fullscreen delegate tail and the settings
migration, so the probe-first slices that remain are the store feed
(install/update on the pinned `amo:` IDs) and the FishWindow settings
import (an ObjC mirror of the store or a bridge decision — that binary
carries no Swift). The settings UI and the remaining NSH key inventory
stay product work until a component needs them.
