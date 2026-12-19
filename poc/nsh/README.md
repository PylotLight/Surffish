# Surffish NSH — a WebKit shell PoC

A PoC (branch `poc/nsh-ext`, based on `poc/nsh-app`) of the framework-replacement
concept: an [NSH](https://nsh.dev) shell (TSX on QuickJS, rendering AppKit
views) driving WebKit's browser APIs from Rust — `WKWebView` tabs,
`WKWebExtensionController`, `WKContentRuleList`. The earlier native Swift
PoC (`poc/native-webkit-app`) is parked; Electron on `main` stays the
product.

## What it is

- **Frame (TSX, `App.tsx`):** a window with a toolbar (back/forward/reload +
  omnibox), a tab strip (add/close/switch — hidden tabs stay mounted, so
  they keep their state) and one `surffish.tab` page per tab.
- **`surffish.tab` (Rust, `ext/surffish-nsh-native`):** a `WKWebView`
  native component, made with the app's shared `WKWebExtensionController`
  on its configuration and a compiled `WKContentRuleList` ad block on its
  user content controller. Navigation events (url/title/loading/
  canGoBack/canGoForward) flow to the frame; commands
  `load`/`back`/`forward`/`reload`/`stop` drive it.
- **`WebExtensions` (Rust module):** loads an unpacked WebExtension from a
  directory into the shared controller. The toolbar shows the required
  permissions and host patterns granted at load; AppKit prompts answer
  optional permission, URL and match-pattern requests.

## Run it

```sh
cd poc/nsh
./get-bramble.sh   # stages Bramble's Firefox build into extensions/bramble
nsh run            # an AppKit window on this machine
```

Press **Load Bramble**, then **Bramble** to perform the extension's action
for the active tab. The Rust delegate presents WebKit's native popover and
closes it when the active tab changes. The delegate also forwards
`tabs.create` and options-page requests to the TSX frame and returns the
native tab after it mounts. Extension pages use the requesting context's
WebKit configuration, including its storage. That configuration must be
chosen before `WKWebView` creation, so the NSH native component mounts an
empty AppKit container first and creates the web view when it gets its
initial URL.

**Ad block: On/Off** attaches or removes the curated native content rules
across regular tabs and reloads the current page. The list blocks known
third-party ad/tracking hosts and hides common ad slots. It uses
`WKContentRuleList` directly so network blocking and cosmetic filtering
both run inside WebKit; it does not require loading another extension.
To try both states, serve the fixture from `poc/nsh`:

```sh
python3 -m http.server 8371 --bind 127.0.0.1 --directory fixtures
```

Open `http://localhost:8371/extension-check.html`. The ad slot should appear
only with blocking off. The page also reports whether an ad-host request
completed; compare both states on the same connection, because an offline
request fails with or without the blocker. The login form does not submit.

## What this answers

1. **Can an NSH shell host the browser frame?** Yes — toolbar, tab strip,
   omnibox and per-tab web views are ordinary NSH elements; hidden tabs
   (`display: none`) keep their web views alive.
2. **Can Rust nshm drive WebKit's browser APIs?** Yes — `objc2-web-kit`
   gives `WKWebView`, `WKWebExtension*` and `WKContentRuleListStore`; the
   component is registered from the app's own `ext/` crate via
   `#[native_components(macos)]`, which the generated dev host calls.
3. **Can an extension drive the frame?** Bramble's Firefox build loads
   into a shared controller. The delegate exposes one window and its
   mounted tabs, reports tab navigation and activation, and maps popup
   requests and new tabs to the app interface.

## Live results on macOS 27.3

- Bramble 1.47.0's Firefox build opened its native toolbar popover. The
  status line reported `alarms`, `clipboardWrite`, `storage`,
  `unlimitedStorage` and `<all_urls>`; WebKit did not report `identity` or
  `idle` as requested permissions, though the manifest lists both.
- **Create your vault** opened Bramble's options page in a frame tab.
  A disposable vault and login were created, locked and unlocked. Clicking
  Bramble's in-page field icon filled both the username and password on the
  fixture through Bramble's own content script. Switching frame tabs with
  the toolbar popup open dismissed it.
- The desktop-link flow showed an AppKit prompt for `nativeMessaging`;
  the request was denied during the check. The URL and match-pattern
  prompt callbacks were not exercised live.
- With ad blocking on, the fixture's ad slot disappeared and its request to
  `pagead2.googlesyndication.com` failed. Turning it off restored the slot
  and the request completed.

## Known gaps (the PoC's edges)

- Ad blocking uses a curated subset. There is no filter subscription or
  EasyList/uBO conversion, per-site control, or persisted toggle.
- The delegate only models one window. New tabs append to the strip and
  honor the URL and active flag; requested indices, pinning, muting, and
  new windows are not implemented.
- Native messaging callbacks return an unsupported-host error. Bramble's
  desktop link needs a host bridge for `app.bramble.desktop` (including
  persistent message ports); Electron implements this separately. The NSH
  PoC also has no Touch ID/Keychain bridge or Chrome password-manager
  privacy setting integration.
- Vault storage worked within the running app; persistence across app
  relaunches was not checked. The extension still has to be loaded manually.
- No search engine: the omnibox loads addresses (bare words become
  `https://` hosts).
- One profile, persistent web data; no session persistence, settings or
  history.
- macOS only: the `ext/` crate's Apple side is `cfg`-gated; other targets
  render an empty component and the module answers "not here".

## Layout

```text
App.tsx              the frame: toolbar, tab strip, omnibox, pages
App.test.tsx         headless check (`nsh test`)
get-bramble.sh       stages Bramble into extensions/bramble
ext/surffish-nsh-native/
  src/lib.rs         the nshm: WebExtensions module, component registry
  src/macos.rs       WebKit tab, extension loader, content rules
  src/macos/extensions.rs  extension controller delegate and window/tab adapters
  adblock.json       curated WebKit content rules
fixtures/            local ad-block and login form check
extensions/          staged extensions (gitignored)
```
