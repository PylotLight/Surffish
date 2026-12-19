# Surffish NSH — feature inventory & parity plan

The long list of what the Electron product (v1.5.0) has, sorted by the order
this PoC builds it: **settings/UI/frame first** (a glassy, performant
replacement browser), then the core browsing features, then the extras.
Status is against this branch (`poc/nsh-app`).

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
- ◐ **Slim seamless top band** — toolbar merges with the tab strip; no seams
- ◐ **Left rail with pinned-site cluster** that expands into a tabs panel
  (Electron: rail icons → panel with pinned cluster, tab list, New Tab,
  ARCHIVED section, settings/power at the bottom)
- ✅ Vertical tabs strip (toggle) / horizontal tabs strip
- ☐ **Right shelf = extensions / AI / notes** (NOT a second tab bar — the
  tabs live on the left; the shelf holds extension actions, notes and AI)
- ☐ **Hover pop-out animation** for the shelf and rail (grace period on exit)
- ☐ Toolbar right actions: bookmark star, ad-block shield, theme switch,
  extensions puzzle (opens shelf), profile/avatar
- ☐ **Menu bar** (File / Edit / Tab / Bookmarks / History / View / Window)
  via NSH's `Menu` module, wired to commands + shortcuts
- ◐ Popout sidebar panel with animateLayout (exists; re-targeted to shelf)
- ☐ Sidebar/rail width persistence; keep-open pin
- ⊘ Electron's DOM/FLIP compositor morph + backdrop pixel blur

## Tier 1 — Settings & preferences

A settings surface with section navigation and search (Electron has
`SettingsSearch` over every control).

- ☐ **Settings shell** — window/panel with sections + search
- ☐ **General** — search engine (brave/duckduckgo/google/bing), new-tab
  page, homepage, startup behaviour, default browser
- ☐ **Appearance** — app theme (dark/light/system), new-tab theme, clock
  12/24h + date + size, UI font (system/maple-mono)
- ☐ **Privacy** — clear website data (scoped), history retention
  (never/30d/90d/1y), private-browsing defaults
- ☐ **Extensions** — loaded-extension list, ad-block toggle + rule count,
  Bramble quick-unlock
- ☐ **Connection** — SSH/SOCKS target, port, LAN share, status, test
- ☐ **About** — version, update badge
- ✅ Proxy/SSH settings panel (in-frame; to be folded into Settings)
- ✅ Ad-block toggle (in-frame; to be folded into Settings)

## Tier 2 — Core browsing

- ✅ Create / select / close tabs; hidden tabs stay alive
- ☐ **Pin tabs** + pinned cluster in the rail
- ☐ Duplicate tab; **reopen closed tab** (bounded stack)
- ☐ Tab drag reorder (pinned/unpinned partitions); tab overview/search
- ☐ Audio/mute indicator per tab
- ◐ Omnibox: URL-vs-search routing, ⌘L, Escape, DDG search
- ☐ **Omnibox suggestions** across tabs/history/bookmarks + keyword
  search indicators + keyboard flow
- ✅ Back / forward / reload / stop; loading state
- ☐ Load **progress bar**; navigation **history menus** on back/forward
- ☐ **Navigation recovery** page for failed loads / dead content processes
- ☐ **Find in page** (match count, next/prev, Escape)
- ☐ **Page zoom** per origin (+ toolbar control, ⌘+/⌘−/0, reset-all)
- ☐ **New Tab page** (built-in: clock, date, quick links, search; themes)
- ☐ **Session restore** (persist tabs + active selection; lazy restore)
- ◐ Private browsing (non-persistent store exists per-tab? → to wire)
- ☐ **Bookmarks** — add/remove, pin, panel, bookmark bar, folders
- ☐ **History** — record visits, panel with search/filters/clear, per-host
- ☐ **Reading list** — add/remove, unread/read, panel
- ☐ **Downloads** — manager, progress, cancel, open/reveal, panel, settings
- ☐ **Site permissions** — camera/mic/location/notifications prompts
- ◐ Ad blocking — curated WKContentRuleList + toggle; ☐ list management,
  per-site control, counts/diagnostics
- ☐ Keyboard shortcuts + menu wiring (⌘T/⌘W/⌘⇧T/⌘F/⌘R/…)
- ☐ Certificate inspection UI
- ⊘ Chromium DNR / webRequest interception parity

## Tier 3 — Productivity & extras

- ☐ Reader mode (article extraction + controls)
- ☐ Read Aloud (voice catalog, playback queue) — NSH `Audio`
- ☐ Translate (page translation flow)
- ☐ PDF viewer/editor (annotation, forms, signature)
- ☐ Screenshots (full-page/scroll capture, annotation)
- ☐ Cast (media receiver / per-tab volume)
- ☐ Feeds + page watchers (change detection, notifications)
- ☐ Spaces / tab groups (metadata + interaction model)
- ☐ Split view (two panes per tab)
- ☐ Glance (floating preview sheet)
- ☐ Mini windows; tab archive
- ☐ Command palette (⌘K)
- ☐ Network tools / inspector / overrides / mocks — ⊘ native alternative
- ☐ Task manager / per-tab CPU+memory — ⊘ native alternative
- ☐ Memory saver / tab sleep / preconnect / prerender / wake snapshots
- ☐ Weather + world clock on New Tab
- ☐ Local AI settings; Bramble biometrics/native messaging bridge
- ☐ Easter eggs; update system; migration/import/export

## Explicit non-ports

Chromium-only mechanisms that get a documented native alternative rather
than a fake equivalent: DNR/webRequest interception, DevTools request
capture/overrides, renderer-process metrics, the DOM-driven sidebar morph
and compositor backdrop, and Chrome-only extension APIs (CRX store,
background workers, `chrome.*` surface beyond WebKit's WebExtensions).
