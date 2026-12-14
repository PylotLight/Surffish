# Troubleshooting

## The proxy is on but pages do not load

If **SSH host alias** is set in **Settings → Connection → SOCKS5 proxy**, choose a free **Shared SOCKS5 port**. Surffish and other apps use `127.0.0.1:<port>`; the SSH-side port is selected automatically and stays internal. If the chosen port is already in use, choose another free port. Check that the alias exists in `~/.ssh/config` (or use `user@host`) and that its host key has been accepted.

If `ssh <alias>` works in Terminal but the tunnel doesn't, the host probably needs something the built-in client doesn't read (`ProxyJump`, `ProxyCommand`, `Match exec`, certificates or a security key). Switch **SSH client** to **System OpenSSH** in **Settings → Connection** and Save. Launch Surffish with `SURFFISH_SSH_DEBUG=1` to log the connection trace (system OpenSSH runs with `-v`).

A dropped session recovers on its own. When the Mac wakes or the network changes, Surffish rebuilds the tunnel immediately, and a session that fails at the network layer (connection reset, timeout, unreachable host, agent not ready yet) is retried with a backoff of up to 30 seconds while **Settings → Connection** shows **Reconnecting to SSH server…**. A refused key or a changed host key is not retried, because only a settings fix clears it.

If you manage the SSH tunnel yourself, start a local SOCKS5 endpoint such as:

```bash
ssh -N -D 127.0.0.1:1080 user@your-ssh-host
```

Leave **SSH host alias** blank and set the host and port to that endpoint. Surffish and other apps can use the same SOCKS5 service directly; Surffish does not reserve a second local port.

Make sure the SSH dynamic-forwarding command is still running on the same computer, then enter its host and port in **SOCKS5 proxy** settings with the SSH alias left blank. **Test port** checks only whether a TCP service is listening; it does not test the SOCKS handshake or SSH destination. Turn the **SOCKS5 proxy** switch off to test a direct connection.

If some sites fail through the tunnel with `ERR_SSL_PROTOCOL_ERROR` (the TLS handshake dies immediately) while loading fine direct, the SSH host's DNS resolver is the usual cause: SOCKS normally resolves names remotely, and a filtering or split-horizon resolver at the SSH host can answer with a sinkhole or wrong address whose TLS answer is an alert. Surffish's shared listener resolves domain CONNECTs locally before forwarding (falling back to the verbatim name when local resolution fails), which sidesteps the SSH host's resolver. To confirm on the command line: `curl --socks5-hostname 127.0.0.1:<port> https://<site>` resolves at the SSH host, while `curl --socks5 127.0.0.1:<port> …` resolves locally first. **Route Direct** on the load-error page remains the per-site bypass when neither path works.

## Address bar does not open the expected page

Press Enter after typing. Domain-like hosts are opened as URLs; ordinary text is sent to the selected search engine. Local files open too, as `file:///…` URLs or typed absolute paths (`/Users/me/page.html`, `C:\docs\a.pdf`), along with `view-source:` and `about:blank`; app links such as `mailto:`, `tel:` and `magnet:` open in the app the OS chose for them. Script (`javascript:`), `data:`, `blob:` and browser-internal (`chrome:`, other browsers' `edge:`) addresses are refused. `localhost` and loopback IP addresses use HTTP automatically. A web page still cannot link to a `file:` address — only a local page can — and a site needs its **Open external apps** site switch for app schemes beyond mail/phone links.

## Ads still appear or a page request fails

Filtering blocks matching requests and applies uBO cosmetic and scriptlet rules; the per-site switch turns it off for one site. Surffish allows `googlevideo.com` delivery hosts so YouTube playback is not interrupted; ads delivered through those shared hosts may remain. Use the **Network** inspector to review requests and Electron's native Web inspector for Chromium page/runtime investigation. The filtering engine refreshes its lists at startup when the cache is stale, then every 8 hours.

## A download is interrupted, canceled, or missing

Open **Downloads** from the toolbar. A resumable interrupted item offers **Resume**; an item that cannot be resumed after a browser restart remains in history as failed and must be downloaded again from its source. **Open** acts only after you click it, and **Show in folder** reveals an available file. **Remove** clears history metadata only and never deletes the saved file. If a completed file has been moved or deleted outside Surffish, its history entry can remain but Open/Show in folder are unavailable.

## A pinned-site icon is blank

Surffish first uses the site's declared favicon as reported by Chromium, then tries the site's own `/favicon.ico` without a referrer. Some sites use a different icon URL or provide no loadable icon; in that case the icon falls back to the site's initial. Pinning and navigation still work.

## Garbage characters after exiting development (`^[[?62;22c`, `^[[9;1R`, etc.)

Electron probes terminal capabilities at startup. `bun run dev` runs through `scripts/dev.ts`, which drains leftover terminal reply bytes on shutdown. If the app is killed from another terminal, run `reset` in the affected terminal. `bun run dev:bare` skips the cleanup wrapper.

## `bun run dev` fails with `Error: spawn ENOEXEC`

The `electron` npm package ships without its binary, and Bun does not run install scripts automatically. Recover with:

```bash
rm -rf node_modules/electron/dist
bun install
```

## Preload changes do not take effect

Restart development after changing `src/preload/index.ts`. The preload bridge is part of the Electron build, and its methods must match the IPC handlers in `src/main/ipc.ts`.
