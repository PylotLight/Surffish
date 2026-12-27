# Agent notes for Surffish

Native macOS desktop browser built on Blood UI, Metal, and WebKit (`poc/fishkit/`). Main is Blood-only: no Electron toolchain in-tree. The archived Electron v0.2.7 app, its smokes and its CI live on the `electron-archive` branch.

- Before opening a PR: `bun run fishkit:verify` (`bash poc/fishkit/lab.sh verify`), `bun run test`, `bun run test:release`, `bun run test:cli`, and `SURFFISH_ADHOC_SIGN=1 bun run dist:mac` must pass on Apple silicon macOS.
- To see the app: `bun run fishkit:build` then `open poc/fishkit/out/Surffish.app` (the windowless inner loop is `bun run fishkit:fast`).
- The brew/cask live build (`~/Applications/Surffish.app`, window "Surffish") is production: don't quit, relaunch or rebuild over it during dev sessions. The dev surface is `poc/fishkit/out/Surffish.app` (window "Surffish (Dev)"), which keeps its own profile dir; the live build only moves at release.
- Pure Blood logic goes in `poc/fishkit/kit/core` or `poc/fishkit/core` with `blood test` coverage; release/tooling helpers stay dependency-free under Bun.
- Never cut a release (`bun run release`) without the maintainer's approval.
- Always push to the remote after committing (unless the user says otherwise). For this PylotLight repo, push with plain `git` — the `~/.local/bin/git` wrapper tunnels the remote through the SOCKS5 forwarder; don't prefix env vars.

## Release notes

`docs/releases/vX.Y.Z.md` is published as the GitHub release body. Follow the **Release notes** section of [docs/releasing.md](docs/releasing.md#release-notes), start from [docs/releases/TEMPLATE.md](docs/releases/TEMPLATE.md), and match [docs/releases/v0.1.5.md](docs/releases/v0.1.5.md). In short: neutral third person, no "you"/"we", no jokes; sections New / Fixed / Data and storage / Performance / CI / Packaging (omit empty); one-line intro; bold feature names; PR numbers in parens; user-facing first, CI terse last.
