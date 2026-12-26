# FishKit manual window checks

Tracking checklist for the real-window acceptance cases that headless
automation cannot close. Authoritative criteria: [`TESTS.md`](../poc/fishkit/TESTS.md);
runbook: [`COMPARE.md`](../poc/fishkit/COMPARE.md); evidence record:
[`RESULTS.md`](../poc/fishkit/RESULTS.md).

Status at `db5926e`: all automated gates pass (`bash lab.sh verify` —
22 steps including the A01–A03 blocking probe, the F15–F20 delegate
probes and the F16/F19 extension probes). **Every case below is still
manual pending — none has been run in a real window yet.**

## Setup (once per run)

- [ ] `bash lab.sh verify` from `poc/fishkit/` — record the three binary
      hashes it prints (`bash lab.sh report`).
- [ ] Disposable desktop, no personal content visible; same window size,
      display scale and background for all three apps.
- [ ] Record: macOS version/build, Mac model, display scale, reviewer.
- [ ] Optional: `bash lab.sh fixtures` in a second terminal; use the
      printed loopback URL exactly (15 min bound). Leave it running
      across relaunches so the origin stays constant.

## Launch

- [ ] **B02** — Open each app from Finder offline, quit, reopen. No
      terminal output required; nothing crashes on relaunch.

## Rendering and materials (all three hosts)

- [ ] **R01** — Frame at 1100×760, 1440×900 and a narrow window; 1×/2×
      where available. Page inset stays consistent; capture each size.
- [ ] **R02** — Same window over dark and bright backgrounds, active and
      inactive. Record which material is actually visible per mode
      (FishWindow Auto/Frost/Solid; Swift Auto/Glass/Vibrancy/Opaque).
- [ ] **R03** — Reduce Transparency on: every host must fall back to
      opaque with readable controls. Reduce Motion: no panel animation.
      Flip appearance (dark/light) with windows open.
- [ ] **R04** — Expand/collapse/resize/pin the rail, open the shelf,
      fullscreen, then resize continuously. Watch page corners, toolbar
      junction and bottom edge; capture settled and mid-transition states.
- [ ] **R05** — Traffic lights, drag by the empty toolbar band, tab order,
      right-click and middle-click on tabs, keyboard shortcuts, VoiceOver
      pass over toolbar, rail, address field and pages.

## Browser behaviour (all three hosts unless noted)

- [ ] **W01** — New tab → local A → B → back/forward/reload; second tab at
      C, third at D; reorder them in the rail (Swift hosts) or through the
      tab buttons (FishWindow); title, location and history controls track
      the active tab and the order survives switching. Quit and relaunch the
      same profile: tab order, URLs and selection restore.
- [ ] **W02** — Address-field focus and expansion, typing/IME composition
      in field and page, omnibox prefix suggestions from the profile's
      visit history, copy/paste between tabs, page text selection,
      trackpad scroll, right-click menus in the page, popover dismissal
      (FishWindow Browser → Page Details, Cmd+I) leaving no dead region.
- [ ] **W03** — New-window link (refused when the eight ordered tabs are
      full), allowed redirect, cancelled navigation, unavailable host error + Retry, denied scheme stays internal (no external prompt), bad
      certificate handling. Fixture server stopped = unavailable-host case.
      Navigate to the fixture's `/challenge`: the Basic challenge answers and the
      page commits; navigate to `/capture` and answer the camera prompt — the
      Certificate and Permission diagnostics lines count both (headless probes
      park the prompt on the TCC context).
- [ ] **W04** — Close a tab during the 3 s slow load; reopen and confirm
      the stale response does not touch the fresh page. Stop mid-load,
      then navigate elsewhere. Kill/terminate a content process if a
      safe way presents itself; note the recovery UI.
- [ ] **W05** — Visit counter on the fixture page. Switch to the
      persistent test profile (Browser menu / shelf), revisit: counter
      is independent per profile. Relaunch, reselect persistent, revisit,
      clear site data (Swift shelf button; FishWindow: close every tab →
      Browser → Clear Test Site Data), revisit: counter reset. Confirm
      each app's persistent store is separate; all apps start ephemeral.

## Native shell extras (Swift hosts only)

- [ ] Hover-reveal the rail, pin/unpin, drag the rail edge, middle-click
      close, right-click → Close Tab, Cmd+T for new tab, Cmd+D shelf.
- [ ] Diagnostics shelf shows two pages / ten KVO registrations (the
      fifth is F18's fullscreen observation), falling to zero after
      closing both; rail width and pinned state survive relaunch.
- [ ] Swift tabs show teal (Lagoon) and pink (Reef) fish icons; switch
      tabs during a load and confirm the icon lands on the right tab.

## F3 app integration (all three hosts wired)

- [ ] **A01 (app level)** — Shield off → on → off in each host with a
      fresh `/guard/` load each time; `/guard/ledger` shows candidate
      requests only when off, control always served.
- [ ] **A02 (app level)** — Except `localhost`, leave `127.0.0.1`
      protected; switch tabs, relaunch, remove the exception; settings
      persist with no cross-tab bleed.
- [ ] **A03 (app level)** — Toggle during a slow navigation, reload;
      diagnostic visible if rule compilation ever fails in-app.

## F21 ad-blocking parity

- [ ] **A04 (app level)** — YouTube: load a watch page with mid-rolls; no
      ad plays, no "ad blocker" enforcement popup, and playback starts
      without the fake-buffering stall. Repeat on `music.youtube.com` and
      a `youtube-nocookie.com` embed.
- [ ] **A05 (app level)** — Settings → Privacy → **Filter List Subscriptions**
      → Update Lists after a cold start with no `adblock-lists.txt`: the
      fetch runs automatically; delete the file, relaunch, and confirm it
      fetches again. The shield row's per-layer counts update after a fetch.
- [ ] **A06 (app level)** — Exception ledger: except two sites from the
      toolbar, confirm both rows appear in Settings → Privacy with their
      hostnames, remove one with **Remove**, relaunch, and confirm the
      removal persisted. Add a 5th exception and confirm no slot is lost.
- [ ] **A07 (app level)** — Userscripts: drop a `.user.js` with
      `@match *://*.youtube.com/*` and a `GM_setValue` call into
      `~/Library/Application Support/Surffish/userscripts`, relaunch, and
      confirm it runs on YouTube only (Settings → Privacy shows the count;
      **Userscripts → reload** re-scans without a relaunch).
- [ ] **A08 (app level)** — `$removeparam`: navigate to a URL carrying
      `utm_source=…`; the address bar and history record the cleaned URL.

## F22 tab overview

- [ ] **W10** — Open five tabs across two Spaces, press Cmd+Shift+\ (or
      Browser → Tab Overview): the grid shows every tab of the active
      Space grouped under its Space header, the page surface hides, and
      the selected tab's tile is outlined. Click a tile: the overview
      closes and that tab (and its Space) is active. Reopen, click a
      tile's ×: the tab closes and the overview stays open with the grid
      reflowed. New Tab in the header opens and keeps the overview open;
      Esc, the header ×, and a second Cmd+Shift+\ all close it; opening
      Settings or the command palette closes the overview and vice versa.

## F23 tab groups

- [ ] **W11** — Right-click a tab → Group → **New Group**: the tab leaves
      the flat list and renders under a coloured "Group 1" header in the
      sidebar. Group two more tabs into it (Group → <name>), collapse the
      header (members hide, count stays), expand it again, then move one
      tab to a second group (its colour differs). Close every member of a
      group: the header disappears. Reopen the last closed tab (Cmd+Shift+T)
      while its group still exists: it returns to the group. Quit and
      relaunch the same profile: groups, names, colours, collapse state
      and membership all restore; switch Spaces and confirm a group only
      shows the members of the active Space.

## F24 split view

- [ ] **W12** — With three tabs open, press ⌃⌘S (or Browser → Split
      View): the selected page renders left, a companion page right, with
      a hairline separator; both scroll and click independently and both
      survive a window resize and a sidebar drag. ⌃⌘S again returns to
      the single pane. Close the companion's tab: the window degrades to
      one pane, and reopening that tab restores the pair. Switch Spaces:
      the split reverts. Split a single-tab Space: the missing pair
      member opens as the companion.

## F25 reader view

- [ ] **W13** — Open an article-heavy page and press ⇧⌘R (or Browser →
      Reader View): the article reflows into one centred column with a
      readable title, images intact, in the window's light or dark
      appearance. Toggle again: the original page returns instantly with
      its scroll position. Navigate or switch tabs while reading: the
      reader closes. A page with no extractable article (a blank New Tab)
      stays in the normal pane.

## F26 save screenshot

- [ ] **W14** — Open a page and press ⇧⌘4 (or Browser → Save
      Screenshot): a `screenshot-<timestamp>.png` lands in the downloads
      folder (Settings' custom dir when set) and Finder reveals it. The
      capture shows the page's visible viewport at retina resolution.
      Two captures in the same second overwrite the first file without
      erroring.

## F27 read aloud

- [ ] **W15** — Open an article and press ⇧⌘A (or Browser → Read
      Aloud): a quiet "Reading · host · i/n" strip appears under the top
      bar and the page is spoken sentence by sentence with the accent
      selection tracking progress. The strip's × (or ⇧⌘A again) stops
      and removes it. Navigate or switch tabs mid-read: speech stops with
      the page. Starting read aloud twice in a row restarts cleanly
      instead of doubling up.

## F28 check for updates

- [ ] **W16** — Open Settings → About: the update line reads
      "Checking for updates…", then settles on "Up to date." (matching
      build) or "Update available: v…." with an **Open Release Page**
      pill (older build). The pill opens the GitHub releases page in a
      new tab. **Check Now** re-runs the check; with the network off it
      settles on "Update check failed." and retrying recovers.
- [ ] **W17** — Press ⌘N (or Browser → New Window): a second window opens
      with its own tabs. Browser-menu items and ⌘T/⌘W act on the **key**
      window — click into the first window and ⌘T opens a tab there, not
      in the newer one. Closing one window keeps the app alive with the
      other; closing the last window quits. Cmd+Q tails every open window
      (each persists its session; the last one to persist wins the shared
      session file).

## F4 owned extension (app integration)

- [ ] **X01–X04** — Load the owned fixture in each browser host, verify the
      content marker, worker round trip, action/popup/options and clean
      unload/reload in a real window. The anchored popover and its dismissal
      are part of X03.
- [ ] **X10** — F12 app surfaces: the toolbar action popover anchors and
      dismisses, "Extension options" opens the options tab cleanly, and a
      profile switch reloads the fixture with no residual markers.

## F5 real extensions (manual outcomes)

- [ ] **X05** — Bramble startup, popup, options, handshake and fill on the
      owned test form with a disposable vault. Record field match as boolean.
- [ ] **X06** — Website passkey vs extension-origin registration vs PRF;
      record OS, signing, origin and sanitized error names.
- [ ] **X07** — App-managed Touch ID key, session quick unlock and native
      messaging. F16 ports the stack and wires the Swift hosts; F19 moves
      it to ObjC so FishWindow links the same implementation. Run it via
      **X11** below in both browser families.
- [ ] **X08** — uBlock Origin Lite alone with the native shield off. Find or
      add an owned resource matched by an enabled packaged rule; otherwise
      blocking remains unverified.
- [ ] **X09** — Both real extensions, then toggle native blocking; store
      install/update remains a separate later claim.

## F13 page tools and downloads

- [ ] **W06** — Find in page (toolbar button or ⌘F; FishWindow shelf
      button): open over the page, type a query present in the fixture,
      step next/previous, watch the hit label, close. Switch to another
      tab with the bar open: the query re-runs there. Zoom −/+: the label
      tracks 50%–300%, ⌘−/⌘+ work in the Swift hosts, and the zoom
      survives relaunch per profile.
- [ ] **W07** — With the fixture server running, navigate a tab to
      `http://127.0.0.1:<port>/download`: the file lands in the temp
      `fishkit-downloads` folder and the diagnostics shelf counts it
      (in flight → done). In FishWindow, confirm the line updates on the
      next shelf open or message (the recorded deferral).
- [ ] **W08** — F18 playback and fullscreen mirrors: with the fixture
      server running, navigate a tab to `http://127.0.0.1:<port>/media` —
      the muted looping video must count under `Audio` on the Swift hosts'
      diagnostics shelf (and `Audio playing` on FishWindow's shelf, which
      refreshes on the next message like the download line). Then
      `/media?fs=1`: the page enters element fullscreen, WebKit moves the
      view into a fullscreen window, and the `Fullscreen` counters follow.
      The probe parks the fullscreen mirror headlessly (the page reports
      hidden visibility without a screen session), so the flip is this
      case.
- [ ] **W09** — Geolocation grant: navigate a tab to the fixture's `/geo`
      page — `getCurrentPosition` raises the macOS 27 geolocation delegate.
      The Swift hosts' shelf counts the grant under `Geolocation` and
      FishWindow's shelf reports `Geolocation grants`. The probe parks the
      query headlessly (the callback never resolves without a real window's
      location context), so the grant is this case.

## F16 extension parity (manual outcomes)

- [ ] **X11** — Real-window Bramble unlock (X07): launch FishKitLab (or
      FishWindow) with `FISHKIT_EXTENSION_DIR` pointing at the staged
      Bramble (re-stage with `bash lab.sh stage-extensions`; the directory
      is `poc/fishkit/extensions/bramble`), then click the extension action.
      The verdict starts `off`: with no stored session secret the body
      waits for the vault form's trusted submit and reports `enrolled`
      once the master password is sealed; the next action reports
      `unlocked` (or `rejected` for a wrong secret). FishKitLab shows the
      verdict on the diagnostics shelf's Bramble line; FishWindow shows it
      on the Page Details popover. Record which gate fired and whether the
      Touch ID quick-unlock sheet appears — the ceremony is a
      real-window-only surface. The fixture popup stays `off` (no vault
      form); confirm that too.
- [ ] **X12** — Curated shield list: the Swift hosts' diagnostics shelf
      reads `Native rules ready — 24 rules (curated v1)` and FishWindow's
      Page Details reports the rule count. The guard fixture still blocks
      with the combined list loaded (A01–A03 pin this headlessly).

## F7 menu-bar utility

- [ ] **S01** — Launch FishStatus, toggle the popover, dismiss it, relaunch
      and quit. Confirm no browser instance, JS engine or leaked status item.
      The readout lists the shared settings through the versioned store —
      including the `Settings schema` line the browser hosts stamp when the
      NSH import runs (F17).

## F6 hardening and cost

- [ ] **P01** — Five fresh launches per build; record individual samples,
      median, cold vs warm cache and first usable page.
- [ ] **P02** — Blank, 1, 5 and 20 tabs; quiet settle then idle. Record CPU,
      wakeups, footprint, live views and WebKit processes with PID method.
      The process-side half is harness-collected: `bash lab.sh cost` seeds
      the F10 session per tab count, waits for `first-usable`, samples the
      process tree with `ps` after a 2 s settle and a further 2 s idle, and
      writes `out/cost.json`. Wakeups and live views have no headless
      source (`ps wq` counts workqueue threads) and the 60 s / 5 min
      windows stay human. The F10 windowless Swift hosts were fixed in F14
      (the `TabRow` subviews), so the harness records their real process
      trees; F16–F20 changed what loads at start-up, so refresh the table
      before the milestone run. Human review of the table is still open.
- [ ] **P04** — Rail animation and page resize under load; frame-time
      distribution, refresh, missed frames and human review versus NSH.

## Recording evidence

- Captures and `checks.json` go to `poc/fishkit/out/evidence/<run-id>/`
  (one record per target/OS/hardware; format in `COMPARE.md`).
- Run `bash lab.sh report` to validate hashes and case IDs; it excludes
  stale binaries and never marks a case passed on your behalf.
- Copy the verdicts into `RESULTS.md`. A case is pass/fail/blocked/
  unsupported/manual-pending per cohort — unrun is not a pass.
