# Profile storage

Surffish keeps its profile in `~/Library/Application Support/Surffish` (dev builds use `Surffish Dev`, so they can run alongside the installed app). There is no account and no sync service; delete the folder to reset Surffish completely.

Storage is files-first: one small JSON document per feature, written by the pure Blood logic in `poc/fishkit/kit/core` and the native page host (`poc/fishkit/window/PageHost.m`):

| File               | What it holds                                                                      |
| ------------------ | ---------------------------------------------------------------------------------- |
| `history.json`     | Visit history (url, title, timestamps), read by the omnibox and the history panel. |
| `library.json`     | Bookmarks, pinned sites and quick links, and the reading list.                     |
| `notes.json`       | The notes shelf.                                                                   |
| `settings.json`    | Settings: engine, proxy choice, shield rules, spaces, dev flags.                   |
| `proxy.json`       | The saved SOCKS5 / network-rule choice.                                            |
| `storage.json`     | Per-site storage, permissions and the like.                                        |
| `newtab-pins.json` | New Tab page pins.                                                                 |

Plus non-JSON leftovers of the feature set: `ssh-proxy.log` (the SSH tunnel's connection trace), `Extensions/` (installed extensions, scanned at launch) and the New Tab photo cache.

The archived Electron app kept the same data in one SQLite database (`surffish.db`, with `-wal`/`-shm` and an oplog for a future sync service); that schema lives on the `electron-archive` branch with its store code. The Blood build is files-first today: each document is small enough to inspect by hand, and every writer is a tested pure function.
