# Surffish NSH — feature inventory & parity plan

The long list of what the Electron product (v1.5.0) has, sorted by the order
this PoC builds it: **settings/UI/frame first** (a glassy, performant
replacement browser), then the core browsing features, then the extras.
Status is against this branch (`poc/nsh-app`).

**Status: working macOS prototype.** A working screen or a passing simulated
press does not establish feature parity. The checklist below separates user
actions and subsystem boundaries; it is a source audit, not an exhaustive
runtime certification. No parity percentage is inferred from these rows.

The flat per-feature checklist with a remaining-work column for every
row lives in [`CHECKLIST.md`](CHECKLIST.md).

Sources: `src/renderer/src/views/**` + `views/settings/**`, `src/shared/types.ts`,
the parked Swift PoC's parity checklist (`poc/native-webkit-app`), and the
v1.5.0 UI reference (collapsed rail / expanded tabs panel).

Legend: ✅ implementation found · ◐ partial · ☐ missing · ? unverified ·
⊘ Electron mechanism not portable as-is (the user-facing behavior still matters).

### Behavior checklist

[Frame and navigation](#frame-and-navigation) · [New Tab and settings](#new-tab-and-settings) ·
[Storage and trust boundaries](#storage-and-trust-boundaries) · [Network and content](#network-and-content) ·
[Libraries and page tools](#libraries-and-page-tools) · [Platform and verification](#platform-and-verification).
The tiers below give additional details on individual implementations.
Electron `src/` paths are relative to the repo root; `views/` means
`src/renderer/src/views/`. PoC paths are relative to `poc/nsh`.

#### Frame and navigation

Electron: `src/renderer/src/views/browser/{Sidebar,SidebarRail}.tsx`, `views/toolbar/`,
`src/main/sidebar-{native-frame,motion,reveal-guard}.ts`, `src/shared/toolbar-layout.ts`.
NSH: `App.tsx` (`FrameButton`, `TabMark`, `toolbarGeometry`, `rail-panel`), `App.test.tsx`, `ext/surffish-nsh-native/src/macos.rs`.

- ✅ Move the window using blank chrome: the top band is static at 37pt (`TOOLBAR_HEIGHT`, the midpoint of the old slim/expanded pair; native `titleBar.height` matches, so the traffic lights center in it), in flow, with the nav cluster directly against the traffic-light inset and a flex `drag-spacer` between the nav and the centered address pill. The band is a drag region (`desktop={{ windowDrag: true }}`) with plain spacer `View`s — native `surffish.window-drag` views were removed because NSH's monitor intercepts presses before child `mouseDown` fires and `window_drag()` returns false on native hits, so they blocked dragging. Buttons and the address input keep their presses. The bar defaults to back/forward/reload + ad shield, one icon per loaded extension, and settings, with the bookmark star inside the address pill and the rest in the `⋯` overflow (bookmark and theme buttons were removed entirely; light mode is disabled and coerces to dark). Evidence: a hand drag across the band confirmed on 2026-12-21; the Quartz fixture probes four drag points (grip, centre spacer, right of band, rail) — `window_drag()` returns true and `performWindowDragWithEvent:` is invoked, but synthetic downs never begin a WindowServer drag session, so no synthetic check can move the window.
- ✅ Hover rail to reveal tabs, docking the page against the panel (380 ms ease-in-out slide via the fractional `railProgress` signal); pin keeps it docked; resize the panel and retain its width.
- ✅ Select an inactive tab, reveal its close control on hover, close it; pinned sites and pinned tabs are separate concepts.
- ✅ Tab identity: site image or host initial; active, loading, audio and private marks. The collapsed rail shows the first pinned site plus a `+N` chip that reveals the panel; only the fly-morph is missing.
- ✅ Fit navigation buttons and address at narrow widths; move excess commands into an overflow menu.
- ✅ Hide, show, reorder and reset toolbar buttons (drag-to-rearrange within a side via `dragValue`/`onDrop`, plus ◀ ▶); only Electron-style menu-only placement is missing.
- ✅ Type a search, domain or keyword; select suggestions with arrows and Return; Escape abandons the draft during a redirect.
- ✅ Reopen a recently closed regular tab; recover an archived regular tab; private tabs bypass both stacks.
- ✅ Create spaces and filter tab rows by space; per-space last-selection restore and a collapsed-rail space cycler are ported.
- ✅ Split with another tab and change partner, with a drag divider for the ratio (0.25–0.75, persisted) and zoom scaled to both panes.
- ✅ Mini: pop out and return a tab, with a separately configurable default page and menu-bar toggle shortcut (see below). Electron's header, grouping and throw/tuck/peek motion remain missing (`views/settings/MiniWindowSettings.tsx`).
  - ◐ Set mini-window opacity (Settings → Appearance, persisted). Throw with momentum, tuck to a screen edge, peek on hover and hover delay are still missing.
  - ◐ Choose the default mini page (Settings → Appearance → Mini window default page; a fresh mini window opens it, empty pops out the current tab). A configurable menu-bar shortcut (Settings → Appearance → Mini window default page, default ⌘⇧M) toggles a mini window while Surffish is frontmost; a system-wide global shortcut and a tray/status icon are still missing: NSH exposes no global-shortcut or status-item API.
- ✅ Assign a tab group color through the context menu; Cmd-click toggles and Shift-click ranges select multiple rows, and the selection bar groups the set as one operation.
- ? Keyboard focus order, VoiceOver announcements, native traffic-light hits at different scale factors, multi-display drags and full-screen transitions need device checks.

#### New Tab and settings

Electron: `src/renderer/src/views/{Browser.tsx,new-tab/,settings/}`, `src/shared/{quick-links-backgrounds,weather-forecast}.ts`,
`src/main/{new-tab-backgrounds,new-tab-weather}.ts`. NSH: `NewTabView` and Settings rows in `App.tsx`, two image imports from `assets/`.

- ✅ Open New Tab from the main or mini window; both use the same New Tab view.
- ✅ Choose one of the two bundled CC0 photos by 15-minute wall-clock slot; show creator, title, licence and source. Cached Commons collection refresh and a manual "Refresh photos" button are implemented (below).
- ✅ Discover new photos from Wikimedia Commons (generator=search), validate thumbnail host/type, persist the discovered set in Storage, refresh at most hourly, and refresh on demand from the New Tab "Refresh photos" button.
- ✅ Show pinned bookmarks and recent visits; open a tile. Pinned and Most visited are separate one-row groups (host de-duplicated, visits ranked by count, capped at links-per-row), with an "+ Add a site" button between them. Custom tiles are added, removed and reordered in Settings → Appearance (persisted, shown first).
- ✅ Display local time, date and world clocks; change 12/24-hour format, clock size, New Tab font and tint.
  - ✅ Independently hide the clock or date and toggle seconds (Settings → Appearance → New Tab clock), choose a date format (long/short/ISO) and toggle AM/PM-only.
  - ✅ Position the clock (center/left/right), change its weight (light/regular/semibold), show a time-of-day greeting, and switch to monospaced digits.
  - ✅ Choose the primary time zone, show world-clock offsets from local time (Settings → Appearance → New Tab time zone), and show the zone's weekday/date when its calendar day differs from the local day.
  - ✅ Toggle site labels and most-visited tiles, adjust icon size, links per row and vertical position (Settings → Appearance → New Tab tiles).
  - ✅ Pick a preset background treatment, dim the photo (0–60%, persisted `surffish.newtab.photodim`) and blur it (0–12px, persisted `surffish.newtab.photoblur`, applied as a `backdropFilter` on the dim overlay so foreground text stays sharp).
- ◐ Select a preset weather city, search any city via Open-Meteo geocoding (persisted, custom cities stored as JSON), and show current conditions plus a four-day forecast as translucent cards under the clock (Corner position still renders as a top-right strip).
  - ✅ Configure an OpenWeather API key (Settings → Appearance); when set, weather switches to OpenWeather current + 5-day forecast, otherwise Open-Meteo.
- ✅ Search settings rows; choose homepage, default search engine, startup behavior and bookmark bar visibility.
- ◐ Control desktop-through-frame transparency (Settings → Appearance → Frame transparency, 55–100% palette alpha scaling, persisted). The system's Reduce Transparency accessibility setting now renders the frame's translucent surfaces opaque (native `reduceTransparency` query → `pal()`); sidebar blur is unverified and the frame keeps a single shared backdrop with no per-surface blur control yet.
- ☐ Spellcheck toggle: `WKWebView` in this SDK exposes no spellcheck setting (verified against the SDK header and objc2-web-kit 0.3.2), so there is no honest way to push one; WebKit spellchecks editable fields with the system dictionary by default. Language packs and a distinct private-tab preference are also missing (`SpellcheckSettings.tsx`).
- ◐ Check for updates and request an install; release notes from `AppUpdate.notes` are shown in Settings → About when an update is available. A Stable/Beta channel picker persists the choice and checks `checkForUpdate({ channel: "beta" })` with a default-source fallback — declaring a real beta channel needs a signing `publicKey` and HTTPS manifest in `nsh.json` (maintainer step), and release-feed controls need a `runtime` source with the same signing setup.
- ✅ Manual tab archive (⌘⇧E), idle archive policy (Settings → General: off / 12h / 24h / 7d, with the one-time "Turn on" prompt, persisted under `surffish.tabarchive`; the poll sweep archives unused web tabs, never pinned, private, playing or non-web ones) and switch-to-open-tab (typing an already open tab's address switches to it, from both the suggestion and plain-address paths). Electron's 500-entry cap, page-state (`wakeState`) preservation and space/group recording on archived entries are ported.

#### Storage and trust boundaries

Electron: `src/main/store/{database,schema,legacy-json,row-mirror,shutdown}.ts`, `src/main/{renderer-security,browsing-data-clear}.ts`,
`src/shared/{browsing-data,wake-snapshot,site-permissions}.ts`, `src/preload/{index,wake-snapshot}.ts`.
NSH: `Storage` keys and session hydration in `App.tsx`; `src/{site_data,keychain,macos}.rs` under the extension.

- ✅ Save regular URLs, ordering, pin state and selection; restore a regular session or choose a fresh startup page.
- ✅ Exclude private tabs from session/archive; regular and non-persistent WebKit data stores are distinct, and each private tab gets its own non-persistent store (registered with `apply_proxy` so the tunnel still routes it), so private tabs share nothing with each other or the shared store.
- ✅ Restore scroll position and supported edited fields on a matching page, with the viewport bitmap "last picture" faded in behind the slept placeholder.
- ◐ Import Electron's SQLite profile (`surffish.db`, read via a copy through `/usr/bin/sqlite3`): bookmarks keep folder paths and position order, history and the reading list come across, spaces map by name/id. It migrates into the PoC's own Storage keys rather than writing the SQLite file in place; session windows/tabs are not restored.
- ◐ Library JSON import validates the whole file (shapes and field types) before applying any of it, so a malformed field aborts instead of leaving a half-replaced library; crash during shutdown, corrupted preference recovery and migration across released versions are still not established.
- ✅ List persistent site data, inspect classes and cookie counts, forget one host or clear all. Private store is excluded.
  - ✅ Every live tab reports `navigator.storage.estimate` on the poll sweep, keyed by host, so listed sites show their own figure.
  - ✅ Search the site-data list by host (Settings → Privacy → Cookies and site data) and clear per site; each row also shows the host's saved choices (zoom, ad exception, external-app consent, HTTPS exception).
- ◐ Select a time range and independently clear history (range-filtered), zoom levels and cookies/cache (both all-time: no per-entry timestamps) in one operation (Settings → Privacy → Clear browsing data). Download records carry no timestamp and permission choices are prompt-only, so neither is offered.
- ◐ Camera/mic permission decision bar; notifications use app permission; system location and screen pickers differ. Device-level allow, deny and revocation are independent checks.
- ◐ Use native macOS authentication for the current Bramble session. Persistent unlock across restarts and the native messaging host remain open.
- ? Trust boundary: Electron checks the renderer document/IPC sender and extension origins; NSH uses native components and WebKit script messages. Equivalent isolation across frames, tabs and extensions has not been established by this audit.

#### Network and content

Electron: `src/main/{request-gate,proxy-kill-switch,network-inspector,network-tools,adblock-engine,extension-dnr,omnibox-prerender}.ts`,
`src/preload/{network-tools,preconnect}.ts`, `src/renderer/src/views/settings/{NetworkRulesSettings,PreloadPagesSettings}.tsx`.
NSH: `src/{ssh_proxy,macos}.rs`, `adblock.json` under the extension and Connection rows in `App.tsx`.

- ✅ Start and stop the SSH tunnel; show state, set target/port and LAN sharing. ? Reachability from a second device.
- ◐ Fail closed for routed WebKit page traffic; allow loopback and direct exceptions. This does not establish coverage of app-level weather/feed/AI fetches.
- ◐ Add and remove site routes. Named proxy definitions with independent hosts/ports and per-rule target selection are a separate Electron surface.
- ✅ Upgrade eligible top-level HTTP navigation, exempt local addresses, offer HTTP on failure, retain host exceptions.
- ✅ Enable curated content rules; toggle a rule or exempt an origin. Rule subscriptions download on add and every 6 hours and parse domain/URL/CSS/`@@` allow rules; `$` options are folded in (`domain=`/`hostname=`, `third-party`, load types and their negations); scriptlets and `redirect=`/`csp` options remain skipped.
- ◐ Capture an ordered main-document navigation log (loaded/failed, timestamped) in Settings → Connection and export it as HAR 1.2. Sub-resource capture, mocks and request/response overrides remain ☐: WKWebView exposes no per-resource delegate or interception hook.
- ◐ Preconnect a suggested origin or prerender an omnibox result with the user's preloading preference. Preconnect is implemented: after 150 ms of typing quiet, the likely origin's DNS/TCP/TLS connection is warmed by a native `NSURLSession` task cancelled at the first response (nothing fetched), once per origin per 10 s, gated by Settings → Appearance → Preload pages. Prerender is implemented via a hidden tab born in `tabs` (flagged `prerender`, hidden from strips, session and suggestions; unsafe/file URLs skipped; activates on Enter and drops when the guess changes). It only prerenders from New Tab pages, because a fresh `WKWebView` has no Back history to restore the way Electron's hidden view does.
- ◐ Handle external schemes by policy; open consented OS links. Actual installed handlers and prompt persistence need live verification.
- ◐ Inspect certificate trust and subjects. No assertion of identical chain presentation or error interstitials across engines.
- ◐ Open Firefox Add-ons and the Chrome Web Store in regular tabs. **Add to Surffish** installs from a listing. Settings accepts store links, Chrome IDs and local folders/ZIPs. Firefox uses the Mozilla GUID for updates and checks the XPI against Mozilla's SHA-256. Chrome uses the store ID and CRX update server. Live Firefox store install verified (`fixtures/StoreBrowse.test.tsx`, Multi-Account Containers). Native fetches (store metadata, XPI/CRX downloads) go through the SSH tunnel via a manual SOCKS5h + TLS path (`fetch_via_socks`) because Foundation's `connectionProxyDictionary` resolves DNS locally. Chromium service-worker support, `chrome.*` coverage and persistent native messaging remain partial.

#### Libraries and page tools

Electron: `src/main/{bookmark-import,downloads,page-watchers,feeds,reader-mode,read-aloud,cast,screenshot-scrolling,pdf-editor}.ts`,
`src/renderer/src/views/{bookmarks,reading-list,cast,settings}/`, `src/preload/{reader.cjs,screenshot.cjs,tab-volume-frame.cjs}`.
NSH: `App.tsx`, extension `src/{browser_import,macos}.rs`.

- ✅ File a bookmark in a folder, pin it, display the bookmarks bar and reopen a folder item.
- ✅ Scan Chrome, Brave, Microsoft Edge, Arc, Safari or Firefox profiles (Chromium family share one scanner), preview, merge and skip duplicates. Netscape HTML bookmark import/export are implemented (Settings → General → Library), and Electron's SQLite profile import is ported (bookmarks/history/reading list/spaces via a copy through `/usr/bin/sqlite3`).
- ✅ Group/search visited hosts, clear history and apply retention; add, mark read or remove reading-list items.
- ✅ Track a download's progress, cancel an in-flight transfer and reveal the saved file in Finder. ? Retry/resume across restart.
- ✅ Parse RSS/Atom and mark entries read; per-feed polling intervals, unread counts, mark-all-read and new-item notifications are ported.
- ◐ Compare a watched mounted page's title/text length; closed pages are fetched (plain HTML, once/minute) and change history (last 3 digests) persists. Rendered-page fetch is missing.
- ◐ Extract article text, speak or stop. Voice selection (native `speechVoices` list, Settings → General) and speed presets (0.5×–2×) are implemented; downloadable models and PDF speech are missing.
- ◐ View a PDF in WebKit. Editing annotations, signing, filling and re-saving through Electron's pdf.js editor are separate gaps.
- ✅ Capture and reveal a viewport PNG, and a full-page scrolling capture stitched from viewport tiles (see Tier 4).
- ◐ Mute media in a tab and set per-tab volume (page volume × tab factor, applied in-page by a `WKUserScript`; levels persist per origin). Discovering a Chromecast, loading media, and mirroring a tab remain separate.
- ◐ Chat with a configured local endpoint. The default echo response is not a model invocation; Electron's `localAI` is settings get/set for this chat only, so no page-facing AI API exists there either.

#### Platform and verification

Electron: `src/main/{diagnostics,mac-trackpad-swipe,screen-share}.ts`, `src/preload/{mac-trackpad-swipe.cjs,extension-host.cjs}`, `package.json`.
NSH: `nsh.json`, `app-bundle.sh`, `App.test.tsx`, the extension's Cargo tests and `fixtures/`.

- ✅ Build macOS host with the extension, set Dock identity, render SF Symbols and expose File/View/Tab commands.
- ◐ Two-finger swipe has progress/commit logic. Simulated bridge events do not exercise a physical trackpad.
- ◐ Diagnostics lists tabs, library and proxy state; process CPU and working-set sampling are missing.
- ? Automatic update installation and relaunch through a signed distribution; default-browser changes in a clean OS account.
- ? Functional port to Windows or Linux. A macOS `WKWebView` delegate or Keychain implementation is not evidence for those platforms.
- ✅ Root tests cover Electron shared/main/preload logic; Cargo tests cover selected Rust helpers; NSH headless tests drive frame actions, geometry and synthetic native events.
- ◐ Idle CPU: the media poll now asks only the active/loading/playing tabs (full sweep every 30 s), unchanged audio/progress states emit nothing, tab updates no-op when values are unchanged, and idle tabs sleep after 15 minutes by default. Measured 2026-12-21 (settled, restored Google homepage, 2–3 min in): ~17% CPU over 30 s intervals and ~162–182 MB RSS — down from the ~105% storm and far below Electron's ~1.1 GB, but still above Electron's ~0.3% idle. Re-measured this run (launch-only, restored homepage): %CPU fell to 0.6% lifetime after startup churn, RSS ~204 MB in dev mode; an 8 s `sample` showed the main thread mostly waiting (`__psynch_cvwait` 64,501 samples, `SymbolIcon::update` ~39 samples, JS negligible) — residual CPU is worker-thread/WebKit work and the live page's own JS, not a fixable loop. A many-tabs soak this run (`fixtures/Soak.test.tsx`: 20 real WebKit tabs
  on a local fixture, then 30 s idle) measured host RSS falling 173 MB →
  136 MB and %CPU at 0.4% lifetime, with the main thread mostly waiting
  (`__psynch_cvwait` 39,942 of ~65,000 samples). Extended this run to a
  90 s idle window (test 2m 7s total): RSS was flat at ~172 MB between
  77 s and 90 s, %CPU held at 0.5% lifetime, and the 8 s `sample` was
  dominated by `__psynch_cvwait` (42,709 samples). Only a multi-hour
  soak still needs measurement.

**Frame evidence, 2026-12-21**

| Behavior | Check                                                                                                                                                                                                                                                                                                                                                              | Limit                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Drag     | Quartz fixture probes four drag points (grip, centre spacer, right of band, rail) on a foreground host: `window_drag()` returns true and `performWindowDragWithEvent:` is invoked, but synthetic downs never begin a WindowServer drag session, so the window cannot be moved synthetically. A real-pointer hand drag across the band was confirmed on 2026-12-21. | Synthetic events cannot prove a WindowServer drag; one display and window size checked by hand.                    |
| Favicon  | The active `www.google.com` row showed its multicolor G. YouTube also showed its site icon. `fixtures/check-favicon.swift` reads pixels from the WebKit rasterizer output after an invalid candidate followed by an SVG, then checks a page with no icon.                                                                                                          | Not a cross-site compatibility survey; CSP, CORS, timeouts and pages changing their icon after load remain limits. |
| New Tab  | A desktop capture showed Forest lake, its photo credit and the foreground controls. The headless clock advanced 15 minutes with New Tab open, changing Forest lake to Tranquil mountain lake and its credit. `nsh build` emitted both WebPs; their bytes match the Electron assets.                                                                                | No 15-minute desktop soak or online Commons cache.                                                                 |

## Tier 0 — Frame & chrome (glassy, slim, seamless)

The replacement browser's shell: one continuous surface, slim top and left,
clean pop-out motion.

- ✅ Hidden title bar and native window controls; the red close button quits the app (`application.quitMode: lastWindowClosed` in `nsh.json` plus `Application.setQuitMode`). See the dedicated grip check above.
- ✅ Vibrancy/backdrop material on the frame (`macos` backdrop, "sidebar")
- ✅ **Material system** — glass surfaces (glassEffect with blur fallback),
  gradients, inset highlights and elevation shadows across floating frame
  surfaces; SF Symbol icons via a native component
- ✅ **Static seamless top band** — toolbar, rail and shelf draw no
  surfaces of their own over one shared frame ground (Electron's
  "no seam in any state"); the load bar is a flush hairline, the rail
  panel is flush with the window's left edge (no card, radius or
  flyout fill), and the page stays a rounded card inset from the frame.
  The band is a fixed 37pt (`TOOLBAR_HEIGHT`); the address pill stays
  mounted and ⌘L only focuses it — no persistent full-size address bar
  expansion, and the page never jumps
- ✅ **Left rail and tabs panel** — a flush single-surface swap, with hover
  reveal (380 ms slide) or a persisted keep-open pin. Tab marks use
  decodable favicons or host monograms and state badges. The collapsed
  rail shows the first pinned site plus a `+N` chip that reveals the
  panel; only the Electron fly-morph remains unported (superseded by
  the slide).
- ✅ Rail footer: the panel's footer carries an ARCHIVED section (the
  persisted archive list, restore on press) plus settings and quit
  buttons; the collapsed rail keeps its pin, as in Electron
- ✅ Tabs live in the rail and tabs panel only; there is no horizontal strip.
- ✅ **Right shelf = AI / notes / …** — shelf exists and is pinned by one
  toggle (segments: ai/notes/bookmarks/history/downloads/reading/feeds);
  the AI panel chats through an OpenAI-compatible local server (echo stub
  by default). Extensions are managed in Settings and ride the top bar.
- ✅ **Hover pop-out** for the shelf (grace period on exit)
- ✅ Toolbar right actions: ad-block shield, one icon button per loaded extension, and settings gear visible by default (`TOOLBAR_LAYOUT_VERSION` 4); the bookmark star lives inside the address pill, and theme/shelf/split and the rest live in the `⋯` overflow (profile/avatar missing; the tabs-panel pin was removed from the bar — it lives in the rail panel)
- ✅ **Menu bar** (File / Edit / Tab / Bookmarks / History / View / Window)
  via NSH's `Menu` module, wired to commands + shortcuts
- ✅ Popout shelf panel with hover grace + pinned toggle
- ✅ Shelf/rail width persistence and resizing — both panels' widths are
  persisted and drag-resizable via their edge handles (the shelf's left
  edge, the rail panel's right edge); the keep-open pins persist
- ✅ **App identity** — the Dock shows the product's icon and "Surffish":
  a generated wrapper bundle (`poc/nsh/app-bundle.sh` → `Surffish.app`,
  gitignored) gives the dev host a bundle identity for the daily run
  (`run-app.sh`, `bun run poc:app`), and the crate sets the running
  app's icon image from the embedded product icon, so even a bare
  `nsh run` drops the generic `exec` chip. The window title and the
  packaged release form (`nsh package`) are unchanged
- ⊘ Electron's DOM/FLIP compositor morph + backdrop pixel blur

## Tier 1 — Settings & preferences

A settings surface with section navigation and search (Electron has
`SettingsSearch` over every control).

- ✅ **Settings shell** — page-area view with a grouped vertical sidebar
  (Browsing: General/Appearance; Privacy: Privacy/Extensions; Network:
  Connection; About & help: Diagnostics/About), a search box that
  filters every row, and sidebar rows that reveal each section
- ✅ **General** — search engine picker, a configurable homepage (+ the
  toolbar's Home button), on-startup behaviour (restore session / new tab
  / homepage), the bookmark bar and the default-browser row (a native
  LaunchServices check plus a "Make default" that registers the app for
  the web schemes)
- ✅ **Appearance** — app theme (dark/light) and a 12/24-hour clock
  format for the New Tab and world clocks; a clock-size picker (the New
  Tab clock scales), a New Tab background theme (card/dim/tint) and a
  New Tab font choice (System / Maple Mono — NSH's font styles sit on
  text, so the choice scopes to that page's typography)
- ✅ **Privacy** — clear history, history retention (never/30d/90d/1y,
  applied on record, hydrate and change)
- ✅ **Site-data inspection & clearing** — Settings → Privacy's "Cookies and
  site data" row lists the persistent `WKWebsiteDataStore`'s records: the
  hosts WebKit groups data under, their cookie counts (via
  `WKHTTPCookieStore`) and the data classes they hold (cache, cookies,
  indexeddb, storage), each with a Clear, plus a Clear all. The native side
  answers with the store as it is afterwards — the list is read when the
  panel opens and after every clear, never cached — and a cleared site's
  message asks for the reload, as Electron's does. Forgetting a site also
  drops the frame's own records for it (its zoom, ad-block exception and
  external-app choice), as Electron's Forget does. The page behind Settings
  answers its own `navigator.storage.estimate` ("0 B stored" / "storage
  unknown", as Electron's does). Private tabs' data lives in the
  non-persistent store — noted in the hint, not listed; Electron's private
  sessions keep theirs in memory too. Deviations: the PoC has no
  Settings → Sites panel, so the listing lives in Privacy; clearing is
  all-time (Electron's time ranges ride its Clear-browsing-data dialog).
  (`src/shared/browsing-data.ts`, `src/main/browsing-data-clear.ts`)
- ✅ **Extensions** — installed list (icon/version, loaded state), Load unpacked extension (folder or ZIP), Check for updates and Update/Remove, Bramble quick unlock, ad-block toggle; the registry persists and auto-loads at startup
- ✅ **Connection** — SSH/SOCKS target, port, LAN share, status, start/stop
- ✅ **About** — version info
- ✅ Proxy/SSH settings panel (folded into Settings→Connection)
- ✅ Ad-block toggle (folded into Settings→Extensions)
- ◐ **Toolbar customization** — show/hide and reorder the toolbar's buttons
  from a persisted layout (`surffish.toolbar`, hydrated at start). A
  Settings → Appearance row lists both clusters (navigation, right side)
  with a hide/show toggle and ◀ ▶ moves per button, plus "Reset to
  defaults"; right-clicking a band button offers the same hide/move items.
  Hidden buttons keep their slot, so showing one restores where it was;
  five near-miss buttons cover Electron's Reading List / History /
  Extensions / Downloads / Cast slots with actions the frame already has
  (they open the shelf's matching segment or mute the active tab).
  Buttons drag to reorder within a side (`dragValue`/`onDrop`), plus
  Settings and right-click moves; there is no "menu-only" placement
  (the PoC has no Surffish menu), and pointer drag itself is not
  headless-testable.
  (`src/shared/toolbar-layout.ts`, Settings → Toolbar)
- ✅ **Diagnostics view** — a Settings → Diagnostics section (the palette's
  Diagnostics entry and Shift+Esc reach it, as Electron's task manager
  shortcut does): the app's name/version/build, every tab and its state
  (active, loading, playing, pinned, slept, private, popped out, its
  space), the SSH proxy's status, ad-block rule and exception counts,
  download counts, bookmark/folder/history/reading-list/archived counts,
  feed and watcher counts, and the spaces. Electron's view is a process
  task manager sampling CPU/memory every 2 s; WebKit exposes no
  per-process metrics, so this reports the frame's own signals instead.
  (`src/shared/diagnostics.ts`, `src/main/diagnostics.ts`,
  `DiagnosticsView.tsx`)

## Tier 2 — Core browsing

- ✅ Create / select / close tabs; hidden tabs stay alive
- ✅ **Pin tabs** (⌘⇧P / File menu; icon-only cluster at the strip start,
  persisted in the session)
- ✅ Duplicate tab; **reopen closed tab** (bounded stack)
- ✅ Tab **drag reorder** (dragValue/onDrop between tab rows; the pinned
  cluster stays clustered — reordering happens within each group)
- ✅ **Tab overview** (⌘⇧A / palette / View menu: a grid of every tab —
  title, URL, private/pinned marks — with a search box that jumps to the
  first match)
- ✅ Omnibox: URL-vs-search routing, ⌘L, Escape, DDG search
- ✅ **Omnibox suggestions** across tabs/history/bookmarks/search with a
  kind glyph and keyboard flow (arrows pick, Return opens)
- ✅ **Search keywords** — custom omnibox keywords routing to engines:
  `gh surffish` or a `!gh` bang opens the engine's search URL (a bare
  `!gh` opens its home). The defaults mirror the Electron module, and
  Settings → General adds/removes keywords (name, keyword and a `%s` URL
  template, validated). (`src/shared/search-keywords.ts`)
- ✅ **External-protocol routing** — `mailto:`/`tel:`/`sms:`/`facetime:`
  links open in the OS without asking (the click is the consent, as in
  Chrome); other app schemes (magnet:, spotify:, …) ask once per site and
  the site's answer persists; blocked schemes (ftp, ws, data, …) never
  open; a typed scheme opens on submit with the tab staying put (typed
  input is the consent). The native side cancels the non-page navigation
  and reports the link; the frame applies Electron's per-scheme policy and
  hands the OS the URL (`openUrl` — NSWorkspace on macOS). Settings →
  Privacy shows how many sites are allowed and resets the choices.
  Electron carries the choice as a per-site switch in the site menu; the
  PoC has no site menu, so the ask bar writes the persisted choice.
  (`src/shared/navigation.ts`'s external half,
  `src/main/external-protocol.ts`, `src/shared/external-links.ts`)
- ✅ Back / forward / reload / stop; loading state
- ✅ **Proxy kill switch** — the SSH proxy failing closed: while the switch
  is on, a tunnel that is down or coming up keeps its SOCKS configuration in
  force (a `desired_config(phase, kill_switch)` decision — connected keeps
  the proxy, down/coming-up keeps it while the switch holds, stopping drops
  it), so requests fail instead of leaking direct past a dead proxy, as
  Electron's request gate does; failover stays off. Settings → Connection
  carries the "Proxy kill switch" switch (`surffish.proxykill`, persisted)
  with its state line (watching / blocking / turns on when running), a
  "Proxy down – traffic blocked" banner names the unreachable endpoint and
  offers Retry (which restarts the tunnel — a reconnected supervisor resumes
  traffic the way Electron's first good probe does), and the diagnostics'
  Connection row reports the switch. Loopback never leaves the machine (the
  exclusions keep local pages loading). Deviations: Retry restarts rather
  than probes immediately (the supervisor already retries on its own), and
  one watched endpoint — the SSH proxy.
  (`src/main/proxy-kill-switch.ts`, `src/shared/proxy-guard.ts`)
- ◐ **Per-site routing (Site Routes)** — a Settings → Connection row lists
  Direct rules (pattern + a Proxy/Direct picker), validated, removable and
  persisted (`surffish.siteroutes`): a Direct host becomes a WebKit proxy
  exclusion, so it keeps loading while the kill switch blocks everything
  else (live-verified: a Direct-rule site loads and a proxied one fails into
  the recovery surface with the tunnel down). The pattern normalisation and
  domain-suffix matching are the Electron module's ports. Partial because
  WebKit's proxy configuration is store-global — no named extra proxies, and
  an exact or wildcard pattern collapses to a domain-suffix exclusion (a
  rule also covers its subdomains, as the row's hint says).
  (`src/shared/proxy-routing.ts`)
- ◐ **Trackpad swipe navigation** — a two-finger horizontal swipe over a
  page navigates its history: the native side's scroll monitor runs
  Electron's pre-filter and intent check (the same thresholds, natively),
  refuses a direction with no history, then AppKit's swipe tracking
  reports the running progress; the frame shows an edge hint card (arrow,
  direction, progress bar) while the gesture runs and navigates on a
  committed swipe past the minimum progress. The hint card — not a page
  slide — is the presentation (Electron's "swipe slides page" setting is
  absent), and a swipe does not yield to a page that can still scroll in
  that direction (Electron's scroll-edge report is absent); Space
  switching and the tab overview's selection stepping are not ported.
  (`src/preload/mac-trackpad-swipe.ts`, `src/shared/swipe-intent.ts`,
  `src/native/macos/mac-trackpad-swipe.mm`)
- ✅ Load **progress bar** — a determinate accent fill driven by WebKit's
  estimatedProgress, refreshed on navigation events and the media poll
- ✅ Navigation **history menus** on back/forward (right-click a nav
  button: the WebKit back/forward list becomes a popup menu; choosing an
  item jumps to it)
- ✅ **Navigation recovery** page for failed loads
- ✅ **Tab crash detection & recovery** — WebKit's
  `webViewWebContentProcessDidTerminate` marks the tab crashed and a
  recovery surface covers its page area: the page's title/URL, the reason,
  Reload, and Go back while the tab has history. Reactivating a crashed
  tab auto-reloads it, capped at two auto-reloads per minute (the record
  survives the crash screen, as Electron's does), after which the screen
  says the frame stopped retrying on its own. A navigation commit clears
  the crash. (`src/shared/tab-crash.ts` + `src/main/tab-health.ts`'s crash
  half; WebKit reports no reason code with the termination, so every crash
  reads "the page crashed", and a crashed background tab stays mounted
  until the memory saver unloads it rather than hibernating at once)
- ✅ **Find in page** (match count, next/prev, Escape-to-close)
- ✅ **Page zoom** per origin (⌘+/⌘−/0, persisted, re-applied on nav)
- ◐ **Page fullscreen management** — the native side observes the web
  view's `fullscreenState` (the documented hook — the SDK carries no
  `WKFullScreenDelegate`) and reports the flips to the frame; while the
  active page is fullscreen the rail and the shelf step aside — an
  expanded video would overlap them and steal their clicks — and return
  with it. The toolbar stays, as Electron's does for an in-page expanded
  video. Electron additionally polls for DOM "theater" expansions (a
  video stretched over the viewport, as X does — no fullscreen event
  fires); the PoC reads the fullscreen API only, and macOS's native
  window fullscreen is left to the system (the page area simply follows
  the window). (`src/shared/page-fullscreen.ts`,
  `src/main/page-fullscreen.ts`)
- ◐ **Tab favicons** — WebKit rasterizes declared candidates or the site's
  `/favicon.ico` to a small PNG; navigation generation and URL guard the
  asynchronous result. Live Google and YouTube tab images were visible.
  No persistent favicon database or updates to icons changed after page load.
  CSP, CORS and unsupported or missing images can still leave a monogram.
- ✅ **New Tab page** — the default page on a fresh launch (session
  restore and a stored homepage still take precedence when set).
  Built-in: clock, date, quick links from pinned
  bookmarks then recent history with real favicons, weather + four-day
  forecast, search; the two bundled photos rotate on 15-minute slots
  and cached Wikimedia Commons photos refresh hourly or on demand
  ("Refresh photos"). The layout is flat type and bare app icons — no
  glass cards around the clock, weather or tiles. Custom tile editing
  remains missing (`src/shared/quick-links-backgrounds.ts`,
  `src/main/new-tab-backgrounds.ts`).
- ✅ **Session restore** (regular tabs, page kind and selection; private tabs excluded)
- ✅ Private browsing (one non-persistent WKWebsiteDataStore shared by private tabs)
- ✅ **Audio/mute indicator per tab** (♪ when media plays; polled via
  WKWebView's media-playback-state API)
- ✅ **Bookmarks** — add/remove/pin + shelf panel + **bookmark bar**
  (⌘⇧B / Settings→General; chips open on press, right-click opens a
  popup) + shelf folders (create a folder, move bookmarks in/out via the
  row's context menu) + bookmark bar folders (a folder chip opens its
  bookmarks as a menu)
- ✅ **History** — record visits + shelf panel with search/clear and a
  per-host grouping (hosts ordered by their most recent visit)
- ✅ **Clean-link stripping** — tracking parameters (utm_*, fbclid, gclid,
  per-site trackers) are dropped from the links the frame stores and
  shows: history and bookmark entries, the omnibox and the tab overview.
  (`src/shared/clean-link.ts`)
- ✅ **Reading list** — add/read/remove + shelf panel
- ✅ **Downloads** — WebKit download delegate, shelf panel, reveal in
  Finder, cancel for in-flight downloads (id-keyed WKDownload registry),
  and a live progress percentage (WKDownload's NSProgress, polled with
  the media-state tick)
- ◐ **Site permissions** — camera/mic prompts (a held WebKit decision +
  a frame Allow/Deny bar per tab); notifications via the app's system
  permission (Settings → Privacy row, test notification); location
  rides WKWebView's own system prompt (no UI-delegate hook)
- ✅ **Screen-share permission flow** — a page's `getDisplayMedia` ask
  reaches the frame: a document-start wrapper gates it on a secure origin
  (Electron's `screenShareAllowedFor`), reports the ask over a script
  message, and the frame's bar asks "{host} wants to share your screen"
  with Share screen / Don't share — the answer rides back to the page
  (`screenShareDecision`), WebKit's system picker then chooses what to
  share, and the sharing tab carries a ⧉ mark (tab strip, mini strip and
  the diagnostics row) until navigation or the track ends. Non-secure
  origins get no ask at all. Deviations: the chooser is WebKit's own (no
  fallback picker or TCC dialog), and the wrapper is injected script
  rather than a delegate hook. (`src/main/screen-share.ts`,
  `src/shared/screen-share.ts`)
- ✅ Ad blocking — curated WKContentRuleList, a global toggle and
  per-site control (the toolbar shield toggles the current origin,
  persisted and re-applied on navigation); list management (a Settings
  row toggles individual rules, recompiling the list) and diagnostics
  (active-rule and exception counts)
- ✅ **HTTPS-only mode** — a Settings → Privacy toggle upgrades top-level
  http:// navigations to https://; local/private hosts and explicit ports
  stay http, and a failed https site opts out per host ("Continue to
  HTTP" adds the exception). (`src/shared/https-only.ts`,
  `src/main/https-only-mode.ts`)
- ✅ Keyboard shortcuts + menu wiring (⌘T/⌘W/⌘⇧T/⌘F/⌘R/⌘L/⌘+/⌘−/⌘0/…)
- ✅ Certificate inspection UI (SecTrust chain → a panel via the palette
  / View menu; trusted state + subject chain per tab)
- ⊘ Chromium DNR / webRequest interception parity

## Tier 3 — Productivity & extras

- ✅ Reader mode (article extraction via injected JS: the richest
  article/main becomes a centered serif column on paper; toolbar button,
  palette action and View menu entry; resets on navigation)
- ◐ Read Aloud (speak button + palette/View entries: the reader column's
  or the page's text goes to an AVSpeechSynthesizer via raw FFI; the
  toolbar button reflects the speaking state; stop supported. No voice
  choice, queue, speed control or PDF read-aloud, which Electron has)
- ✅ Translate — a page translation flow: Google Translate's page URL
  (auto-source, persisted target language) sent through the current tab;
  a Settings → General row picks the language and translates, and the
  command palette offers it too; it does not translate the DOM in place
- ◐ PDF — WebKit's built-in viewer renders PDFs in the tab (a `.pdf`
  link opens there); the bundled pdf.js editor's annotation, forms and
  signature layers are a Chromium-side mechanism (⊘)
- ✅ Screenshots (toolbar button / palette / View menu: WKWebView
  snapshot at 2× width → PNG in ~/Downloads, listed in the downloads
  panel with reveal-in-Finder)
- ◐ Cast (media receiver / per-tab volume) — per-tab mute (palette Mute
  this tab; a navigation resets it) and per-tab volume (in-page
  `WKUserScript` applying page × tab factor; rail speaker menu; levels
  persist per origin) are in. The Chromecast discovery and
  load-to-device protocol are a Chromium/DIAL mechanism (⊘)
- ✅ Feeds + page watchers — watchers are in (a palette action watches
  the active page; a tiny native digest — text length + title — rides
  the media tick, and a changed page raises a system notification; the
  watched set persists); the feeds reader is in too: the shelf's feeds
  segment adds RSS/Atom URLs (fetched with the app's `fetch`, a tiny
  parser pulls titles, links and dates), lists their items with
  read state, opens an item in a tab, and the feed list persists. The reader
  has no unread counts, per-feed intervals or new-item notifications;
  watchers only compare mounted pages, without scheduling or meaningful diffs
- ◐ Tab groups — colour-tagged tabs via a tab right-click menu, a colour
  marker in the strip, persisted in the session; Spaces are in (separate
  tab sets: the palette's New space / Go to Space N, ⌘1…⌘9, the strips
  showing the active space's tabs, a space switcher in the rail panel's
  footer, spaces persisted). The switcher UI, per-space selection persistence
  and collapsed-rail visibility remain partial
- ◐ Split view — a toolbar/menu/palette toggle shows the active tab
  beside a partner tab (right-click a tab → "Split with this tab"
  re-partners); the page area lays the two panes side by side using partner
  IDs, without explicit pane, ratio or focus management
- ✅ Glance (floating preview sheet) — with the setting on (default), a
  new-window link request opens in a floating sheet over the page
  instead of a new tab: the backdrop or Esc closes it, its button
  promotes the sheet's page to a real tab; Settings → General toggles it.
  Extension openTab events are wired, and website target=_blank popups
  arrive through WKUIDelegate (popup views retained until the frame
  mounts them as Glance sheets or tabs; not yet live-validated)
- ✅ Tab archive — archive a tab (⌘⇧E / Tab menu) into a persisted list;
  the overview shows an ARCHIVED section to restore it
- ✅ Mini windows — a tab pops out (tab right-click, View menu or the
  palette) into its own small window: its page, a Return to browser and a
  close; the window's close hands the tab back to the strip, the overview
  selects a popped-out tab by bringing it back
- ✅ Command palette (⌘K): filters every command and runs it
- ☐ Network tools / inspector / overrides / mocks — the SSH proxy and
  watcher notifications do not provide a request inspector, overrides or mocks.
- ☐ Task manager / per-tab CPU and memory — Diagnostics reports frame state;
  sleeping idle tabs does not provide process measurements.
- ✅ Memory saver / tab sleep — Settings → General's "Sleep tabs"
  unloads idle tabs' pages after 5/15/30/60 minutes (15 minutes when
  unset; an explicit Off persists); a
  slept tab shows a placeholder and wakes — reloading — when selected;
  waking restores its scroll and form state (see the wake-snapshots row)
- ◐ **Wake snapshots** — a tab's scroll position and edited form fields
  are captured by injected JS (the favicon read's pattern) when the tab
  leaves the screen — switched away from, space-switched, popped out —
  and restored on its first finished load after waking (a slept tab's
  reload or a session restore), then dropped; a snapshot whose page is no
  longer the one loading is kept for later. Non-private tabs' snapshots
  persist with the session store (Electron keeps them on disk across
  restarts; private ones stay in memory). The trigger is tab-leave rather
  than a system hook — NSH exposes `wakeCount`/`lifecycle`, but WebKit's
  tabs survive system sleep, so nothing is lost there — and Electron's
  bitmap "last picture" overlay with its cross-fade is ported: a
  viewport snapshot is taken on tab-leave and faded in behind the slept
  placeholder. (`src/shared/wake-snapshot.ts`'s page
  state; the capture is best-effort — a page that cannot answer, e.g. a
  dead process, loses its snapshot)
- ✅ Weather + world clock on New Tab (Open-Meteo current conditions plus
  a four-day forecast for a persisted preset or searched city, or
  OpenWeather with a configured key; a London/New York/Tokyo clock row
  via `Intl`; both degrade gracefully offline)
- ✅ Local AI — an OpenAI-compatible server (echo stub by default) backs
  the shelf's AI chat; settings persist
- ◐ Bramble bridge — session unlock via Touch ID with optional Mac
  password fallback. The toolbar key submits Bramble's master-password
  form after authentication. The [local Touch ID key](README.md#bramble-touch-id)
  is enabled by the development launcher and has been confirmed across app
  restarts on Bramble 1.47.0.
  The native-messaging host bridge for
  `app.bramble.desktop` (persistent message ports) ☐
- ☐ Easter eggs — the brand mark and the fish easter egg were removed
  2026-12-21 with the top-bar cleanup (the band now starts directly at
  the traffic lights). Remaining: none (decision, not a gap).
- ◐ Library import/export — the update system is in (the app's
  `nsh.json` names a GitHub source; Settings → About checks it and
  offers the install) and the PoC's **own** library moves as one JSON
  file (Privacy → Library exports bookmarks, folders, notes, the
  reading list and history to ~/Downloads; importing one replaces the
  library). Another browser's data migrates in through the row below;
  the Netscape HTML bookmark export and HTML-file import are ported
  (Settings → General → Library)
- ✅ **Browser migration import** — Settings → General's "Import from a
  browser" row (and the palette's entry) scans this machine's Chrome
  profiles (`Bookmarks` JSON, `Local State` names), Firefox profiles
  (`profiles.ini` + `places.sqlite`) and Safari (`Bookmarks.plist` +
  `History.db`), previews what a source holds (counts and examples), and
  imports its bookmarks and history with Electron's merge semantics:
  everything lands under an "Imported from …" folder — the library's
  flat folders carry the source's folder path — addresses already
  bookmarked or repeated within the import are skipped, and a folder
  nothing lands in is never created. SQLite has no crate in the offline
  cache, so the databases are read through `/usr/bin/sqlite3 -json` over
  a copy — the WAL sidecars travel too (Safari keeps its history
  there); the tree builders are ports of the Electron shared module's,
  unit-tested in the crate. Brave/Edge/Arc sources and Netscape HTML
  import/export are implemented; the Firefox path is unit-tested but
  this machine has no Firefox profile to exercise it live.
  (`src/shared/bookmark-import.ts`,
  `src/main/bookmark-import.ts`, `src/main/bookmark-import-db.ts`)

## Tier 4 — In the Electron product, not in the PoC (audited 2026-12-20)

Each gap below was verified by searching `poc/nsh/App.tsx` — no hits.
Electron locations are the modules that would need porting.

- ☐ **Spellcheck** — no `WKWebView` spellcheck API in this SDK; language packs and dictionary management not ported
  (`src/shared/spellcheck.ts`, `src/main/spellcheck-settings.ts`)
- ◐ **Network log & HAR export** — main-document navigation log plus HAR 1.2 export (Settings → Connection); rules, overrides and mocks remain ☐ (no WKWebView interception hook)
  (`src/main/network-tools.ts`, `src/shared/har.ts`,
  Settings → Connection)
- ✅ **Scrolling (full-page) screenshots** — a `scrollingScreenshot`
  native command scrolls the page tile by tile (instant `scrollTo`, one
  `WKSnapshotConfiguration` snapshot per tile, capped at the 16,384
  device-pixel side limit with a `truncated` flag) and composites the
  tiles into one PNG in `~/Downloads` via a data-backed
  `NSBitmapImageRep` + `NSGraphicsContext`, listed in the downloads panel
  like the viewport shot (palette + View menu). `WKSnapshotConfiguration`
  has no capture rect, so this tiling replaces Electron's
  `captureBeyondViewport` clip; fixed-position elements repeat per tile.
  Verified: `cargo test` stitches two solid tiles and decodes the PNG
  (width 4, height 2+3, top tile on top); the end-to-end scroll on a live
  page needs a human press (no input injection)
- ◐ **Preconnect & omnibox prerender/preload pages** — preconnect (socket warm) implemented; hidden prerender tab (born in `tabs`, activated on Enter) implemented, New Tab pages only
  (`src/shared/preconnect.ts`, `src/shared/omnibox-prerender.ts`)
- ◐ **Cloudflare challenge handling** — dead round-host rewrite ported and opt-in (Settings → Privacy, default off, as in Electron); CSP connect-src patching and sub-resource interception are not possible in WKWebView (`src/shared/cloudflare-challenge.ts`)
- ⊘ **Google/WebKit sign-in fixes** — Electron's helper imports cookies from a separate WebKit window into Chromium's session; NSH renders in WKWebView itself, so Google sign-in runs in-page with the system WebKit store and no cookie import is needed (`src/main/google-webkit-sign-in.ts`)
- ☐ **Bramble host bridge** — vault/PRF parity and the
  `app.bramble.desktop` native-messaging ports (quick unlock is in;
  the vault itself is not — see the Bramble ◐ row)
- ✅ **Weather forecast** — four-day forecast cards under the New Tab clock (Open-Meteo, or OpenWeather when a key is configured)
  (`src/shared/weather-forecast.ts`)

## Explicit non-ports

Chromium-only mechanisms that get a documented native alternative rather
than a fake equivalent: DNR/webRequest interception, DevTools request
capture/overrides, renderer-process metrics, the DOM-driven sidebar morph
and compositor backdrop, and Chrome-only extension APIs (CRX store,
background workers, `chrome.*` surface beyond WebKit's WebExtensions).
