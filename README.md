<div align="center">

<img src="poc/fishkit/resources/icons/surffish-256.png" width="96" alt="Surffish icon">

# Surffish

**Surf without the noise.**

Tabs in a glass sidebar, uBlock Origin's filter lists built in, and a SOCKS5 switch for when you're on someone else's network.

[![Latest release](https://img.shields.io/github/v/release/PylotLight/Surffish?style=flat-square&label=release)](https://github.com/PylotLight/Surffish/releases/latest)
[![Platform](https://img.shields.io/badge/platform-macOS%2026%2B%20%C2%B7%20Apple%20silicon-111?style=flat-square&logo=apple)](#install)
[![License: MIT](https://img.shields.io/github/license/PylotLight/Surffish?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/PylotLight/Surffish/ci.yml?branch=main&style=flat-square&label=ci)](https://github.com/PylotLight/Surffish/actions/workflows/ci.yml)
[![Native Blood + WebKit](https://img.shields.io/badge/native-Blood%20%2B%20WebKit-47848F?style=flat-square)](#why-blood)
[![Bun](https://img.shields.io/badge/built%20with-Bun-000?style=flat-square&logo=bun)](https://bun.sh/)

[![Download for macOS](<https://img.shields.io/badge/Download-macOS%20(Apple%20silicon)-0A84FF?style=for-the-badge&logo=apple&logoColor=white>)](https://github.com/PylotLight/Surffish/releases/latest)
[![Install with Homebrew](https://img.shields.io/badge/Install-Homebrew-FBB040?style=for-the-badge&logo=homebrew&logoColor=black)](#install)

[Quick start](#quick-start) · [Features](#what-it-does) · [Screenshots](#screenshots) · [Install](#install) · [Privacy](#privacy) · [FAQ](#faq) · [Development](#development)

<br>

<img src="docs/assets/hero.webp" alt="Surffish New Tab page with a landscape photo, the glass tab sidebar open over it listing GitHub, Linear, Apple and Hacker News tabs" width="100%">

<sub>The New Tab page, with the tab sidebar card slid out over it.</sub>

</div>

<br>

Surffish is a native macOS browser — [Blood](https://github.com/pylotlight/blood) UI on Metal, WebKit for pages — built around a glass sidebar and as many windows as you like (⌘N). Tabs, pinned sites and tab groups live in a glass card on the left that slides in from the edge, or stays put if you pin it, and background tabs sleep until you need them.

The things you'd normally add with extensions are already there: ad and tracker blocking from uBlock Origin's own lists, a reading list, notes, and an omnibox that suggests from your own tabs, bookmarks and history. WebKit extensions still install when you want one, and Bramble's password manager is integrated with a PIN and Touch ID quick unlock.

It's also a quick way to browse through an SSH tunnel. Point it at a local SOCKS5 port, route only the sites you choose, and turn on a kill switch so nothing slips out direct if the tunnel drops.

## Quick start

```bash
brew tap pylotlight/tap
brew install --cask surffish
```

Or grab `Surffish-<version>-mac-arm64.zip` from the [latest release](https://github.com/PylotLight/Surffish/releases/latest), unzip it and drag **Surffish.app** to Applications.

Or just run it, no install: `npx @pylotlight/surffish` (or `bunx @pylotlight/surffish`). See [Run with bunx / npx](#run-with-bunx--npx).

Surffish isn't signed or notarized yet, so the first launch needs one extra step. See [macOS says the app is damaged](#faq).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/assets/palette.webp" alt="Command palette open over the page, listing New Tab, Private Tab, quick searches and Settings"><br><b>Command palette.</b> Quick actions over whatever you're reading; the address field above searches or jumps to a URL.</td>
    <td width="50%"><img src="docs/assets/overview.webp" alt="Tab overview showing every open tab as a card with its favicon and host"><br><b>Tab overview.</b> Every open tab as a card — favicon, host, close button — instead of a rail of slivers.</td>
  </tr>
  <tr>
    <td><img src="docs/assets/split.webp" alt="Split view with the Surffish GitHub repository in one pane and the New Tab page in the other"><br><b>Split view.</b> Two tabs side by side in one window; the companion pane keeps its own place and out of the memory saver.</td>
    <td><img src="docs/assets/settings-proxy.webp" alt="Settings Connection section with the shared SOCKS5 port, SSH host alias, fallback and kill switch options"><br><b>Settings → Connection.</b> One shared SOCKS5 port for Surffish and other local apps, per-site network rules, and a kill switch.</td>
  </tr>
</table>

## What it does

| Feature                            | What you get                                                                                                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Sidebar tabs**                   | Vertical tabs in a glass card that reveals from the window edge. Pin it open, drag its edge to resize, and collapse it to an icon rail with your pins on top.                                                                                    |
| **Pinned sites & quick links**     | Pin the sites you live in to the rail or the New Tab page; reorder by dragging.                                                                                                                                                                  |
| **Tab overview & groups**          | ⌘⇧\ opens every tab as a card with its favicon and host; groups keep related tabs together with a colour and a collapse.                                                                                                                         |
| **Split view**                     | ⌃⌘S pairs the current tab with another in side-by-side panes; the companion keeps its scroll position and is protected from the memory saver while the split is open.                                                                            |
| **Command palette**                | Commands, open tabs and search keywords (`yt lofi`, or a bang anywhere: `lofi !yt`) in one place.                                                                                                                                                |
| **Glance**                         | Shift-click a link to open it in a floating sheet over the current tab. Keep it as a real tab without reloading.                                                                                                                                 |
| **Reader & read aloud**            | Reader view strips a page to its article text; read aloud speaks it sentence by sentence with progress and a stop control.                                                                                                                       |
| **Ad and tracker blocking**        | uBlock Origin's default lists plus EasyList, EasyPrivacy, Peter Lowe's list and URLhaus, with cosmetic and scriptlet rules, YouTube no-ad playback, `$removeparam` link cleanup, userscripts, and 8-hourly list refreshes. Turn it off per site. |
| **SOCKS5 proxy**                   | Route all traffic through a local SOCKS5 port (an `ssh -D` tunnel, for example). LAN addresses go direct by default.                                                                                                                             |
| **Per-site routing & kill switch** | Send specific sites through other proxies or Direct. The kill switch blocks proxied traffic if the proxy stops answering.                                                                                                                        |
| **Private tabs & windows**         | An in-memory session that never writes history or the saved session.                                                                                                                                                                             |
| **Multiple windows**               | ⌘N opens another window with its own tabs; one window's animation never stalls another's frame pacing.                                                                                                                                           |
| **History**                        | Local history with search, plus a Back/Forward menu for jumping several pages.                                                                                                                                                                   |
| **Bookmarks & reading list**       | A bookmarks manager and a reading list separate from bookmarks, with an unread count.                                                                                                                                                            |
| **Notes**                          | Scratch notes that live with your profile, searchable from the palette.                                                                                                                                                                          |
| **Downloads**                      | Pause, resume, open and reveal downloads from a toolbar popover.                                                                                                                                                                                 |
| **Spaces**                         | Separate sets of tabs, each with its own cookies and proxy. Off by default.                                                                                                                                                                      |
| **Extensions**                     | WebKit extensions from the Web Store or a folder; extensions with an action get a toolbar button.                                                                                                                                                |
| **Bramble password manager**       | Built-in integration with the Bramble extension, with a Surffish PIN (and Touch ID) quick unlock so you don't retype the master password.                                                                                                        |
| **Updates**                        | Checks the GitHub releases feed and tells you when a new version is out.                                                                                                                                                                         |
| **The usual**                      | Find in page, per-site zoom, HTTPS-only mode, copy clean link (tracking parameters stripped), reopen closed tab, default-browser registration, tab sleep & archive, page screenshots to Downloads (⌘⇧4).                                         |

Shortcuts are the macOS ones.

## Install

Surffish ships as an Apple silicon zip on [GitHub Releases](https://github.com/PylotLight/Surffish/releases), and its Homebrew cask lives in the shared [PylotLight tap](https://github.com/PylotLight/homebrew-tap) (`pylotlight/tap`, also home to other apps). It needs macOS 26 or newer on an M-series Mac.

**Homebrew** (recommended, updates with `brew upgrade`):

```bash
brew tap pylotlight/tap
brew install --cask surffish
```

**Manual:** download `Surffish-<version>-mac-arm64.zip` from the [latest release](https://github.com/PylotLight/Surffish/releases/latest), unzip, and move **Surffish.app** to `/Applications`.

There are no Intel Mac, Windows or Linux builds. The app runs from source on Linux for development and CI.

### Run with bunx / npx

```bash
npx @pylotlight/surffish        # or: bunx @pylotlight/surffish
```

The [`@pylotlight/surffish`](https://www.npmjs.com/package/@pylotlight/surffish) package is a tiny launcher (no dependencies). The first run downloads the release zip from GitHub Releases (about 120 MB) with a progress bar, checks its SHA-256 against the one recorded when the package was published, unpacks it with `ditto` into `~/.cache/surffish/<version>` and opens it. Later runs open the cached copy straight away, offline too.

- The npm `latest` dist-tag is still the archived Electron app; `npx @pylotlight/surffish@next` runs the newest native Blood prerelease. The Homebrew cask tracks the newest GitHub release, prereleases included.
- `--latest` runs the newest GitHub release instead, `--path` prints the cached `.app` path, `--clear-cache` frees the space, `--help` lists the rest. Anything else (a URL, say) is passed to the app.
- `npm i -g @pylotlight/surffish` gives you a `surffish` command.
- The cache respects `XDG_CACHE_HOME`. Homebrew is still the better choice if you want `/Applications` and `brew upgrade`.
- `bunx @pylotlight/surffish --uninstall` removes the cached app and prints what else is left (your profile, caches, keychain item); `--uninstall --all` deletes those too, after asking.

Same platform limits as above: Apple silicon Macs only. On other systems the launcher says so and exits. More in [packages/cli/README.md](packages/cli/README.md).

## Privacy

- **Your data stays on your Mac.** History, the open-tabs session, bookmarks, the reading list, notes and preferences live as small JSON files (`history.json`, `library.json`, `settings.json`, …) in your profile folder. There's no account and no sync service.
- **Address bar suggestions are local.** They come from your own tabs, bookmarks and history, not from a remote suggestion service. Typed searches go to the search engine you pick.
- **Network calls Surffish makes on its own:** filter list updates (from uBlock Origin's asset server and the list publishers, at startup when stale and then every 8 hours), New Tab photos, and the GitHub releases feed for update checks.
- **The proxy is a tunnel, not anonymity.** SOCKS5 support routes traffic through an endpoint you control. It's not an audited anonymity tool. WebRTC is kept from leaking your real IP while the proxy is on.

## FAQ

<details>
<summary><b>macOS says Surffish "is damaged and can't be opened"</b></summary>

<br>

Surffish is unsigned and not notarized, so Gatekeeper blocks a downloaded copy. First make sure it came from the [official releases](https://github.com/PylotLight/Surffish/releases). Then clear the quarantine flag and open it again:

```bash
xattr -cr /Applications/Surffish.app
```

You can also Control-click the app and choose **Open** on first launch. Clearing quarantine skips Gatekeeper's download check, so only do it for a copy you trust. Homebrew no longer has a `--no-quarantine` option, so the same step applies to Cask installs.

</details>

<details>
<summary><b>How do I browse through an SSH tunnel?</b></summary>

<br>

Surffish can start an SSH tunnel for you. In **Settings → Connection** (its own settings tab), under **SOCKS5 proxy**, enter a host alias from `~/.ssh/config` (or `user@host`), choose a free **Shared SOCKS5 port**, and Save. Surffish and other local apps use `127.0.0.1:<port>`; the SSH-side port is selected automatically and is not exposed as a second setting.

**SSH client** picks what runs the tunnel. **Built-in** (default) runs inside Surffish and reads `IdentityFile`, `IdentityAgent`, `User`, `Port` and `known_hosts` from your SSH config. **System OpenSSH** runs your OS `ssh` (`/usr/bin/ssh` on macOS) with `ssh -N -D`, so everything OpenSSH supports works: `ProxyJump`/jump hosts, `ProxyCommand` (cloudflared, AWS SSM, gcloud), `Match exec`, certificates and security keys (FIDO/YubiKey). Pick it when the built-in client can't reach a host your terminal can. Set `SURFFISH_SSH_DEBUG=1` to log either client's connection trace.

To use an SSH tunnel you already started yourself, open a dynamic forward in a terminal and leave it running:

```bash
ssh -N -D 127.0.0.1:1080 user@your-ssh-host
```

Then go to **Settings → Connection → SOCKS5 proxy**, leave the SSH host field blank, set the host and port (`127.0.0.1` and `1080` by default), and turn the switch on. The browser and other apps can use that same existing SOCKS5 endpoint directly; Surffish does not open a second fixed port in this mode. **Test port** only checks that something is listening; it doesn't test the SOCKS handshake or the SSH destination.

To send only some sites through the tunnel, leave the main switch off and add **Network rules** instead, or open the **This site** panel on a page and pick a route. Turn on **Kill switch** if a proxied site should fail closed when the tunnel drops.

</details>

<details>
<summary><b>Do Chrome extensions work?</b></summary>

<br>

Many do. Surffish loads extensions through WebKit's extension controller (`WKWebExtensionController`), so unpacked or store extensions with an action get a toolbar button and the usual content-script and background behaviour. Extensions that rely on Chrome-only APIs, or on Chrome's sign-in, may not work.

</details>

<details>
<summary><b>Where is my data stored?</b></summary>

<br>

In `~/Library/Application Support/Surffish`. One small JSON document per feature (`history.json`, `library.json`, `settings.json`, …), plus the installed extensions and the New Tab photo cache. Delete the folder to reset Surffish completely. Dev builds use a separate `Surffish-Dev` folder, so they can run alongside the installed app.

</details>

<details id="why-blood">
<summary><b>Why Blood and WebKit, not Electron or a Chromium fork?</b></summary>

<br>

The first Surffish (v0.2.7) was an Electron app, and it served as the feature reservoir: every feature below was designed and tested there first. That archive lives on the [`electron-archive`](https://github.com/PylotLight/Surffish/tree/electron-archive) branch. The current app rebuilds it natively — Blood UI on Metal for the chrome (Blood 0.0.23), WebKit for pages — which keeps the binary small, the feel native and the whole app readable in one place. The trade-off is a WebKit engine instead of Blink: a few Chrome-only extension APIs aren't available.

</details>

## Documentation

- [Development](docs/development.md): setup, the Blood build and verify loops, releasing
- [Profile storage](docs/storage.md): the profile folder and its per-feature JSON documents
- [Bramble quick unlock](docs/bramble-quick-unlock.md): how the PIN and Touch ID unlock works
- [Troubleshooting](docs/troubleshooting.md)
- [Releasing](docs/releasing.md) and [release notes](docs/releases/)
- [Third-party assets](docs/third-party-assets.md)
- [FishKit manual checks](docs/fishkit-manual-checklist.md): the real-window acceptance checklist

## Development

You need [Bun](https://bun.sh/) (version pinned in `.bun-version`).

```bash
git clone https://github.com/PylotLight/Surffish.git
cd Surffish
bun install
bun run fishkit:build && open poc/fishkit/out/Surffish.app
```

`bun run fishkit:fast` is the windowless inner loop (Blood tests plus the headless probes), `bun run fishkit:verify` the full verification, `bun run test` and `bun run typecheck` the repo-side checks, and `bun run dist:mac` the signed release bundle. More in [docs/development.md](docs/development.md).

## Contributing

Issues and PRs are welcome. Keep PRs to one change, and include a smoke test or screenshot for UI changes. CI runs on self-hosted runners and doesn't run for pull requests from forks, so a maintainer will run it for you.

## License

[MIT](LICENSE). Third-party assets (the Bramble icon, New Tab photos) carry their own licenses, listed in [docs/third-party-assets.md](docs/third-party-assets.md).

<br>

<div align="center">
<sub>If Surffish makes your browsing a bit quieter, a ⭐ helps other people find it.</sub>
</div>
