# Surffish NSH — a WebKit shell PoC

A PoC (branch `poc/nsh-app`) of the framework-replacement concept: an
[NSH](https://nsh.dev) shell (TSX on QuickJS, rendering AppKit views)
driving WebKit's browser APIs from Rust — `WKWebView` tabs,
`WKWebExtensionController`, `WKContentRuleList`, and a managed SSH SOCKS5
proxy. The earlier native Swift PoC (`poc/native-webkit-app`) is parked;
Electron on `main` stays the product.

This branch merges three parallel workstreams built off the same base: the
browser **frame**, the **SSH/SOCKS proxy** port, and **extension support**
(Bramble + ad blocking). The [behavior checklist](FEATURES.md#behavior-checklist)
compares Electron source paths with the PoC and identifies missing and
unverified behavior.

## What it is

- **Frame (TSX, `App.tsx`):** a tinted AppKit surface with native window
  controls and one sidebar. Hover the icon rail to reveal tab titles,
  pin the sidebar to keep it expanded, and drag its edge to resize it.
  The default expanded width is 252 pt. The frame uses Liquid Glass on
  macOS 26 and later and sidebar vibrancy on earlier versions.
  The [sidebar preview](fixtures/frame-comparison.html) shows both states.
  Website content starts below
  the toolbar. The address field expands on focus and each web tab keeps
  its `surffish.tab` page mounted as the layout changes.
- **`surffish.tab` (Rust, `ext/surffish-nsh-native`):** a `WKWebView`
  native component, made with the app's shared `WKWebExtensionController`
  and a shared `WKWebsiteDataStore` (the SSH proxy's route) on its
  configuration, plus a compiled `WKContentRuleList` ad block on its user
  content controller. A document-start wrapper gates pages'
  `getDisplayMedia` asks on a secure origin and reports them to the frame.
  Navigation, downloads, failures, find results, media-playback state,
  permission requests, screen-share asks, back/forward lists, certificate
  chains, speech state, screenshots, `tabs.create` requests, external-app
  link requests, fullscreen flips, trackpad swipes and the page's own
  storage estimate flow to the frame as events;
  load/back/forward/reload/stop/bramble/setBlocking/find/zoom/reader/
  speak/screenshot/certificate/permission decisions/screen-share answers/
  storage estimates drive it.
- **`WebExtensions` (Rust module):** loads an unpacked WebExtension from a
  directory into the shared controller. The frame reports the permissions
  and host patterns granted at load; AppKit prompts answer optional
  permission, URL and match-pattern requests.
- **`SshProxy` (Rust module):** starts and stops a system OpenSSH SOCKS5
  forward and sends status events to the frame. All tabs use the same
  `WKWebsiteDataStore`; the proxy applies to existing tabs and newly opened
  tabs. The kill switch (`setKillSwitch`) and the site routes' Direct
  exclusions (`setRouteExclusions`) re-settle WebKit's proxy configuration
  live: while the switch is held, a tunnel that drops keeps its proxy in
  force (fail-closed — no direct leak past a dead proxy), and Direct-rule
  hosts bypass it.

## Run it

```sh
cd poc/nsh
./get-bramble.sh   # stages Bramble's Firefox build into extensions/bramble
nsh run            # an AppKit window on this machine
# optionally prefill the SSH alias:
SURFFISH_SSH_TARGET=nas nsh run
```

### The daily run — `bun run poc:app`

`nsh run` spawns its own host, and a bare Mach-O has no app identity:
macOS gives it the generic `exec` Dock chip and the binary's filename as
its name and tooltip. The daily run gives it one instead:

```sh
bun run poc:app    # from the repo root (or ./poc/nsh/run-app.sh)
```

`poc/nsh/run-app.sh` stops the previous dev server and host, rebuilds the
host binary when the app's Rust is newer than it, regenerates
`poc/nsh/Surffish.app` (`poc/nsh/app-bundle.sh`: an `Info.plist` with
`CFBundleName=Surffish` and the app's bundle id, a symlink to the current
host binary — so the bundle never goes stale — and the product's
`Surffish.icns`; a gitignored artifact), starts `nsh dev --server-only`
on port 8790 with `SURFFISH_SSH_TARGET=nas`, and launches the bundled
host with the argv `nsh run` gives its own host — detached, logging to
`/tmp/nsh-run.log`.

Hot reload works as it does under `nsh run`: the bundled host stays
attached to the same dev server, so App.tsx edits apply live to the
running app. Rust crate edits need the script again — it rebuilds the
host binary, but a running host keeps the one it launched with.

The Dock identity has two halves:

- the wrapper bundle gives the running host a bundle: the Dock tile is
  the product's icon (`CFBundleIconFile`) named "Surffish"
  (`CFBundleName`);
- the crate sets `NSApp`'s `applicationIconImage` from the embedded
  product icon (`src/resources/icons/surffish-256.png`) wherever the
  app's views are made, so even a plain `nsh run` — a bare executable —
  shows the icon instead of the `exec` chip. Its Dock name stays the
  binary's until the app runs from a bundle.

The window title and the app menu's name stay "Surffish NSH Frame" — the
Dock name is the point. `nsh package --target macos` still makes the
signed release `.app`; the wrapper is for the dev loop.

In the app:

- Click the address field or press **⌘L** to select its contents. **Return**
  loads a URL, searches the chosen engine, or routes a keyword to its
  engine (`gh surffish`, `surffish !gh`); **Escape** discards the edit.
  While typing, the omnibox suggests matching open tabs, bookmarks and
  history plus an open/search row — arrow keys pick, Return opens.
- Tabs appear in the left rail and its hover-revealed or pinned panel, never
  in a horizontal strip. The panel supports adding, switching, closing,
  **pinning** (⌘⇧P) and **drag reordering** tabs; the toolbar panel button
  pins it open. Marks show favicons or monograms with state badges. The swap
  fades rather than performing Electron's individual mark fly-morph.
  Right-clicking Back/Forward opens the navigation-history menus. A
  tab's right-click menu is grouped like the browser's own: navigation
  actions, pin, bookmark/copy, then the Group and Volume submenus, then
  window/archive and the close pair. A hairline separates the pinned
  cluster from the tabs behind it.
- The right-hand rail toggles the **shelf**: extensions, notes, bookmarks,
  history, downloads and the reading list — with hover pop-out, and its own
  band button ("Shelf toggle", shown by default) so it is one press away
  without hovering. The shelf's left edge shows a grip while it is hovered
  or dragged: that edge resizes the panel.
- **⌘+click** opens a link in a background tab, as the browser's own
  cmd-click does; a plain new-window request opens the Glance sheet while
  Glance is on, and the sheet's ⧉ button promotes it to a real tab.
- **⌘K** opens the command palette; **⌘⇧A** the tab overview; **⌘⇧B** the
  bookmark bar; **⌘F** find-in-page; **⌘+/⌘−/⌘0** per-origin zoom;
  **Shift+Esc** the diagnostics section.
- Per-tab tooling: reader mode (📖), read aloud (🔈), screenshots (📸),
  a certificate panel, camera/mic permission prompts, and a page's
  screen-share ask ("… wants to share your screen", Share / Don't share —
  the sharing tab is marked ⧉).
- A two-finger horizontal **trackpad swipe** over a page navigates its
  history: the page drags with the gesture toward the direction it would
  go and eases back (or settles as the navigation loads) when the fingers
  lift, while an edge card shows the direction and progress. A trackpad
  **pinch** zooms the page, becoming its per-origin zoom like ⌘+/−;
  a page's **fullscreen** video clears the rail and shelf out of its way;
  `mailto:`/`tel:` links open in the OS, and other app links ask once per
  site (Settings → Privacy resets the choices).
- The **⋯ menu** groups library and page actions with toolbar controls.
  **⌘Y** opens History and **⇧⌘J** opens Downloads. **Pin to toolbar**
  adds or removes buttons. **Customize toolbar…** opens Appearance.
- **⌘,** opens or selects the Settings tab. **⌘W** closes it and returns
  to the tab it was opened from. Settings has a search box and General / Appearance / Privacy /
  Extensions / Connection / Diagnostics / About sections; Connection's
  kill switch and Site Routes control what the SSH proxy routes (below);
  Appearance's Toolbar row — and right-clicking a toolbar button — shows,
  hides and reorders the toolbar's buttons; tabs, library stores, theme,
  zoom, the toolbar layout, the kill switch, the site routes and the
  session itself — with non-private tabs' wake snapshots (scroll and form
  state restored when a slept tab wakes, or when the app restarts; a poll
  sweep and the quit keep the snapshots current, so a restored tab wakes
  where it actually was) — persist.

### SSH SOCKS5 proxy

Enter an alias from `~/.ssh/config` or `user@host`, choose a port (default
`1080`) and press **Start**. `SURFFISH_SSH_TARGET` can prefill the alias when
launching `nsh run`. **Start** enables **Settings → Connection → Reconnect
on launch** and **Stop** disables it. Quitting preserves the preference.
The switch changes the next launch without interrupting the current tunnel.
Older profiles with a launcher-provided target, a saved valid port and LAN
sharing off default to reconnecting on the first upgrade.

Once connected, the browser reloads its tabs through
the tunnel and other local applications can use the displayed address:

```sh
curl --proxy socks5h://127.0.0.1:1080 http://api.ipify.org
```

OpenSSH binds directly to that port: there is one listener for WebKit and
local applications, with no separate relay. The default is `127.0.0.1`.
**Share on LAN** binds to `0.0.0.0`; clients can use the Mac's LAN IP and
port. The SOCKS listener has no client authentication.

The OS SSH config, known hosts, and keys/agent apply. OpenSSH runs in batch
mode, so the key and trusted host must already be set up. Connection drops
retry with backoff up to 30 seconds; authentication, host-key and bind
errors require Start again after correcting the configuration. **Stop**
cancels any retry and closes the listener. WebKit SOCKS failover is disabled
while the proxy is configured, so a request never leaks direct past a dead
proxy.

**Kill switch** (Settings → Connection, persisted): while it is on, a
tunnel that is down or coming up keeps its SOCKS configuration in force —
pages fail instead of leaking direct — and a "Proxy down – traffic blocked"
banner names the unreachable endpoint. **Retry** restarts the tunnel; a
reconnected supervisor resumes traffic the way Electron's first good probe
does. With the switch off, the browser uses its normal route while stopped,
connecting, or retrying.

**Site Routes** (Settings → Connection, persisted): Direct rules (a
pattern and a Proxy/Direct picker, validated and removable) make their
hosts proxy exclusions — they keep loading while the kill switch blocks
everything else. The native match is a domain suffix, so a rule also covers
its subdomains; WebKit's proxy configuration is store-global, so there are
no named extra proxies.

### Extension stores

Open **Firefox Add-ons** or **Chrome Web Store** from the puzzle piece or
**Settings → Extensions**. Each store opens in a regular tab. Use the
store's search, open an extension listing and choose **Add to Surffish**
above the page. The store's own install button targets its original browser.
Installed listings offer **Manage extension**. Settings also accepts listing
links, 32-character Chrome IDs and local folders or ZIPs.

Firefox installs use Mozilla's Add-ons API v5 and keep the add-on GUID for
updates. The installer checks the XPI size and SHA-256 against Mozilla's
metadata before passing the ZIP to WebKit. Chrome installs keep their store
ID. An existing extension with a matching name and a different ID blocks a
second install, including when disabled. Names can differ between stores.
The installed list shows each source, site access and WebKit compatibility
notes. An extension may rely on APIs that WebKit lacks.

### Bramble Touch ID

The daily development launcher enables the adapter for the pinned Firefox
1.47.0 directory. Set `SURFFISH_BRAMBLE_TOUCH_ID=0` before
`bun run poc:app` to disable it. The local key was enrolled and used to
unlock Bramble after multiple Surffish restarts. Keep Bramble's master
password and recovery method enabled.

```sh
bun run poc:app
```

1. Under Settings → Extensions, look for **Surffish local Touch ID enabled**
   on Bramble. If the extension is missing, load the unpacked folder
   `poc/nsh/extensions/bramble`. ZIPs and other builds do not activate this
   adapter. The startup log in `/tmp/nsh-run.log` records staging failures.
2. Open Bramble's options tab and unlock normally. In Bramble's **Tap to
   unlock** settings, add **This device**. Approve the local Touch ID prompt.
   This path does not require setting up Surffish's session quick unlock.
3. Lock the vault and unlock with Touch ID. The same enrolled key was
   confirmed working after repeated app restarts. Keep the master password
   available for recovery.
4. To stop using the key, remove it in Bramble while unlocked and relaunch
   without the flag. Removing the vault slot does not delete the separate
   macOS right. Do not turn off master-password recovery.

Surffish verifies the complete staged resource digest and loads a private
temporary copy. In that copy it adapts the vault key backend in the popup
and options page. The original extension files and website WebAuthn APIs
are unchanged. Only this loaded extension context can use the dedicated
native message handler. Bramble still handles its own vault encryption.
The adapter creates a new local key and asks macOS `LARightStore` with
`biometryCurrentSet` to protect a random per-slot secret. When the right
cannot be created or retrieved in the current ad hoc build, it falls back
to an explicit LocalAuthentication Touch ID check and the login Keychain.
It stores no master password. This key is local to this integration and cannot open
an existing Apple passkey or Electron slot. Changes to enrolled fingers,
app signing, a different Bramble release or unavailable macOS services can
prevent access. The local unlock path has been confirmed across restarts;
cancellation behavior and recovery have not been separately verified.

### Bramble and ad blocking

Bundled Bramble checks stable Firefox releases on GitHub. The puzzle piece
opens **Extensions**. Choose **Bramble** there or press
its pinned icon to open the vault for the active tab. The menu also lets
people show or hide toolbar icons and open **Manage extensions…** in
Settings. The Rust delegate presents
WebKit's native popover and closes it when the active tab changes. A press
from a page with no mounted web view materializes a blank tab as the
popover's anchor; when the popover dismisses and that tab never loaded
anything, the tab closes itself and the focus returns where it was, so
opening Bramble leaves no stray page behind. The delegate also forwards
`tabs.create` and options-page requests to the TSX frame and returns the
native tab after it mounts. Extension pages use the
requesting context's WebKit configuration, including its storage. That
configuration must be chosen before `WKWebView` creation, so the NSH native
component mounts an empty AppKit container first and creates the web view
when it gets its initial URL.

**Ad block: On/Off** attaches or removes the curated native content rules
across regular tabs and reloads the current page. The list blocks known
third-party ad/tracking hosts and hides common ad slots. It uses
`WKContentRuleList` directly so network blocking and cosmetic filtering both
run inside WebKit; it does not require loading another extension. To try
both states, serve the fixture from `poc/nsh`:

```sh
python3 -m http.server 8371 --bind 127.0.0.1 --directory fixtures
```

Open `http://localhost:8371/extension-check.html`. The ad slot should appear
only with blocking off. The page also reports whether an ad-host request
completed; compare both states on the same connection, because an offline
request fails with or without the blocker. The login form does not submit.

## What this answers

1. **Can an NSH shell host the browser frame?** The chrome, keyboard
   shortcuts and animated sidebar layout are TSX, using NSH's AppKit
   backdrop and layout APIs. The tab strips are flex/scroll views so
   toggling orientation or opening a panel doesn't rearrange any native web
   views. Hidden tabs (`display: none`) keep their web views alive.
2. **Can Rust nshm drive WebKit's browser APIs?** Yes — `objc2-web-kit`
   gives `WKWebView`, `WKWebExtension*`, `WKContentRuleListStore` and
   `WKWebsiteDataStore`; the component is registered from the app's own
   `ext/` crate via `#[native_components(macos)]`, which the generated dev
   host calls.
3. **Can an extension drive the frame?** Bramble's Firefox build loads into
   a shared controller. The delegate exposes one window and its mounted
   tabs, reports tab navigation and activation, and maps popup requests and
   new tabs to the app interface.
4. **Can WebKit and other local apps share the SSH tunnel?** On macOS 27.3,
   WebKit and `curl` using the same loopback SOCKS port reported the same
   NAS exit IP, distinct from the direct connection. The app reconnected
   after the SSH child was terminated, and Stop closed the port. LAN sharing
   was not tested from another device.

## Live results on macOS 27.3

- ⌘L replaced the selected address, Escape restored it, and Return loaded
  DuckDuckGo results in WebKit. Vertical tabs and the Open tabs panel showed
  the live page titles.
- Bramble 1.47.0's Firefox build opened its native toolbar popover. The
  status line reported `alarms`, `clipboardWrite`, `storage`,
  `unlimitedStorage` and `<all_urls>`; WebKit did not report `identity` or
  `idle` as requested permissions, though the manifest lists both.
- **Create your vault** opened Bramble's options page in a frame tab. A
  disposable vault and login were created, locked and unlocked. Clicking
  Bramble's in-page field icon filled both the username and password on the
  fixture through Bramble's own content script. Switching frame tabs with
  the toolbar popup open dismissed it.
- The desktop-link flow showed an AppKit prompt for `nativeMessaging`; the
  request was denied during the check. The URL and match-pattern prompt
  callbacks were not exercised live.
- With ad blocking on, the fixture's ad slot disappeared and its request to
  `pagead2.googlesyndication.com` failed. Turning it off restored the slot
  and the request completed.
- WebKit and `curl` through the SSH tunnel reported the same NAS exit IP;
  the app reconnected after the SSH child was killed.
- The kill switch failed closed live: with the NAS tunnel connected and
  OpenSSH hard-killed, the banner read "Proxy down – traffic blocked.
  Can't reach socks5h://127.0.0.1:1081…" while the kill-switch row's state
  line said "Proxy unreachable: traffic is blocked now."; a Direct-rule
  site (duckduckgo.com) loaded its page while the proxied one (example.org)
  fell to the recovery surface. Switching the kill switch off cleared the
  banner with the tunnel still down, switching it on brought it back, and
  Retry reconnected the tunnel and cleared it.
- The screen-share ask reached the frame: the fixture's `getDisplayMedia`
  raised "localhost:8371 wants to share your screen" with Share / Don't
  share; denying hid the bar, and a `data:` origin's ask was refused by
  the secure-origin policy (no bar at all).
- Settings → Privacy's site-data row listed the real WebKit store's six
  sites (duckduckgo.com "2 cookies · cache, cookies, storage"; youtube.com
  "11 cookies · cache, cookies, indexeddb, storage"), the page behind
  Settings answered its own estimate ("0 B stored"), and clearing
  example.com dropped it from the list ("Forgot example.com. Reload the
  page to start fresh.").
- The browser import found this machine's Chrome profile ("Your Chrome")
  and Safari: Chrome's 33 history entries imported ("No new bookmarks.
  Added 33 of 33 history entries"); Safari has no Bookmarks.plist here —
  the panel says so — and its History.db's three entries imported through
  the sqlite3 copy. Firefox isn't installed; its path is unit-tested.

## Known gaps (the PoC's edges)

- Whole Electron areas are absent — spellcheck, network rules/mocks/HAR,
  scrolling screenshots, preconnect/prerender, and the full Bramble
  vault/host bridge. Toolbar customization, diagnostics,
  external-protocol routing, page-fullscreen management, trackpad swipes,
  site-data inspection & clearing, the Chrome/Firefox/Safari import and
  the proxy trio — kill switch, site routes and the screen-share ask —
  are in too, some shallower than Electron's (reorder via Settings
  buttons, no drag; no per-process metrics; the fullscreen hook reads the
  fullscreen API only — no DOM "theater" polling; swipes carry a hint card
  rather than a page slide and do not yield to a scrollable page edge;
  site-data clearing is all-time and the listing lives in Privacy, the
  PoC having no Sites panel; the import has no Brave/Edge/Arc sources and
  no HTML-file path; the kill switch's Retry restarts the tunnel rather
  than probing immediately and watches the one SSH endpoint; site routes
  collapse to domain-suffix exclusions — WebKit's proxy configuration is
  store-global, with no named extra proxies; the screen-share wrapper is
  injected script and WebKit's own chooser, not a delegate hook with a
  fallback picker). Tab crash recovery and wake snapshots are in too, both
  shallower than Electron's (no crash reason codes from WebKit; state
  snapshots, not the bitmap "last picture" overlay, and a tab-leave
  trigger rather than a system hook). FEATURES.md identifies known gaps,
  but its broad rows are not an exhaustive feature-by-feature audit.
- The reported build could not drag the window. The rebuilt window moved
  by 72×36 points in a macOS mouse-input check on the blank area between
  the fish and navigation buttons. Whole-band dragging and native snapping
  are not established by this check. With the host and `nsh build` output
  present, `swift fixtures/check-window-drag.swift` repeats the check in
  a separate foreground window on macOS.
- New Tab bundles the same two CC0 photos under `assets/`: **Forest lake**
  (Pixel.la Free Stock Photos) and **Tranquil mountain lake** (Andrew
  Spencer). NSH requires imported media to be inside the app directory.
  The app imports Electron's credit/source metadata and 15-minute slot
  calculation from `src/shared/quick-links-backgrounds.ts`; clicking the
  credit opens the source. There is no downloaded Wikimedia photo cache.
- Favicons use the tab's WebKit decoder and network policy. Google and
  YouTube icons rendered in the rebuilt frame. A page with no decodable
  declared image or `/favicon.ico` shows its initial. Cross-origin icons
  require CORS; dynamic post-load changes are not observed. On macOS,
  `swift fixtures/check-favicon.swift` checks invalid, SVG and missing
  cases against the same decoder script.
- Ad blocking uses a curated subset. There is no filter subscription or
  EasyList/uBO conversion (per-site control, a global toggle, rule
  management and diagnostics are in).
- The delegate only models one window. New tabs append to the strip and
  honor the URL and active flag; requested indices and per-tab mute are
  in; extension and website popup requests can open as Glance sheets or
  tabs via the extension delegate and WKUIDelegate.
- Native messaging outside the opt-in local Touch ID handler returns
  an unsupported-host error. Bramble's
  desktop link needs a host bridge for `app.bramble.desktop` (including
  persistent message ports); Electron implements this separately. The Chrome
  password-manager privacy setting is unsupported. Vault storage worked
  within the running app; persistence across app relaunches was not
  checked, and the extension still has to be loaded manually.
- **Bramble quick unlock** uses native macOS authentication. Lock the vault,
  choose Settings → Extensions → Bramble quick unlock → Set up for this
  session, authenticate, then enter the master password in Bramble within
  one minute. After locking again, use the toolbar key to authenticate and
  submit the password. The regular Bramble button still opens the popup
  manually. Touch ID only defaults on for new settings. Turning it off
  allows the Mac login password.
- Surffish holds the encrypted password and its random key in the same
  process. LocalAuthentication gates the fill in app code. This provides
  no hardware isolation against a process memory compromise. Quit, disable
  quick unlock, change its authentication policy or unload Bramble to
  forget the session. Earlier experimental Keychain PINs are ignored.
  The integration assumes a trusted Bramble install and recognizes the
  1.47 popup's master-password submit labels. Changed labels may require
  manual unlock. Bramble's own WebAuthn PRF unlock key remains unavailable
  from the tested WebKit extension origin.
- Address detection is intentionally simple: explicit HTTP(S), file URLs and
  `about:blank` are passed to WebKit; dotted hosts and `localhost` default
  to HTTPS. Suggestions cover tabs/bookmarks/history; external protocol
  handlers are in (mail/phone links open in the OS, other app links ask
  per site, a typed scheme opens on submit).
- Bookmarks have folders (the bar has no overflow menu); ad blocking has
  no filter subscriptions (the Settings row reports the curated rule count). Reader mode extracts the richest article but has no
  font/width controls; read aloud uses the system voice with no catalogue.
- The frame resizes the page beside the shelf; it doesn't blur or overlay
  remote page pixels. Split view, Glance and mini windows are in.
- One active SSH target at a time. There are no password or host-trust
  prompts, SSH settings persistence, or Local Network permission preflight.
  A forced host exit can leave OpenSSH running.
- One profile; web data, history, bookmarks, notes, the reading list,
  downloads-in-session, theme, search engine, search keywords, zoom,
  retention, https-only mode, the toolbar layout, the proxy kill switch,
  the site routes, the external-app site
  choices, the session and the bookmark bar persist. The library
  exports/imports as one JSON file, and Chrome/Firefox/Safari's bookmarks
  and history import into it (Settings → General → Import from a browser;
  the site-data list itself is WebKit's, read fresh each time — nothing
  new persists for it).
- macOS only: the `ext/` crate's Apple side is `cfg`-gated; other targets
  render an empty component and the module answers "not here".

## Layout

```text
App.tsx              the frame: toolbar, tab strip, omnibox, sidebar, pages
App.test.tsx         headless check (`nsh test`)
get-bramble.sh       stages Bramble into extensions/bramble
app-bundle.sh        generates Surffish.app — the dev host's wrapper bundle
                     (Dock identity); a gitignored artifact
run-app.sh           the daily run: dev server + bundled host, detached
                     (`bun run poc:app`); logs to /tmp/nsh-run.log
Surffish.app/        generated — the wrapper bundle (gitignored)
assets/              bundled CC0 New Tab photos (credits in the shared catalog)
fixtures/            ad-block, login form, favicon and screen-share checks
ext/surffish-nsh-native/
  src/lib.rs         the nshm: module and component registry
  src/macos.rs       WebKit: tabs, extensions, content rules, SOCKS settings,
                     the screen-share bridge
  src/macos/extensions.rs  extension controller delegate and window/tab adapters
  src/site_data.rs   the SiteData module: the website data store's records
  src/browser_import.rs  the BrowserImport module: other browsers' profiles,
                     bookmarks (JSON/plist) and history (sqlite3 copies)
  src/ssh_proxy.rs   the SshProxy module and status API
  src/ssh_proxy/macos.rs   OpenSSH process supervision on macOS
  adblock.json       curated WebKit content rules
extensions/          staged extensions (gitignored)
```
