# Surffish NSH — feature inventory & parity plan

The long list of what the Electron product (v1.5.0) has, sorted by the order
this PoC builds it: **settings/UI/frame first** (a glassy, performant
replacement browser), then the core browsing features, then the extras.
Status is against this branch (`poc/nsh-app`).

**Honest headline (audited 2026-12-20): this is not parity.** The Electron
tree is ~317k lines (180k of it TS/TSX product code, the rest tests); the
PoC is ~15.7k lines (App.tsx + the Rust crate). What is ported works and is
tested (45 headless NSH tests, 8 Rust crate tests), but the inventory below
previously omitted whole Electron feature areas — they are now listed in
Tier 4. Of the items below: 68 ✅, 14 ◐, 8 ☐ (incl. Tier 4), 4 ⊘. The
frame and core browsing are real; anything a daily driver touches beyond
that (spellcheck, toolbar customization, network tooling,
preconnect/prerender,
the full Bramble vault/PRF flow) is partial or absent. Read a ✅ as "the
PoC has this feature", not "this matches the Electron product feature for
feature" — known shallowness is called out inline on the ◐ rows.

Sources: `src/renderer/src/views/**` + `views/settings/**`, `src/shared/types.ts`,
the parked Swift PoC's parity checklist (`poc/native-webkit-app`), and the
v1.5.0 UI reference (collapsed rail / expanded tabs panel).

Legend: ✅ done in the PoC · ◐ partial · ☐ missing · ⊘ native alternative
required (Chromium-only mechanism, not a blind port).

## Tier 0 — Frame & chrome (glassy, slim, seamless)

The replacement browser's shell: one continuous surface, slim top and left,
clean pop-out motion.

- ✅ Hidden title bar + native window controls on a draggable toolbar band
- ✅ Vibrancy/backdrop material on the frame (`macos` backdrop, "sidebar")
- ✅ **Material system** — glass surfaces (glassEffect with blur fallback),
  gradients, inset highlights and elevation shadows across floating frame
  surfaces; SF Symbol icons via a native component
- ✅ **Slim seamless top band** — toolbar, rail and shelf draw
  no surfaces of their own over one shared frame ground (Electron's
  "no seam in any state"); the load bar is a flush hairline, the rail
  sits flush with the window's left edge, and the page stays a rounded
  card inset from the band
- ◐ **Left rail and tabs panel** — a flush single-surface swap, with hover
  reveal or a persisted keep-open pin. Tab marks use decodable favicons or
  host monograms, active rings and state badges. The Electron fly-morph and
  collapsed `+N` pin cluster are not yet implemented.
- ✅ Rail footer: the panel's footer carries an ARCHIVED section (the
  persisted archive list, restore on press) plus settings and quit
  buttons; the collapsed rail keeps its pin, as in Electron
- ✅ Tabs live in the rail and tabs panel only; there is no horizontal strip.
- ✅ **Right shelf = extensions / AI / notes** — shelf exists and is pinned
  by one toggle (segments: extensions/ai/notes/bookmarks/history/downloads/
  reading/feeds); the AI panel chats through an OpenAI-compatible local server
  (echo stub by default)
- ✅ **Hover pop-out** for the shelf (grace period on exit)
- ✅ Toolbar right actions: bookmark star, ad-block shield, theme switch,
  shelf toggle, tabs-panel pin, settings gear (profile/avatar missing)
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

- ✅ **Settings shell** — page-area view with section headers (General /
  Appearance / Privacy / Extensions / Connection / About), a search box
  that filters every row, and section-nav chips that reveal each section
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
- ✅ **Extensions** — loaded-extension status, Bramble load, ad-block toggle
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
  Electron drags buttons to reorder and pins by right-click; the band has
  no drag, so Settings and the menu carry the moves, and there is no
  "menu-only" placement (the PoC has no Surffish menu).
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
- ✅ **Tab favicons** — the native side reads the page's declared
  icon/apple-touch-icon on navigation finish (generation-guarded) and
  the strip draws it; sites that declare none show a host monogram.
  The conventional `/favicon.ico` fallback is not fetched (declared
  links only), and New Tab tiles reuse the same per-host icons
- ✅ **New Tab page** (built-in: clock, date, quick links from pinned
  bookmarks then recent history with real favicons, weather, search);
  no tile editing, pinned-site management or photo backgrounds (see
  Tier 4)
- ✅ **Session restore** (tabs + page kind + privacy + active index)
- ✅ Private browsing (non-persistent WKWebsiteDataStore per tab)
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
- ◐ Cast (media receiver / per-tab volume) — the per-tab mute is in:
  the palette's Mute this tab action mutes the active page's video and
  audio elements; a navigation resets it. The Chromecast discovery and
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
- ⊘ Network tools / inspector / overrides / mocks — WebKit's inspector
  isn't exposed to the frame; the native alternative is the SSH proxy +
  the watcher's change notifications
- ⊘ Task manager / per-tab CPU+memory — WebKit has no per-webview
  process metrics; the native alternative is the memory saver's tab
  sleep (idle tabs unload)
- ✅ Memory saver / tab sleep — Settings → General's "Sleep tabs"
  unloads idle tabs' pages after 5/15/30/60 minutes (off by default); a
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
  bitmap "last picture" overlay with its cross-fade is not ported: the
  PoC restores state directly. (`src/shared/wake-snapshot.ts`'s page
  state; the capture is best-effort — a page that cannot answer, e.g. a
  dead process, loses its snapshot)
- ◐ Weather + world clock on New Tab (Open-Meteo **current conditions
  only** for a persisted preset city with city chips — no multi-day
  forecast popover, see Tier 4; a London/New York/Tokyo clock row via
  `Intl`; both degrade gracefully offline)
- ✅ Local AI — an OpenAI-compatible server (echo stub by default) backs
  the shelf's AI chat; settings persist
- ◐ Bramble bridge — the quick unlock is in (Settings → Extensions and
  the shelf's extensions panel arm a PIN in the app's keychain via a
  Rust `Keychain` module — security-framework's generic-password store —
  and Touch ID, or the device's passcode via a raw `LAContext`, opens
  Bramble's popup); the native-messaging host bridge for
  `app.bramble.desktop` (persistent message ports) ☐
- ✅ Easter eggs — triple-clicking the toolbar's brand mark trips the
  fish: it swims across the screen with pulsing bubbles and a spark,
  then leaves (a click-burst counter with a gap, as Electron's)
- ◐ Library import/export — the update system is in (the app's
  `nsh.json` names a GitHub source; Settings → About checks it and
  offers the install) and the PoC's **own** library moves as one JSON
  file (Privacy → Library exports bookmarks, folders, notes, the
  reading list and history to ~/Downloads; importing one replaces the
  library). Another browser's data migrates in through the row below;
  the Netscape HTML export and the HTML-file import Electron's bookmark
  manager carries are not ported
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
  unit-tested in the crate. Deviations: no Brave/Edge/Arc sources and no
  HTML-file import (Electron's panel carries those); the Firefox path is
  unit-tested but this machine has no Firefox profile to exercise it
  live. (`src/shared/bookmark-import.ts`,
  `src/main/bookmark-import.ts`, `src/main/bookmark-import-db.ts`)

## Tier 4 — In the Electron product, not in the PoC (audited 2026-12-20)

Each gap below was verified by searching `poc/nsh/App.tsx` — no hits.
Electron locations are the modules that would need porting.

- ☐ **Spellcheck** — language packs, dictionary management
  (`src/shared/spellcheck.ts`, `src/main/spellcheck-settings.ts`)
- ☐ **Network rules / overrides / mocks & HAR capture**
  (`src/main/network-tools.ts`, `src/shared/har.ts`,
  Settings → Network Rules)
- ☐ **Scrolling (full-page) screenshots** (`src/shared/screenshot-scrolling.ts`);
  the PoC takes viewport snapshots only
- ☐ **Preconnect & omnibox prerender/preload pages**
  (`src/shared/preconnect.ts`, `src/shared/omnibox-prerender.ts`)
- ☐ **Cloudflare challenge handling** (`src/shared/cloudflare-challenge.ts`)
- ☐ **Google/WebKit sign-in fixes** (`src/main/google-webkit-sign-in.ts`)
- ☐ **Bramble host bridge** — vault/PRF parity and the
  `app.bramble.desktop` native-messaging ports (quick unlock is in;
  the vault itself is not — see the Bramble ◐ row)
- ☐ **Weather forecast** — multi-day forecast popover
  (`src/shared/weather-forecast.ts`); the PoC New Tab shows current
  conditions only

## Explicit non-ports

Chromium-only mechanisms that get a documented native alternative rather
than a fake equivalent: DNR/webRequest interception, DevTools request
capture/overrides, renderer-process metrics, the DOM-driven sidebar morph
and compositor backdrop, and Chrome-only extension APIs (CRX store,
background workers, `chrome.*` surface beyond WebKit's WebExtensions).
