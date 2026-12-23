# FishKit migration inventory

Maps the [NSH checklist](../nsh/CHECKLIST.md) to FishKit evidence and future
work at `74e6d39`. Automated evidence lives in [RESULTS.md](RESULTS.md);
manual checks live in [the tracked checklist](../../docs/fishkit-manual-checklist.md).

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
`lab/Model.swift` is the single blood-backed file: it wraps the fishcore C
ABI the Blood UI shares. `examples/status/main.swift`, `lab/Chrome.swift`,
`lab/SiteIcon.swift` and `lab/main.swift` are native-glue because they
import AppKit/WebKit controls Blood does not own (menubars, text fields,
popovers, `WKWebView`). `lab/History.swift`, `lab/Perf.swift`,
`lab/Policy.swift` and `lab/Session.swift` are the pure-logic backlog:
Foundation/CoreGraphics only, replaceable by Blood once a store or clock
service lands. A new pure-logic file fails the check until it is added to
the backlog, so growth is a decision rather than drift, and the same check
rejects imports outside AppKit, WebKit, QuartzCore, CoreGraphics and
Foundation.

## NSH checklist mapping

| NSH area                                | FishKit evidence                                                                 | Remaining work                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| §1 window, frame & chrome               | R01–R05; FishWindow Metal toolbar/rail/shelf; materials; DragBand                | Toolbar customization, shelf contents, rail footer, FLIP/backdrop morph, VoiceOver and live resize evidence.                             |
| §2 dragging                             | R05/W02; native drag band and field presses                                      | Manual drag checks across hosts.                                                                                                         |
| §3 tabs                                 | F0.5 reducer; W01–W05; dynamic FishWindow tabs; Swift hover/pin/reorder controls | Ordered tab collection, duplicate/reopen, overview, find, zoom, audio, archive, sleep, wake snapshots, session restore and private tabs. |
| §4 omnibox & search                     | W02/W03 address policy and navigation                                            | Suggestions, search keywords, clean links, HTTPS-only, preconnect, prerender and external-protocol routing.                              |
| §5 New Tab                              | None yet                                                                         | Photos, clock, quick links, weather and treatments are future product work.                                                              |
| §6 settings                             | FishStatus S01 reads shared settings; profile/shelf controls                     | Full settings UI, schema, defaults and migration from NSH data.                                                                          |
| §7 storage, session & trust             | W05 isolated profiles; persistent test stores                                    | History/bookmarks/reading list, imports/exports, site-data management and session restore.                                               |
| §8 network & proxy                      | None yet                                                                         | SSH/SOCKS, kill switch, site routes, network log and Chromium DNR/webRequest parity.                                                     |
| §9 ad blocking & content rules          | A01–A03; native `WKContentRuleList`, shield, exceptions                          | Rule subscriptions, larger filter subset, per-host ledger UI and manual app-level A checks.                                              |
| §10 extensions & Bramble                | X01–X09 headless probes and pinned classification                                | Extension UI in the apps, quick unlock, Touch ID/native messaging, website passkey vs extension PRF, store install/update.               |
| §11 libraries                           | None yet                                                                         | Bookmarks, history, reading list, downloads, feeds and page watchers.                                                                    |
| §12 page tools                          | None yet                                                                         | Reader, Read Aloud, translate, PDF, screenshots, cast, Glance, certificates, permissions and screen share.                               |
| §13 spaces, groups, split, mini         | None yet                                                                         | Spaces, named groups, split view and mini windows.                                                                                       |
| §14 platform, diagnostics & performance | B01–B03; P01/P03 harnesses; S01                                                  | P02/P04 manual workloads, NSH comparison, command palette, auto-update and idle-CPU policy.                                              |
| §15 explicitly not ported               | Recorded in NSH                                                                  | Re-evaluate only after the browser gates close.                                                                                          |

## Missing adapters, estimated from measured changes

1. **Ordered tab/session model** — done at the model level in `72ebd4e`:
   bounded 8-tab ordered collection, `Move` by destination index, capacity
   gate and selection promotion, proven on both ABIs and by the workspace
   model-checking harness. Host UI, session restore and omnibox history are
   the in-flight F10 pass.
2. **WebKit delegate surface** — find-in-page, zoom, playback state,
   downloads, permissions, fullscreen and certificate inspection are separate
   delegates/observations, not reducer changes.
3. **Content-rule subscriptions** — the compiled list and ledger exist;
   subscriptions, filter parsing and diagnostics need a versioned rule source.
4. **Extension registry and action UI** — the controller/delegate probe exists;
   apps need registry, grants, action button, popup presentation and unload.
5. **Settings/schema migration** — FishStatus proves shared reads; a versioned
   store and NSH import are still needed.
6. **Performance/process evidence** — launch marks and lifecycle harness exist;
   idle footprint, process attribution and frame-time collection remain.

## Proposed next bounded port

**Ordered tabs + session restore + omnibox history — in flight (F10).** It
extends the already tested reducer/ABI (`72ebd4e` landed the ordered
collection), closes W01–W05 at the app level and produces the first
NSH-parity slice without taking on New Tab, libraries or proxy work. Pair it
with the manual R/W/A checklist so the F2 route decision gains real-window
evidence before extension UI expands.
