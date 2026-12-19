# Surffish NSH — a WebKit shell PoC

A fresh PoC (branch `poc/nsh-app`, off `main`) of the framework-replacement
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
  on its configuration and a starter `WKContentRuleList` ad block on its
  user content controller. Navigation events (url/title/loading/
  canGoBack/canGoForward) flow to the frame; commands
  `load`/`back`/`forward`/`reload`/`stop` drive it.
- **`WebExtensions` (Rust module):** loads an unpacked WebExtension from a
  directory into the shared controller, granting its declared permissions —
  Bramble included.

## Run it

```sh
cd poc/nsh
./get-bramble.sh   # stages Bramble's Firefox build into extensions/bramble
nsh run            # an AppKit window on this machine
```

In the app: browse, then press **Load Bramble** — the status line reports
the extension WebKit loaded.

## What this answers

1. **Can an NSH shell host the browser frame?** Yes — toolbar, tab strip,
   omnibox and per-tab web views are ordinary NSH elements; hidden tabs
   (`display: none`) keep their web views alive.
2. **Can Rust nshm drive WebKit's browser APIs?** Yes — `objc2-web-kit`
   gives `WKWebView`, `WKWebExtension*` and `WKContentRuleListStore`; the
   component is registered from the app's own `ext/` crate via
   `#[native_components(macos)]`, which the generated dev host calls.
3. **Do Web Extensions load?** Bramble's Firefox build loads from a
   directory into a `WKWebExtensionController` shared by every tab.

## Known gaps (the PoC's edges)

- Ad blocking is the mechanism, not coverage: an 11-rule starter list
  (Electron runs the ten-list Ghostery engine). The real pipeline — uBO
  lists converted to stacked content rule lists — is next.
- No extension UI yet: no controller delegate, so Bramble's action popup,
  permission prompts and native messaging don't open; a successful load is
  the proof here.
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
  src/macos.rs       WebKit: tabs, extensions, content rules
extensions/          staged extensions (gitignored)
```
