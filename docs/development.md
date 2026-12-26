# Development and technical notes

This page collects setup and implementation details for contributors. Feature behavior lives in the code and its tests; this page covers setup, testing and the non-obvious bits.

## Local development

Use Bun from the repository root. The app is the Blood-native build in `poc/fishkit/`:

```bash
bun install
bun run fishkit:bootstrap   # once per machine: Blood compiler, keychain items
bun run fishkit:build       # builds poc/fishkit/out/Surffish.app
open poc/fishkit/out/Surffish.app
```

The inner loops:

- `bun run fishkit:fast` — windowless: incremental builds, Blood tests, the headless probes and the app build. No GUI windows, so it never steals focus.
- `bun run fishkit:verify` — the full gate: doctor, prebuild, Blood tests, all headless probes, the four app builds, then audit/budget/report. This is what CI runs (and what a PR must pass).
- `bun run typecheck`, `bun run test`, `bun run test:release`, `bun run test:cli` — the repo-side checks (release tooling, the npx launcher, scripts).
- `bun run format` / `bun run format:check` — Bun's formatter; `bun lint` is Bun's built-in linter (needs the Bun canary).

## Architecture

Surffish is a native macOS app: [Blood](https://github.com/pylotlight/blood) UI on Metal for the chrome (Blood 0.0.23, pinned by `lab.sh bootstrap`), WebKit (`WKWebView`) for pages, compiled to one Apple-silicon binary by `poc/fishkit/lab.sh` (`bun run dist:mac` signs and zips it).

- `poc/fishkit/kit/core` — the browser's brain as pure Blood logic: tabs, history, downloads, library (bookmarks, pins, reading list), notes, omnibox, proxy, adblock, bramble, settings and the profile store (one JSON document per feature). Everything here is covered by `blood test`.
- `poc/fishkit/kit/ui` — the reusable Liquid Glass shell: `shell.blood` owns the sidebar/rail state (pin, hover-peek hysteresis, the width animation) and `chrome.blood` / `components.blood` the rows, buttons and materials.
- `poc/fishkit/window/main.blood` — the Surffish window: it wires the shell to the core, hosts the WebKit page views, the New Tab page and the settings panel.
- `poc/fishkit/window/PageHost.m` — the native WebKit page host behind the views.

The browser page keeps full-window bounds when the glass sidebar is open; the sidebar is a native overlay with a width-controlled hit-test region, and its open/close motion is a single width animation shared by the rail, the panel and the page edge.

## Browser engine and integrations

Pages run in WebKit, so extensions load through WebKit's extension controller (`WKWebExtensionController`) rather than Chrome's: extensions with an action get a toolbar button, but Chrome-only APIs aren't available. Bramble is a tested integration for its existing password-fill flow, not a general extension store. Its custom-RP-ID passkey flow has additional runtime, relying-party, and host-permission requirements. Native macOS Touch ID for arbitrary website passkeys requires Apple's managed browser credential entitlement, app signing, and review; it is separate from an extension's own vault unlock.

Network filtering uses uBlock Origin filter lists (`kit/core/adblock.blood`): network and cosmetic rules compile to native `WKContentRuleList`s, while the subsets WebKit cannot express compile alongside them — `##+js(...)` scriptlets into an injected page-JS bundle, `$removeparam=` into navigation URL cleanup, and `#$#` style injection into either native hide rules or an injected `<style>`. The YouTube scriptlet stamps `isInlinePlaybackNoAd` onto player requests (no ad payload, no fake-buffering backoff) and survives YouTube's global-locking script. Userscripts (`.user.js` with `@match`/`@exclude`/`@run-at` and a `GM_*` localStorage shim) load from the profile's `userscripts` folder, filter lists auto-refresh when stale and every 8 hours, and per-site exceptions are a variable-length list. A dedicated persistent session can use an optional local SOCKS5 proxy (`kit/core/proxy.blood`); it affects this browser session only, and the saved proxy choice is off for fresh profiles. Surffish is not an audited privacy browser and does not promise DNS or WebRTC leak protection.

## Tests

`bun run fishkit:verify` fans out the headless probes (swift reducer, fixtures, blocking, extensions, host extensions, window extensions, js, stores, session, downloads, diagnostics, bramble, settings) plus four app builds (`control`, `build`, `window`, `status`) in parallel, then audits the bundle. Real-window acceptance cases that headless automation cannot close are tracked in [fishkit-manual-checklist.md](fishkit-manual-checklist.md), against `poc/fishkit/TESTS.md`, `COMPARE.md` and `RESULTS.md`.

The archived Electron app, its `test:electron-*` smokes and its Linux CI live on the `electron-archive` branch; they are the feature reservoir the Blood build catches up to.

The README screenshots are reproducible: `scripts/capture-readme-assets.sh` seeds an isolated profile, launches a private renamed copy of the built app (so a running Surffish instance cannot be captured by mistake), waits for the restore-time favicon prefetch, drives each window state through the Browser menu plus one coordinate click for the settings sidebar, and re-encodes the captures to `docs/assets/*.webp` with `cwebp` (ImageIO on current macOS reads webp but ships no writer).

## Further technical references

- [Profile storage](storage.md): the profile folder and its per-feature JSON documents
- [macOS builds and releases](releasing.md)
- [Troubleshooting](troubleshooting.md)
- [Third-party assets and licenses](third-party-assets.md)
- [FishKit manual checks](fishkit-manual-checklist.md)

## Formatting

Use Bun 1.4.4 or newer. Run `bun run format` to format tracked project files and `bun run format:check` to verify formatting.
