# Surffish NSH — a WebKit shell PoC

A fresh PoC (branch `poc/nsh-app`, off `main`) of the framework-replacement
concept: an [NSH](https://nsh.dev) shell (TSX on QuickJS, rendering AppKit
views) driving WebKit's browser APIs from Rust — `WKWebView` tabs,
`WKWebExtensionController`, `WKContentRuleList`. The earlier native Swift
PoC (`poc/native-webkit-app`) is parked; Electron on `main` stays the
product.

## What it is

- **Frame (TSX, `App.tsx`):** a continuous, tinted AppKit surface with a
  hidden title bar, native window controls, a draggable toolbar, horizontal
  or vertical tab strips, and a popout sidebar. One `surffish.tab` page per
  tab stays mounted as the frame changes layout.
- **`surffish.tab` (Rust, `ext/surffish-nsh-native`):** a `WKWebView`
  native component, made with the app's shared `WKWebExtensionController`
  on its configuration and a starter `WKContentRuleList` ad block on its
  user content controller. Navigation events (url/title/loading/
  canGoBack/canGoForward) flow to the frame; commands
  `load`/`back`/`forward`/`reload`/`stop` drive it.
- **`WebExtensions` (Rust module):** loads an unpacked WebExtension from a
  directory into the shared controller, granting its declared permissions —
  Bramble included.
- **`SshProxy` (Rust module):** starts and stops a system OpenSSH SOCKS5
  forward and sends status events to the frame. All tabs use the same
  `WKWebsiteDataStore`; the proxy applies to existing tabs and newly opened
  tabs.

## Run it

```sh
cd poc/nsh
./get-bramble.sh   # stages Bramble's Firefox build into extensions/bramble
nsh run            # an AppKit window on this machine
```

The frame variant uses its own app ID so it can run beside the other NSH PoCs.

In the app:

- Click the address field or press **⌘L** to select its contents. **Return**
  loads a URL or searches DuckDuckGo; **Escape** discards the edit, restores
  the current page URL and leaves the field.
- The button to the right of the address field switches between horizontal
  tabs across the top and vertical tabs on the left. Both strips support
  adding, switching and closing tabs.
- Use the right-hand rail to open **Open tabs** or **Extensions** next to the
  page. The open-tabs list acts on the same tabs as the main strip. **Load
  Bramble** in Extensions reports the actual result from WebKit.

### SSH SOCKS5 proxy

Enter an alias from `~/.ssh/config` or `user@host`, choose a port (default
`1080`) and press **Start**. `SURFFISH_SSH_TARGET` can prefill the alias when
launching `nsh run`. Once connected, the browser reloads its tabs through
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
while the proxy is configured; the browser uses its normal route when
stopped, connecting, or retrying. There is no system-wide proxy or kill
switch.

## What this answers

1. **Can an NSH shell host the browser frame?** The chrome, keyboard
   shortcuts and animated sidebar layout are TSX, using NSH's AppKit
   backdrop and layout APIs. The tab strips are flex/scroll views so toggling
   orientation or opening a panel doesn't rearrange any native web views.
   Hidden tabs (`display: none`) keep their web views alive.
2. **Can Rust nshm drive WebKit's browser APIs?** Yes — `objc2-web-kit`
   gives `WKWebView`, `WKWebExtension*` and `WKContentRuleListStore`; the
   component is registered from the app's own `ext/` crate via
   `#[native_components(macos)]`, which the generated dev host calls.
3. **Do Web Extensions load?** Bramble's Firefox build loads from a
   directory into a `WKWebExtensionController` shared by every tab.
4. **Can WebKit and other local apps share the SSH tunnel?** On macOS 27.3,
   WebKit and `curl` using the same loopback SOCKS port reported the same
   NAS exit IP, distinct from the direct connection. The app reconnected
   after the SSH child was terminated, and Stop closed the port. LAN
   sharing was not tested from another device.

Verified on macOS with NSH 0.10.1: ⌘L replaced the selected address,
Escape restored it, and Return loaded DuckDuckGo results in WebKit.
Vertical tabs and the Open tabs panel showed the live page titles, and
the Extensions panel reported Bramble 1.47.0 loaded.

## Known gaps (the PoC's edges)

- Ad blocking is the mechanism, not coverage: an 11-rule starter list
  (Electron runs the ten-list Ghostery engine). The real pipeline — uBO
  lists converted to stacked content rule lists — is next.
- No extension UI yet: no controller delegate, so Bramble's action popup,
  permission prompts and native messaging don't open; a successful load is
  the proof here.
- Address detection is intentionally simple: explicit HTTP(S), file URLs
  and `about:blank` are passed to WebKit; dotted hosts and `localhost`
  default to HTTPS. There are no suggestions, history search, or external
  protocol handlers.
- No tab drag-reordering or previews, bookmarks panel or persistence, or
  saved frame layout. The sidebar resizes the page beside it; it doesn't
  blur or overlay remote page pixels.
- One profile, persistent web data; no session persistence, settings or
  history.
- One active SSH target at a time. There are no password or host-trust prompts,
  SSH settings persistence, or Local Network permission preflight. A forced
  host exit can leave OpenSSH running.
- macOS only: the `ext/` crate's Apple side is `cfg`-gated; other targets
  render an empty component and the module answers "not here".

## Layout

```text
App.tsx              the frame: toolbar, tab strip, omnibox, pages
App.test.tsx         headless check (`nsh test`)
get-bramble.sh       stages Bramble into extensions/bramble
ext/surffish-nsh-native/
  src/lib.rs         the nshm: module and component registry
  src/macos.rs       WebKit: tabs, extensions, content rules, SOCKS settings
  src/ssh_proxy.rs   the SshProxy module and status API
  src/ssh_proxy/macos.rs   OpenSSH process supervision on macOS
extensions/          staged extensions (gitignored)
```
