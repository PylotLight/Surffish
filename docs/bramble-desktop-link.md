# Bramble's desktop-app link in Surffish

Bramble can link its browser extension to the Bramble desktop app on the same computer so both use
one vault, fill from the desktop app's quick panel and unlock only once. The link is a Chrome
**native messaging** port: the desktop app installs a small `bramble-proxy` helper and a host
manifest named `app.bramble.desktop` for the browsers on the machine.

Electron has no `chrome.permissions.confirm` and no `chrome.runtime.connectNative`, so Surffish
bridges that API for the staged Bramble extension. No patch is applied to Bramble's own code.

## What the user sees

1. In the desktop app: **Settings → Sync → Connect a browser**, then enter the master password.
2. In Bramble's Surffish popup or options page, choose **Link** on the "Using Bramble desktop?"
   banner (or **Settings → Sync → Desktop app**). **Continue in a window** opens a real detached
   Bramble window that stays open while you switch to the desktop app; unlock-only pop-outs keep
   using the compact popup with Surffish's quick unlock.
3. When Bramble asks for its optional `nativeMessaging` permission, Surffish shows a confirmation
   dialog: **Allow Bramble to connect to the desktop app?** The answer is remembered in the
   profile; Bramble's own **Allow again** flow can revoke it.
4. The symbols shown by the extension and the desktop app are compared as usual; approval and vault
   copy stay entirely inside Bramble.

## What Surffish does

- `src/main/bramble-native-messaging.ts` verifies the request comes from a loaded Bramble extension
  page, asks for the permission and records the answer in `bramble-native-messaging.json`.
- On the first native port it finds `app.bramble.desktop.json` in the browser support directories
  the Bramble desktop app writes to (and, on Windows, the registry keys those browsers read), checks
  that the manifest names Bramble's host and one of Bramble's extensions, then spawns the proxy with
  the origin argument Chromium would pass. If there is no manifest — Bramble only writes them for
  browsers it recognises — it falls back to the proxy in Bramble's own install locations.
- The proxy and the extension exchange length-prefixed JSON. Surffish pumps the bytes and never
  parses vault data, keys or pairing material. Frames capped at 1 MiB, as in Chrome.
- The extension-side half is staged into Bramble's copied build by `bramble-poc-adapter.ts`: it
  provides `chrome.permissions` and `chrome.runtime.connectNative` and relays worker calls through
  Bramble's own runtime messaging to the offscreen page, which carries Surffish's preload bridge.
- Closing Bramble or unloading its staged build kills its proxy processes.

If Bramble is installed but its desktop app is not running, the proxy answers with Bramble's own
`{"ok":false,"error":"unavailable"}` frame and the extension shows the existing "open Bramble"
message. If no host manifest exists at all, the port disconnects with Bramble's "No such native
application app.bramble.desktop" error.

## Limits

- Only the Bramble extension and the `app.bramble.desktop` host are bridged; this is not a general
  `nativeMessaging` implementation for Web Store extensions (`extension-compat.ts` still reports the
  API as unavailable for them).
- The desktop app must be installed on this machine; installing Surffish alone does not install
  Bramble's proxy. A manifest for a recognised browser is preferred, but Surffish can use the proxy
  from Bramble's standard install locations when none was written.
- Disconnecting in Bramble closes its port; Surffish does not keep a pipe open after Bramble stops
  using it.

## Checks

- Unit: `src/shared/bramble-native-messaging.test.ts` (host manifest validation, frame coding,
  relay messages) — part of `bun run test`.
- Manual, with a real Bramble desktop app and an unpacked Bramble extension: load Bramble in
  Surffish, open **Connect a browser** in the desktop app, link from Surffish and confirm the
  permission, then check that the symbol comparison and vault copy complete.
