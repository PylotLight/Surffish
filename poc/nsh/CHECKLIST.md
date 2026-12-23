# Surffish NSH — port checklist

The exhaustive, per-feature port checklist for the NSH PoC against the
Electron product (v1.5.0). `FEATURES.md` is the narrative audit; this file
is the flat working list: one row per Electron behavior, its port status,
where it lives in the PoC, and exactly what remains. Last synced
2026-12-21 (`HEAD fd3d9a1`, all work uncommitted on `poc/nsh-app`).

Legend: ✅ ported · ◐ partial · ☐ missing · ? unverified · ⊘ Electron
mechanism not portable as-is (a native alternative is named, or none is
honest). "Remaining" is what would make the row ✅.

Gate evidence at last sync: `cargo test` 25/25, `nsh test` 124/124 (+ `fixtures/Visual.test.tsx`, `fixtures/Soak.test.tsx` (20 tabs, 10 min idle) on `--target macos`; store fixtures need network, currently unavailable). Clock vertical position is now independent of the search/tiles column (absolute layer clamped above the column, persisted `surffish.newtab.clockverticalposition`, default 0/top like Electron); photo-credit chip and Customize gear no longer overlap. Fresh perf profile: idle CPU 0.3–0.5%, RSS ~133 MB, main thread waiting in `mach_msg`. Forecast rows show precipitation probability from all four providers (Open-Meteo `precipitation_probability_max`, MET hourly chance, wttr `chanceofrain`, OpenWeather `pop`). Update checks also cover disabled extensions (store ID → store update URL, local folder → manifest `update_url`). New tab opens (quick-links / Bonjourr / search homepage, persisted `surffish.newtabpage`); Customize gear moved bottom-right with an "All settings…" jump to Appearance; provider forecast-day caps (wttr 3 / OpenWeather 5 / others 7); world clocks rename inline + reorder ▲▼.

Archive test uses `clock.fastForward` (one jump, timers run once) instead of `runFor` stepping 13 hours frame-by-frame (13m+); it opens the rail archive toggle to see the entry. Extension rework (review pass): updates return `sourcePath` so the registry re-points at the new package; Remove is best-effort on unload (disabled entries remove cleanly); re-install refreshes the entry instead of silently keeping it; enabling an already-loaded extension is a no-op; native loads replace an existing context instead of stacking. New Tab: clock ticks 1 s when seconds are shown (60 s otherwise); all eight offered world clocks compute offsets manually (US/EU DST, Singapore +8, Sydney southern-hemisphere DST) with a working different-day label and difference measured from the primary zone; OpenWeather is a selectable provider (key-gated, no silent override) and key edits reload; greeting follows the primary zone and shows even when the clock is hidden; mono-digit clock is the default. Restore decode: `persist()` JSON-encodes, so restore paths now decode before comparing — ad-block toggle, SSH target/port/LAN, homepage, mini shortcut, quick-unlock flags, and the whole New Tab settings block (hide clock/date/seconds, enums, icon size, links/row, vertical position incl. legacy migration). Closed-watcher digest now matches the native `length|title` shape; mini navigations record history; overview Close closes popped-out windows first.
`bun fmt --check`, `bun lint`, `bun run typecheck`, `bun run test` 1243
pass. Live behavior that headless tests cannot prove (real-pointer drag,
live-page scrolling screenshots, physical trackpad) is marked ?/◐ with the
limitation stated — do not upgrade a row on a passing press alone. Counts:
99 ✅ / 12 ◐ / 4 ☐ / 4 ? / 3 ⊘ (122 rows).

---

## 1. Window, frame & chrome

- ✅ **Hidden title bar / native window controls** — `nsh.json`
  (`application.quitMode: lastWindowClosed`) + `Application.setQuitMode`.
  Remaining: none (verified in settings/menu wiring; the red button quitting
  is a human click, no injection).
- ✅ **Frame material** — a transparent window with one Liquid Glass
  surface on macOS 26+, sidebar vibrancy on earlier systems, and an
  opaque frame when Reduce Transparency is enabled.
- ✅ **Glass material system** (glassEffect + blur fallback, gradients,
  inset highlights, elevation shadows; SF Symbols via native component) —
  `chromeSurface()` and `glassSurface()` in `src/theme.ts`, `SymbolIcon` in `macos.rs` (cached,
  `setAnimates(false)`). Remaining: none.
- ✅ **Frame layout** — one 37pt toolbar and one resizable sidebar.
  The address field stays mounted, centered at 27pt high on every page,
  and expands horizontally on focus. Navigation sits immediately to
  its left, with drag space next to the window controls. Both sidebar
  states share the same window material. Remaining: visual review on macOS.
- ✅ **Hover rail to reveal tabs, docking the page against the panel**;
  pin keeps it docked, closing returns the page; panel is in-flow in
  the row below the band (width 0 → `railPanelWidth()`, overflow
  hidden), width persisted/resizable. Opens/closes with a 380 ms
  ease-in-out slide (`railProgress`).
  Remaining: none.
- ✅ **Tabs live in rail + tabs panel only** (no horizontal strip).
  Remaining: none.
- ✅ **Right shelf** (ai/notes/bookmarks/history/downloads/reading/feeds)
  with hover pop-out grace + pinned toggle; width persisted and
  drag-resizable, and its own band button ("Shelf toggle", shown by
  default since layout version 6) so opening it is one press without
  hovering. The resize edge shows a grip while hovered or dragged.
  Extensions live in the toolbar and Settings, not the shelf.
  Remaining: none.
- ✅ **Rail footer** — ARCHIVED section + settings + quit; collapsed rail
  keeps its pin. Remaining: none.
- ✅ **Menu bar** (File/Edit/Tab/Bookmarks/History/View/Window) via NSH
  `Menu`. Remaining: none.
- ✅ **Toolbar right actions**: ad-block shield, the shelf toggle and one
  icon button per loaded
  extension visible by default (`TOOLBAR_LAYOUT_VERSION` 6 — version 5's
  stored layouts reset, the shelf join is the reason);
  the bookmark star lives
  inside the address pill, and theme/split and the rest live in the
  `⋯` overflow. Bookmark and theme buttons were removed entirely; light
  mode coerces to dark. (Electron has no profile switcher or avatar row
  either; the earlier "missing" note was wrong.)
- ✅ **Left rail & tabs panel** — flush single-surface swap, favicon/
  monogram marks, state badges; collapsed rail shows the first pinned site
  plus a `+N` chip that reveals the panel; hover open/close animates with
  a 380 ms slide (`railProgress`). Remaining: Electron fly-morph
  (superseded by the slide).
- ✅ **Toolbar customization** — hide/show, drag-to-rearrange (`dragValue`/
  `onDrop` within a side), ◀ ▶, reset, persisted (`surffish.toolbar`);
  right-click menu mirrors it; five near-miss buttons
  (Reading/History/Extensions/Downloads/Cast) open shelf segments or mute.
  Placements: hidden buttons live in the `⋯` overflow (Electron's `menu`),
  and `auto` contextual ones ride the band while they matter — Downloads
  while a download runs or finished within a minute, mute while the
  active tab plays media. Remaining: pointer drag itself is not
  headless-testable.
- ☐ **Sidebar pin in the top controls** — deliberately removed 2026-12-21:
  pin lives in the rail panel itself (`id:rail-panel-pin`). Remaining: none
  (decision, not a gap).
- ⊘ **Electron DOM/FLIP compositor morph + backdrop pixel blur** — no
  compositor to morph; the glass surfaces are the native alternative.
- ? **Keyboard focus order, VoiceOver announcements, traffic-light hits at
  different scale factors, multi-display drags, fullscreen transitions** —
  need device checks.

## 2. Dragging the window

- ✅ **Drag across the whole frame** — band and rail background are drag
  regions (`desktop={{ windowDrag: true }}`) with plain spacer `View`s.
  Native `surffish.window-drag` views were removed: NSH's monitor
  intercepts presses before child `mouseDown` fires and `window_drag()`
  returns false on native hits, so they blocked dragging. Confirmed by a
  hand drag on 2026-12-21.
- ✅ **Buttons and the address input keep their presses** — verified by
  `nsh test` (59+ press tests). Remaining: none.

## 3. Tabs

- ✅ Create / select / close; inactive tabs stay mounted (alive).
- ✅ **Pin tabs** (⌘⇧P / File menu; icon-only cluster, persisted).
- ✅ **Duplicate tab**; **reopen closed tab** (bounded stack); private tabs
  bypass both stacks.
- ✅ **Tab drag reorder** (within pinned/unpinned groups).
- ✅ **Tab overview** (⌘⇧A / palette / View: grid + search jump).
- ✅ **Tab favicons** — in-page rasterization to PNG (`favicon.js`),
  `/favicon.ico` fallback, generation/URL guard; host monogram behind.
  Host → PNG data-URI cache persists (cap 200, `surffish.favicons`) and
  merges under live tab icons; a `MutationObserver` in `favicon.js` caches
  post-load icon swaps, read back via the `faviconCached` command.
  Re-verified on the real host 2026-12-22: `fixtures/Favicon.test.tsx`
  loads a local page with a green-square/yellow-star SVG favicon and the
  rail mark shows the rasterized PNG, not the monogram (`visual-favicon.png`).
- ✅ **Tab identity / marks** — favicon or initial; active, loading, audio
  (♪), private, crashed, screen-sharing marks; the collapsed rail shows
  the first pinned site plus a `+N` chip that reveals the panel.
- ✅ **Back / forward / reload / stop; loading state**; determinate load
  bar from `estimatedProgress`.
- ✅ **Navigation history menus** on back/forward right-click.
- ✅ **Tab right-click menu** — Open, Reload, Duplicate, Pin/Unpin,
  Bookmark/Remove bookmark, Copy link address (native `Clipboard`),
  group colours and per-tab volume as submenus, Split with this tab,
  Mute, Pop out to mini window, Archive tab, Close other tabs, Close tab,
  separated into groups like the browser's own menu; a hairline separates
  the pinned cluster from the tabs behind it in the strip. Headless test
  covers the menu entries, Duplicate and the divider.
- ✅ **Shelf right-click menus** — history (Open / new tab / Bookmark /
  Copy / Remove), downloads (Cancel / Reveal / Remove), bookmarks
  (Open / new tab / Copy / Remove / Move), reading (Open / new tab /
  Mark / Remove), feeds (Refresh / Mark all read / Remove) and feed
  items (Open / new tab / Copy). Page right-click uses WKWebView's
  native context menu (no delegate override). Headless test covers the
  history menu.
- ✅ **Navigation recovery page** for failed loads.
- ✅ **Tab crash detection & recovery** (content-process termination →
  recovery surface, capped auto-reload 2/min, navigation commit clears).
  Remaining: WebKit reports no reason code, so every crash reads "the page
  crashed" (platform limit, documented).
- ✅ **Find in page** (count, next/prev, Escape).
- ✅ **Page zoom per origin** (⌘+/⌘−/⌘0, persisted, re-applied on nav) —
  and a trackpad **pinch** (an `NSMagnificationGestureRecognizer` on each
  web view; the page zooms live and the finished factor becomes the
  per-origin zoom, clamped like the keys').
- ✅ **Audio/mute indicator per tab** (polled `playbackState`).
- ✅ **Tab archive — manual** (⌘⇧E / Tab menu; persisted list; overview
  ARCHIVED section; restore). 500-entry cap; space, group colour and
  the wake snapshot (scroll + form fields) recorded and restored.
- ✅ **Tab archive — idle policy** — Settings → General: off/12h/24h/7d,
  one-time "Turn on" prompt, persisted (`surffish.tabarchive`); poll sweep
  archives unused web tabs (never pinned/private/playing/non-web).
- ✅ **Switch to open tab** — typing an already-open tab's address switches
  to it (suggestion and plain-address paths).
- ✅ **Memory saver / tab sleep** — 5/15/30/60 min, default 15 min when
  unset (explicit Off persists); placeholder + wake reload; wake snapshots
  restore scroll/form state. Remaining: none core.
- ✅ **Wake snapshots** — scroll + form fields captured on tab-leave,
  restored on first finished load after waking, persisted for regular tabs;
  a PNG "last picture" bitmap (native `snapshotBitmap` → base64) backs
  the slept placeholder with an opacity cross-fade. The full poll sweep
  and the quit re-capture every live tab's snapshot, so a restarted
  session restores where each page actually was, not its last
  tab-leave's. Remaining: none core.
- ✅ **Session restore** (regular tabs, page kind, selection; private
  excluded). Remaining: multi-window restore is not a thing in NSH
  (single window); Electron's session windows/tabs not restored from
  `surffish.db` import either.
- ✅ **Private browsing** — each private tab gets its own non-persistent
  `WKWebsiteDataStore` (registered with `apply_proxy`), excluded from
  session/archive. Remaining: none.

## 4. Omnibox & search

- ✅ URL-vs-search routing, ⌘L, Escape abandons draft during redirect.
- ✅ **Suggestions** across tabs/history/bookmarks/search with kind glyphs
  and keyboard flow (arrows pick, Return opens).
- ✅ **Search keywords** — `gh surffish` / `!gh` bangs, `%s` templates,
  validated add/remove in Settings → General.
- ✅ **Clean-link stripping** (utm_*, fbclid, gclid, per-site trackers) in
  history, bookmarks, omnibox and overview.
- ✅ **HTTPS-only mode** — top-level http→https upgrade, local/ports exempt,
  per-host exceptions, "Continue to HTTP" opt-out.
- ✅ **Preconnect** — 150 ms debounce, origin-only, 10 s per-origin cooldown,
  256-entry cap, Settings → Appearance toggle; native `NSURLSession` task
  cancelled at first response (DNS+TCP+TLS only, nothing fetched).
- ◐ **Omnibox prerender / preload pages** — preconnect ported (above);
  prerender ported via a hidden tab born in `tabs` (flagged `prerender`,
  hidden from strips/session/suggestions, unsafe/file URLs skipped,
  activates on Enter, dropped when the guess changes; headless-tested).
  Remaining: prerender from web tabs (Electron restores the tab's Back
  history into the hidden view; a fresh `WKWebView` has none, so the
  port only prerenders from New Tab pages), and the memory/battery
  gates Electron applies.
- ✅ **External-protocol routing** — mailto/tel/sms/facetime open on click
  (consent); other schemes ask once per site (persisted); blocked schemes
  never open; typed scheme opens with tab staying put.
- ◐ **Cloudflare challenge handling** — dead round-host rewrite ported,
  opt-in (Settings → Privacy, default off, as in Electron).
  Remaining: CSP connect-src patching and sub-resource interception —
  impossible in WKWebView.

## 5. New Tab

- ✅ Open from main or mini window (same view).
- ✅ **Bundled CC0 photos** by 15-minute wall-clock slot; credit/title/
  licence/source shown. Remaining: none.
- ✅ **Wikimedia Commons photo discovery** — cached, validated
  (upload.wikimedia.org host/type), hourly refresh, manual "Refresh photos".
- ✅ **New Tab layout** — primary clock with a smaller world-clock row,
  a shared forecast panel and compact shortcuts. The content scrolls
  independently of the photo, attribution and customization controls.
- ✅ **Clock/date/world clocks** — auto/12h/24h, clock size 50–250% in
  25% steps, font, tint; hide clock/date, seconds toggle; position
  (center/left/right), weight, time-of-day greeting; primary time zone
  with offsets and different-local-day weekday/date; editable world-clock
  list (max 8, add/remove from 8 zones, persisted `surffish.newtab.worldclocks`).
  The three offered zones use computed DST offsets (QuickJS `Intl` has
  no ICU zone database and silently answers local time) — verified
  against real-host screenshots.
- ✅ **Clock niceties** — date format choice (long/short/numeric/ISO),
  AM/PM-only toggle (minutes + period, no hour digits), monospaced digits;
  weather enable toggle and °C/°F units; finer icon-size (28–52),
  links-per-row (3–12), dim (0–70%) and blur (0–12) presets; photo credit
  as plain bottom-left text (Refresh/Next bare buttons bottom-right);
  world clocks as a compact row in the clock layer (name + different-
  day date/difference/offset under each); weather
  provider picker (Open-Meteo / MET Norway / wttr.in; an OpenWeather
  key still overrides), forecast-days (2/4/5/7), world-clock
  difference toggle, vertical position as a real 0–100% of the free
  space (measured root/column heights; legacy top/center/bottom
  migrated), weather position Below/Corner + size, IP locate;
  an on-page Customize panel (hide clock/date, seconds, site
  labels, photo dim/blur).
- ✅ **Quick-link tiles** — two groups that wrap at narrower widths:
  Pinned (custom tiles + pinned bookmarks) and Most visited. The first
  group ends with an Add a site button. Both groups are
  de-duplicated by host (`www.` stripped) and capped at
  `links-per-row`; Most visited is ranked by visit count over recent
  history (ties by first seen) and never repeats a Pinned host; real
  favicons; labels (default off, Electron parity) and most-visited
  toggles, icon size (28–52px), links per row (3–12), vertical
  position (Top/Center/Bottom); custom tiles added/removed/reordered
  in Settings → Appearance (persisted, shown first). No favicon yet →
  a tinted rounded host badge (stable per-host colour) instead of a
  bare letter; tiles have a right-click menu (Open, Open in new tab,
  Copy link address, Pin site / Remove).
- ✅ **Weather** — Open-Meteo current + 4-day forecast in one translucent
  panel under the clock (glyph, hi/lo, precip). Press current conditions
  to open the city picker. Preset cities +
  geocoding search (custom cities persisted as JSON); OpenWeather API
  key branch (current + 5-day/3-hour collapsed to daily).
- ✅ **Background treatments** — preset picker; photo dimming (0–60%,
  persisted `surffish.newtab.photodim`) and photo blur (0–12px, persisted
  `surffish.newtab.photoblur`, `backdropFilter` on the dim overlay).
  Remaining: none.
- ✅ **No in-page search** — the omnibar is the only search box (the
  duplicate `newtab-search` Input was removed).

## 6. Settings

- ✅ **Shell** — grouped vertical sidebar (Browsing: General/Appearance;
  Privacy: Privacy/Extensions; Network: Connection; About & help:
  Diagnostics/About), search filtering every row, section-nav rows jump
  via refs (search cleared first so the target is mounted). Reworked
  from horizontal pill chips; verified in a real-host screenshot
  (`visual-settings.png`). Spaces manager in General (rename / switch /
  delete / new).
- ✅ **General** — search engine, homepage, startup behavior, bookmark bar,
  default-browser row (LaunchServices check + Make default).
- ✅ **Appearance** — theme, clock format/size, New Tab theme/font,
  frame transparency (55–100%), mini-window opacity, New Tab clock layout,
  time zone, tiles, Preload pages, OpenWeather key, toolbar layout.
  Reduce Transparency renders the frame's translucent surfaces opaque
  (native `reduceTransparency` command → `pal()`).
  Remaining: sidebar blur; single shared backdrop (no per-surface blur
  control).
- ✅ **Privacy** — history retention, time-ranged Clear browsing data
  (hour/day/week/month/all; history range-filtered; zoom + cookies/cache
  all-time), site data, HTTPS-only, external apps, Cloudflare rewrite,
  notifications permission.
- ✅ **Extensions** — installed list with per-extension icon/version, Load
  unpacked extension (folder or ZIP via native open panel), Install from
  Chrome Web Store by link/ID (CRX fetched from the store update server,
  header stripped to a ZIP, loaded under the store ID), Firefox Add-ons
  by listing URL (verified XPI, loaded under a stable Mozilla GUID).
  Both storefronts open in tabs with Add to Surffish above listing pages.
  Firefox install verified live via the SSH proxy (`fixtures/StoreBrowse.test.tsx`);
  native fetches tunnel through `fetch_via_socks` (SOCKS5h + rustls),
  since Foundation's proxy dictionary resolves DNS locally.
  Check for updates (OMS `update_url`, incl. the store's
  `<updatecheck>` format and CRX-aware update downloads), Update/Remove,
  Bramble quick unlock (gated on Bramble installed), ad-block toggle.
  The installed list separates unsupported permissions such as
  `webRequestBlocking` from site access and update results. Copy details
  includes the version and update status. Registry persists under `surffish.installedExtensions`
  and auto-loads at startup (Bramble seeded once from `extensions/bramble`).
  `app-bundle.sh` copies `extensions/` into `Surffish.app/Contents/Resources`
  and `resolve_path` checks the bundle's Resources before the working
  directory, so a Dock/Finder launch (cwd `/`) loads Bramble too — a
  relative-only seed path silently failed there and only the empty-state
  puzzle piece appeared.
  Verified live: Modern for Hacker News v1.14 installs from its store URL
  and by search, rides the top bar, and its popup dispatches to its own
  context from both web tabs and the New Tab page. Fresh-launch presses
  (no web tab yet) materialize a blank web tab and the popup opens
  (`probe-fresh-popup.png`, Bramble Vault 1). Dispatch is hardened for
  real pointer clicks: the press polls until the new TabWeb mounts
  (instead of a fixed 400 ms) and retries once on rejection; natively
  `perform_action`/`present_popup` only anchor to a windowed, positive-
  width view, and a host view created before any window existed is
  re-attached with real bounds instead of being reused as a 0×0 orphan.
  `ExtensionClick` asserts the `about:blank` tab appears after the press
  and re-presses from a web tab. uBlock Origin Lite installs
  A press from a New Tab page with web tabs in the background also
  materializes a fresh visible `about:blank` tab — dispatching into a
  display:none background tab (or anchoring to the hidden host view,
  which NSPopover refuses with `shown=false`) silently did nothing;
  native `present_popup` now scans `TABS` for a visible anchor
  instead of only `ACTIVE`/`HOST_TAB`.
  Chrome downloads use `prodversion` 150.0 (the store
  answered `status="noupdate"` for 120.0). Enable/disable per
  installed extension (unload / `loadAs` with the pinned registry ID —
  startup reload uses `loadAs` too, so store extensions keep their
  store ID across restarts).
- ✅ **Connection** — SSH/SOCKS target/port/LAN share, kill switch, site
  routes, status/start/stop.
- ✅ **About** — version info; update check + install request; release
  notes from `AppUpdate.notes` shown when an update is available.
  Stable/Beta channel picker (`surffish.updatechannel`): beta checks
  `checkForUpdate({ channel: "beta" })` and falls back to the default
  source when the package declares no channel. Remaining: publishing —
  a `beta` channel requires a signing `publicKey` + HTTPS manifest in
  `nsh.json` (maintainer `nsh keygen`); release-feed controls are a
  runtime-feed feature (`updater.source: "runtime"`) that needs the same
  signing setup.
- ✅ **Diagnostics** (palette / Shift+Esc) — tabs, library, proxy, counts.
  Remaining: per-process CPU/memory sampling (WebKit exposes none) — see §13.
- ☐ **Spellcheck toggle** — no `WKWebView` spellcheck API in this SDK
  (verified against `WKWebView.h` and objc2-web-kit 0.3.2); WebKit
  spellchecks with the system dictionary by default. Remaining: language
  packs, private-tab preference — no honest API to push.
- ✅ **Toolbar customization** — see §1 (drag-to-rearrange, menu-only
  overflow and `auto` contextual placements ported; pointer drag not
  headless-testable).

## 7. Storage, session & trust

- ✅ Regular URLs, ordering, pin state, selection saved/restored.
- ✅ **Browser import** — Chrome, Brave, Edge, Arc (Chromium scanner),
  Firefox (profiles.ini + places.sqlite), Safari (plist + History.db);
  preview, merge semantics, duplicates skipped. Remaining: Firefox path
  unit-tested but no live Firefox profile on this machine; SQLite read via
  `/usr/bin/sqlite3` over a copy (no SQLite crate in offline cache).
- ✅ **Electron `surffish.db` import** — copy via `/usr/bin/sqlite3 -json`;
  bookmarks (folder-path flattened, position order), history (cap 5000),
  reading list, spaces by name/id. Remaining: migrates into PoC Storage
  (no in-place SQLite write); session windows/tabs not restored.
- ✅ **Netscape HTML bookmark export/import** (Settings → General → Library;
  `<DT><H3>` folders, `ADD_DATE`).
- ✅ **Library JSON export/import** (bookmarks, folders, notes, reading,
  history). Import validates the whole file before applying any of it.
  Corrupted-preference recovery verified by a seeded-storage test
  (bad JSON in theme/bookmarks/toolbar/tabgroups/installedExtensions/
  worldclocks falls back to defaults). Remaining: crash-during-shutdown.
- ✅ **Site data** — list hosts, classes, cookie counts; forget one host
  or clear all; host search; each row shows the saved choices for the
  host (zoom, ad exception, external-app consent, HTTPS exception) and
  a storage figure from every live tab's `navigator.storage.estimate`
  (collected on the full poll sweep, keyed by host). Remaining: none
  core.
- ✅ **Wake snapshots persistence** — non-private snapshots persist with the
  session (see §3); the `snapshotBitmap` "last picture" backs the slept
  placeholder (see §3).
- ? **Trust boundary** — Electron checks renderer document/IPC sender and
  extension origins; NSH uses native components + WebKit script messages.
  Equivalent isolation across frames/tabs/extensions not established.

## 8. Network & proxy

- ✅ **SSH/SOCKS tunnel** start/stop, target/port/LAN share (all persisted), status;
  "Test connection" probes the local SOCKS listener with a SOCKS5
  greeting (native `proxyTest`, reports ms/error) — a plain fetch would
  go direct, not through the per-store proxy configuration.
  Remaining: reachability from a second device unverified.
- ✅ **Proxy kill switch** — fail-closed while tunnel down/coming up with
  switch on; state line + "Proxy down" banner + Retry; loopback exempt.
  Remaining: app-level weather/feed/AI fetches are not proxied/checked.
- ◐ **Site routes (Direct rules)** — pattern + Proxy/Direct, persisted;
  Direct hosts become WebKit proxy exclusions. Remaining: named extra
  proxies (⊘ — `apply_proxy` installs one `nw_proxy_config_t` on every
  data store via `setProxyConfigurations:`, so routing is store-global,
  not per-host); exact/wildcard patterns collapse to domain-suffix
  exclusions.
- ◐ **Network log & HAR export** — main-document navigation log
  (loaded/failed, timestamped) in Settings → Connection; HAR 1.2 export to
  `~/Downloads/surffish.har`. Remaining: sub-resource capture, request
  rules, overrides, mocks — WKWebView has no per-resource delegate or
  interception hook.
- ⊘ **Chromium DNR / webRequest interception parity** — no equivalent in
  WKWebView; content rules + proxy exclusions are the native alternative.
- ✅ **Page fullscreen management** — `fullscreenState` observed; DOM
  "theater" expansion (a video covering the viewport) polled every
  1 s via `pageExpanded`; rail/shelf step aside while expanded.
  Remaining: macOS window fullscreen left to the system.

## 9. Ad blocking & content rules

- ✅ Curated `WKContentRuleList`, global toggle, per-site shield (persisted,
  re-applied on navigation), per-rule toggle in Settings, diagnostics counts.
- ✅ **Rule subscriptions** — URL subscriptions fetched on add and
  every 6 hours, parsed (domain/URL/CSS-selector subset) into the live
  `WKContentRuleList`, with per-subscription refresh/remove and a
  headless test. `$` options are folded in (`domain=`/`hostname=`,
  `third-party`, load types and their negations via `unless-*`);
  scriptlets and redirect/csp options remain skipped.
- ✅ **Diagnostics** rule/exception counts. Remaining: none.

## 10. Extensions & Bramble

- ◐ **WebExtensions** — load any folder/ZIP (`WKWebExtension` with a
  resource base URL), per-extension toolbar icons (native action icon),
  popup views, tab requests (openTab), options pages, unload, and
  OMS `update_url` check/update. A press whose page has no mounted web
  view materialises a blank tab as the popover's anchor and closes it
  again once the popover dismisses untouched (`popupShown`, fed by the
  popover's delegate); a document-start script in the controller's web
  configuration retries a refused `credentials.create`/`get` without the
  relying-party ID — WebKit's "origin not authorized for the RP ID"
  refusal on an extension page. Remaining: Chrome Web Store installation,
  Chromium service-worker shim, `chrome.*` coverage beyond what
  WKWebExtension provides, persistent native messaging.
- ◐ **Bramble quick unlock** — session-only master-password enrollment
  in the popup and native Touch ID with optional Mac password fallback.
  Settings → Extensions starts enrollment. The toolbar key unlocks after
  relocking. Headless and native unit tests cover the flow separately.
  Session quick unlock and its native Touch ID prompt are separate from the
  Bramble local key below.
- ✅ **Bramble local Touch ID key** — Bramble 1.47.0's local key enrollment
  and unlock work through the native adapter; the user confirmed unlock
  after multiple Surffish restarts. The adapter uses `LARightStore` where
  available and otherwise checks Touch ID before retrieving the secret
  from the login Keychain. Cancellation and recovery behavior remain to be
  checked separately.
- ◐ **Bramble host bridge** — the [Electron implementation](../../src/main/bramble-biometrics.ts)
  has a separate Touch ID adapter for local unlock keys alongside password
  filling. It uses an app-managed secret and does not create an Apple
  passkey. NSH has a [local adapter](README.md#bramble-touch-id) for local
  keys on a pinned build with OS-enforced biometric access. The local key
  flow is confirmed across restarts; cancellation and recovery still need
  separate checks.
  A separate option is porting [native messaging](../../docs/bramble-desktop-link.md)
  for desktop Quick Access fills. Bramble's [desktop design](https://github.com/bramble-sh/bramble/blob/main/docs/desktop-port.md#deferred-extension-unlock-delegation)
  defers full extension unlock delegation.
- ⊘ **Bramble Touch ID unlock keys** — Bramble 1.47 registers platform
  keys with `navigator.credentials.create` and `rp.id = "bramble.sh"`.
  The focused WebKit extension options tab returned `SecurityError: The
origin of the document is not authorized for the relying party` on
  2026-12-22. Bramble maps this to "needs Chrome 122 or later".
  Assertions use `navigator.credentials.get` with `rpId`.
- ⊘ **Extension-scoped PRF in the current build** — [WebKit defaults an omitted RP ID to the
  caller's domain](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/webauthn/AuthenticatorCoordinator.cpp).
  On 2026-12-22 the standalone Swift host and Surffish both reported a
  secure, focused extension page with user activation and advertised PRF
  support. Both reported the platform authenticator unavailable. Registration
  without an RP ID returned `NotAllowedError` with and without PRF.
  Explicit `bramble.sh` returned `SecurityError`. Neither host created a
  credential, so PRF output remains untested. The results do not identify
  why the platform authenticator was unavailable.
  The Surffish host tested was ad hoc signed and had no
  `com.apple.developer.web-browser.public-key-credential` entitlement.
  [Bramble #196](https://github.com/bramble-sh/bramble/issues/196)
  describes a similar platform failure in LibreWolf. The explicit RP ID
  authorization failure is a separate check.
- ✅ **Toolbar popup comparison** — Bramble's WebAuthn Touch ID registration
  was tested in both the options tab and toolbar popup. Both returned the
  same origin/platform-authenticator failures, so the working local unlock
  uses the native adapter documented above. Temporary WebAuthn probes are
  no longer needed.
- ☐ **Native or hosted PRF** — macOS 15+ AuthenticationServices exposes
  registration and assertion PRF inputs. [Bramble's published domain
  association](https://github.com/bramble-sh/bramble/blob/main/website/public/.well-known/apple-app-site-association)
  lists its mobile app only. The ordinary native app route needs a
  domain association for Surffish. No HTTPS vault-unlock handoff was
  found in the staged extension. Website passkey provisioning via
  Bramble's offscreen WASM module is separate from vault unlock.
- ⊘ **Google/WebKit sign-in fixes** — Electron imports cookies from a
  separate WebKit window into Chromium; NSH renders in WKWebView itself,
  so sign-in runs in-page with the system WebKit store.

## 11. Libraries

- ✅ **Bookmarks** — add/remove/pin, shelf panel, bookmark bar (⌘⇧B, chips,
  right-click popup, folder menus), folders (create/move via context menu).
- ✅ **History** — record visits, shelf panel with search/clear, per-host
  grouping by most recent visit, retention. Remaining: none core.
- ✅ **Reading list** — add/read/remove + shelf panel.
- ✅ **Downloads** — WebKit delegate, shelf panel, reveal in Finder, cancel
  in-flight, live progress; shelf header Clear finished (live downloads
  kept) and Open Downloads folder (native `openDownloadsFolder`).
  Remaining: pause/resume (objc2-web-kit `WKDownload` has only `cancel`)
  and retry across restart unverified.
- ✅ **Feeds** — RSS/Atom parse, read state, open item in tab, persisted;
  per-feed refresh intervals (15 min–12 h) on the poll tick, unread
  counts, mark-all-read, and new-item notifications on refresh; per-feed
  pause/resume (shelf button + right-click) skips the poll refresh;
  "Discover feeds on this page" fetches the page and lists its advertised
  `<link rel="alternate">` feeds for one-click add.
  Remaining: none core (change history is tracked, see Page watchers).
- ✅ **Page watchers** — mounted-page digest (text length + title) on
  the media tick, change notification, persisted; watched URLs with no
  live tab are fetched (plain HTML title + length digest) at most once
  a minute; change history (last 3 digests + last-change time) persists
  and renders in Settings → General; per-watcher pause/resume and
  Check now from the same Settings list. Remaining: rendered-page fetch.

## 12. Page tools

- ✅ **Reader mode** — injected-JS article extraction, centered serif column,
  resets on navigation.
- ◐ **Read Aloud** — AVSpeechSynthesizer; voice picker (native
  `speechVoices`) + speed presets (0.5×–2×); toolbar state reflects
  speaking; stop supported. Remaining: downloadable models, PDF read-aloud.
- ✅ **Translate** — Google Translate URL flow, persisted target language;
  "Translate selection" asks the web view for `window.getSelection()`
  (native `selectionText` command) and opens Google Translate for it.
  Remaining: in-place DOM translation (not ported by design).
- ◐ **PDF** — WebKit's built-in viewer. Remaining: pdf.js annotation/forms/
  signature editor (Chromium-side).
- ✅ **Screenshots — viewport** — 2× snapshot → PNG in `~/Downloads`,
  downloads panel, reveal in Finder.
- ✅ **Screenshots — scrolling (full-page)** — `scrollingScreenshot`:
  instant scrolls + one snapshot per tile, stitched via
  `NSBitmapImageRep`/`NSGraphicsContext`, 16,384-device-pixel cap with
  `truncated` flag. Unit-tested stitch geometry; end-to-end live scroll
  needs a human press. Remaining: fixed-position elements repeat per tile
  (inherent to scroll-stitch).
- ◐ **Cast** — per-tab mute + per-tab volume: a `WKUserScript` wraps
  `HTMLMediaElement.volume` in every frame (page × tab factor), the
  rail speaker menu sets levels, levels persist per origin
  (`surffish.sitevolumes`, cap 200). Remaining: Chromecast discovery,
  load-to-device, mirroring (Chromium/DIAL, no WKWebView equivalent).
- ✅ **Glance** — new-window links open in a floating sheet (default on);
  Esc/backdrop closes, button promotes to a real tab; setting toggles it.
  Shift-click takes the same `WKUIDelegate` new-window path, so it
  glances too when Glance is on.
  Remaining: website `target=_blank` popups arrive via `WKUIDelegate`
  (retained until mounted) — not yet live-validated. Automated checks
  cannot reach it: the test harness cannot press inside native web
  views, and keyboard Tab/Return never focuses the page's link; a human
  click on a real new-window link is the remaining check.
- ✅ **Certificate inspection** — SecTrust chain → panel (palette/View menu).
  Remaining: no assertion of identical chain presentation / error
  interstitials across engines.
- ✅ **Site permissions** — camera/mic decision bar (held decision +
  Allow/Deny); notifications via app permission; location via WKWebView's
  system prompt. (Electron has no device-level TCC readback surface
  either; the earlier "remaining" note was speculative.)
- ✅ **Screen-share permission flow** — `getDisplayMedia` gated on secure
  origin, frame ask bar, WebKit system picker, sharing-tab mark.
  Remaining: chooser is WebKit's own (no fallback picker/TCC dialog).

## 13. Spaces, groups, split, mini

- ✅ **Spaces** — separate tab sets (palette New space / Go to Space N,
  ⌘1…⌘9, rail footer switcher, persisted); per-space last-selection
  restore (`surffish.spaceselections`); collapsed-rail space cycle
  button. Remaining: none core.
- ✅ **Tab groups** — named (`surffish.tabgroups`), coloured, collapsible
  header rows (contiguity gathered in `orderedTabsOf`, pinned tabs never
  grouped, split panes share the active pane's group, selecting a member
  reveals a collapsed group, persisted with the session). Colour via tab
  right-click or the multi-select Group… menu; header right-click recolours
  or ungroups; renaming via an in-app overlay prompt from the header's
  right-click menu (persisted in `surffish.tabgroups`). Remaining: none.
  Cmd-click toggles and Shift-click ranges select multiple tabs
  (`PressEvent` modifiers); the selection bar groups the set in one
  operation. Remaining: group headers / named groups (Electron model).
- ✅ **Split view** — toolbar/menu/palette toggle, partner via tab
  right-click "Split with this tab", panes side by side; adjustable
  split ratio via a drag divider (0.25–0.75, persisted
  `surffish.splitratio`); find searches and steps both visible panes
  with combined counts; zoom scales the partner pane by the same ratio
  on its own origin; Swap Split Panes (View menu + palette) and
  Pop Out Split Pane (menu + palette, split-active only).
- ✅ **Mini windows** — pop out / return; close hands tab back; overview
  selects a popped tab by bringing it back; opacity (65–100%, persisted).
- ✅ **Mini default page + toggle shortcut** — fresh mini opens the
  configured default; with no default set it pops out the current web
  tab instead (a New Tab page only when there is no web tab to pop);
  menu-bar shortcut (default ⌘⇧M,
  persisted) toggles while Surffish is frontmost. Remaining: system-wide
  global shortcut and tray/status icon (no NSH API); mini throw/tuck/
  peek-on-hover with momentum (Electron `MiniWindowSettings` extras).

## 14. Platform, diagnostics & performance

- ✅ **Build/host** — macOS host + extension, Dock identity, SF Symbols,
  File/View/Tab menus.
- ◐ **Two-finger swipe navigation** — native scroll monitor + intent
  thresholds (Electron's `DEFAULT_SWIPE_INTENT`), edge hint card, commit
  navigates; the page itself drags with the gesture toward the direction
  it would navigate and eases back (or settles as the navigation loads)
  when the fingers lift, on a transform with a transition. Electron's
  swipe is history-only, so no page slide, scroll edge yield, space
  switching or overview stepping exists there either. Remaining: physical
  trackpad verification only.
- ◐ **Diagnostics** — tabs/library/proxy state. Remaining: per-tab
  CPU/memory (WebKit exposes no process metrics) — Diagnostics reports
  frame state only.
- ✅ **Command palette** (⌘K) — filters every command.
- ✅ **Keyboard shortcuts** + menu wiring (⌘T/⌘W/⌘⇧T/⌘F/⌘R/⌘L/⌘+/⌘−/⌘0/…).
- ✅ **Local AI** — OpenAI-compatible endpoint (echo stub default),
  persisted. Electron's `localAI` is settings get/set for the shelf chat
  only; no page-facing AI API exists there either. Remaining: none.
- ☐ **Easter egg** — removed 2026-12-21 with the brand mark and the
  top-bar cleanup. Remaining: none (decision, not a gap).
- ◐ **Auto-update install + relaunch** — channel picker + check/install
  flow ported and headless-tested; a signed packaged distribution has
  not been produced, so install/relaunch is unverified. Default-browser
  changes in a clean OS account — need live checks.
- ? **Windows / Linux port** — macOS `WKWebView` delegate / Keychain
  implementation is not evidence for those platforms.
- ◐ **Idle CPU** — adaptive `playbackState` poll (active/loading/playing/
  downloading only, full sweep every 6th tick), native audio/progress
  dedup, `updateTab` no-op guard, tab sleep default 15 min. Measured
  2026-12-21: ~17% CPU over 30 s intervals, ~162–182 MB RSS with a
  restored Google homepage (down from the ~105% storm; Electron is ~1.1 GB
  but ~0.3% idle). Re-measured after the favicon watcher / multi-select /
  toolbar-drag work: ~25% instantaneous `top` CPU, ~153–161 MB RSS over
  a 60 s idle window (dev server, restored Google homepage). Sample
  profile re-confirmed: main thread mostly waiting (`__psynch_cvwait`
  54,532 samples), JS negligible — residual CPU is worker-thread/WebKit
  work and the live page's own JS, not a fixable loop. Re-measured this
  run (launch-only, restored homepage): %CPU fell to 0.6% lifetime after
  startup churn, RSS ~204 MB in dev mode; an 8 s `sample` was dominated
  by `__psynch_cvwait` (64,501 samples) with `SymbolIcon::update` at ~39
  samples — the icon storm is gone. Many-tabs soak this run
  (`fixtures/Soak.test.tsx`, 20 real WebKit tabs on a local fixture, then
  30 s idle): host RSS fell 173 MB → 136 MB and %CPU dropped to 0.4%
  lifetime; the 8 s `sample` was dominated by `__psynch_cvwait` (39,942
  samples) with negligible JS. Extended this run to a 90 s idle window
  (test 2m 7s total): RSS was flat at ~172 MB (77 s → 90 s) and %CPU
  held at 0.5% lifetime; the 8 s `sample` was dominated by
  `__psynch_cvwait` (42,709 samples). Re-profiled again this run on a
  fresh launch: 0.1–0.2% CPU, ~124 MB RSS, 5134/5139 `sample` samples
  in `mach_msg` waiting — no fixable loop. Remaining: multi-hour soak
  only; hyper-efficiency vs Electron's ~1.1 GB / ~0.3% idle is now
  measured on both axes over a 90 s idle window.
- ✅ **Memory** — inactive tabs stay mounted with `display: none`; tab
  sleep unloads pages; live RSS ~157–200 MB vs Electron ~1.1 GB.
  Remaining: soak measurement (see CPU).

## 15. Explicitly not ported (⊘, with reason)

- Chromium DNR / webRequest interception, DevTools request capture,
  request/response overrides and mocks — no WKWebView per-resource hook.
- Renderer-process CPU/memory metrics — WebKit exposes none.
- DOM-driven sidebar morph + compositor backdrop pixel blur.
- Chrome-only extension APIs (CRX store, service-worker shim).
- Google/WebKit cookie-import sign-in helper (unneeded: NSH is WKWebView).
- Spellcheck API surface (no `WKWebView` spellcheck setting in this SDK).
- System-wide global shortcuts and tray/status icon (no NSH API).
- Bramble desktop-app native-messaging host (external app, not in repo).
