# Overnight queue report — 2026-12-26 (final)

Final report for the Surffish overnight queue (scheduled every 10 minutes, one worker at a
time). First written 10:45 AEDT because an orchestrator turn lost its T3 bridge mid-run —
see [Orchestrator note](#orchestrator-note); updated on later wakes. **All five stages are
done, every worker thread is settled, and the queue task is disabled.** Repository state at
the 13:43 AEDT wake: `main` clean and level with `origin/main`, HEAD `25ca54ba`.

## Current project status — final (13:43 AEDT)

**Queue: all five stages closed, every worker thread settled, queue task disabled.**

| Stage                                         | Thread     | State                                                                                   |
| --------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| 1. Sidebar S-curve → lab sweep → stack review | `17fb381d` | ✅ settled — final `fishkit:verify` exit 0; six lab files on Blood; stack review closed |
| 2. Settings / NSH removal                     | `1aac9423` | ✅ settled — NSH excised; Swift lab island stripped; orphan dir removed                 |
| 3. Adblock — F21 parity                       | `98d9a2f4` | ✅ settled — `df2edfb2`; 103/103 Blood tests, all gates green                           |
| 4. Blood dep update 0.0.23                    | `f051787e` | ✅ settled — `406fb81a`; full gate set green; beta.7 dist built                         |
| 5. Missing-features loop                      | `19df00bf` | ✅ done — eight iterations landed; closing summary 13:33 AEDT; thread settled           |

**What stage 5's loop has landed** (run ordinal 2, 10:57–13:33 AEDT): tab overview
(`776b24fa`), tab groups (`edafdd37`), split view (`af89dca5`), reader view (`f7804bca`),
save screenshot (`4d96bc8c`), read aloud (`3892a4af`), check for updates (`91f75568`),
multi-window (`25ca54ba`); plus the earlier review deliverable — `rewrite-comparison.md`
restored (`b1ec7ef..b35259e`) with probe-harness fixes. Final gate: `lab.sh verify`
118/118 Blood tests + 13 probes, 4 signed builds, audit + budget — zero failures;
`dist:mac` built; everything committed and pushed.

**Remaining for the next cycle** (from stage 5's closing summary): mini windows,
per-tab volume, browser import, dev tools, frame-time harness, notarisation.

**Backlog:** Inkfish, Blobfish, Rowfish rewrites into Blood (below).

**Repo:** `main` level with `origin/main`, tree clean, HEAD `25ca54ba`.
**Queue task:** "Surffish overnight queue" — disabled on the 13:43 AEDT wake.

## Stage results

### 1. Sidebar animation — done

The smooth S-curve work completed before the queue reached it (stage 1 is wait-only):

- `c62c1dde` — open/close on a smooth S-curve instead of a front-loaded ease-out.
- `5e9997e2` — cover, don't reflow, the tab rows while the card's width moves.

Thread `17fb381d` finished on its 9th run; no further orchestration needed.

After the queue started, the thread continued into a user-driven lab sweep and stack
review, closing on its 12th run: all six Foundation-only lab files migrated to Blood
(downloads ledger `81623234`, history records `3b893843`, session record `e43761c0`,
settings coercion `a090c9f2`, navigation policy `792ea880`, perf line `dcb974d7` —
"the backlog is empty"), the lab shield surface onto Blood (`a0aa304b`), PageHost
persistence converged (Blood is the single writer of `history.json` / `library.json`),
stack-review outcomes recorded (`3940f755`) and the audit taught about the
Blood-backed shield object (`158d0216`). Final `fishkit:verify` exit 0; everything
committed and pushed; thread settled.

### 2. Settings cleanup — done

The cleanup instruction went out on an earlier wake and its run completed with a summary:

- (a) The uncommitted 5-file diff was already on `main` and `origin/main` when the
  instruction landed, so the gates were re-run instead: `lab.sh test` exit 0 (99 Blood
  tests, Swift reducer checks) and `bun run typecheck` clean.
- (b) NSH stripped from the Swift lab island in `d8b0f833` (−229/+10 across
  `lab/Settings.swift` — `importNSH` and the whole `FishNSHStore` journal reader deleted —
  `lab/main.swift`, `tests/SettingsProbe.swift`). Related Blood-side removal: `382d36a8`.
- (c) The orphaned NSH frame dir was handled; `com.example.nshspike` was flagged as a
  separate old spike and deliberately left untouched.
- (d) Re-verified green, committed and pushed (`382d36a8..d8b0f833`).

Settled at 10:41 AEDT on the following wake.

### 3. Adblock implementation — done

`df2edfb2` — **feat(fishkit): F21 ad-blocking parity pass** (04:14), closing the gaps
WebKit allows without Chromium's network stack:

- Shield scriptlet v2: YouTube bundle stamps `isInlinePlaybackNoAd` onto outbound player
  bodies via a JSON.stringify hook and an Object.assign proxy (locker-proof against
  YouTube's bc-def freeze), cosmetic sweep scoped inside `<ytd-app>`,
  youtube-nocookie.com embeds gated.
- Curated list gains two ignore-previous-rules unblocks (doubleclick DCLKSTAT probe,
  googleads biscotti XHR); 23 rules pinned by the combined-compile probe.
- Bounded filter subsets compile alongside WKContentRuleList: `##+js(...)` scriptlets into
  a page-JS bundle, `$removeparam=` into native FishNavRuleEngine navigation cleanup,
  `#$#` into native hide rules or an injected `<style>`.
- Variable-length per-site exceptions (cap 64) with a settings ledger, legacy e0..e3
  migration, per-layer compile stats in the UI.
- Userscripts: `.user.js` with @match/@include/@exclude/@run-at/@noframes and a GM_*
  localStorage shim; per-host re-attachment and a reload action.
- Filter lists auto-fetch when missing or older than 8 hours, on an 8-hour run-loop timer.

Tests: blood 103/103, test-blocking F21 pins, verify and dist:mac gates green. Committed
and pushed. Read at 10:41 AEDT: the thread's final messages are stale verify watchers
confirming "F21 is committed and pushed. Nothing outstanding." Thread settled.

### 4. Blood dep update — landed

Thread `f051787e`'s last run failed (Dec 25, 21:18 AEDT) mid-debug. What it had proven:
the check-6 flake is a callback-ordering race — `didFailProvisionalNavigation` (err 102,
"Frame load interrupted") arrives before `didBecomeDownload`, so `finish:` records a real
failure; fix sketched as a per-page flag set at response-policy time. The downloads
probe/ledger work then continued in the repo outside the thread:

- `d5335ef3` — drop the downloads probe debug traces.
- `efd7aca3` — keep the downloads probe off Finder.
- `81623234` — move the lab download ledger onto Blood.

At 10:41 AEDT the queue's single retry — "Continue where you left off." — was sent (run
ordinal 3, started). The orchestrator's ≤3-min wait was cut short by a bridge loss at
~10:42 AEDT; the run continues in the background. Next wake: check the run's result —
probes green → relevant `lab.sh` checks → commit → push. If the retry failed too: note it
here and move on (no further sends).

The retry completed: the race fix (per-page `downloadTransition` flag consumed by
`finish:`, plus a hold-pick fallback to a previous download's held URL) landed with the
Blood 0.0.23 dep bump (`406fb81a` — user-cache store resolution, audit updates,
0.0.23 source updates) and the downloads probe ran 30/30 green. Re-verified on the
current Blood-only main (beta.7): `lab.sh verify` 103/103 Blood tests, 13/13 probes,
4/4 signed builds, audit/budget/report; `bun run test`, `test:release`, `test:cli`,
`typecheck`, `format:check` and ad-hoc `dist:mac` all green. Committed and pushed.

### 5. Missing-features loop — done (eight iterations)

Thread `19df00bf`'s latest phase completed: `docs/rewrite-comparison.md` restored (743
lines, linked from the README and stack-map) plus the probe-harness fixes (uncapped
first-contentful-paint waits bounded), pushed as `b1ec7ef..b35259e`. No "FEATURE LOOP
DONE" reply yet. Its snooze (stored as 2026-12-26T22:00Z — 09:00 AEDT Dec 27) was lifted
at 10:41 AEDT.

The 10:56 AEDT wake sent the next-phase instruction (highest-value unimplemented feature
→ implement + test + commit + push; finish with a "FEATURE LOOP DONE" summary when the
list is exhausted). It started as run ordinal 2 and was still running after the wake's
full ≤3-min wait — the run continues in the background. Next wake: check the run's
result; if it finished without FEATURE LOOP DONE and nothing is in flight, send the
next-phase instruction again and keep looping until the FEATURE LOOP DONE summary.

Run ordinal 2 became one long multi-iteration run (~3 h). Landed from it: tab overview
(`776b24fa` — per-Space grid, select/close in place), tab groups (`edafdd37` —
collapsible sidebar sections with menu-driven membership), reader view (`f7804bca`),
check for updates (`91f75568`) and read aloud (`3892a4af`). At 13:15 AEDT the worker
is in **iteration 8 — multi-window** (the `active`-singleton refactor): ObjC side
green 116/116, Blood `main()` restructure mid-way; `window/PageHost.m` (+308/−134) is
its uncommitted WIP. The user asked to wrap up, so a steer went out at ~13:10 AEDT:
finish iteration 8, green the suite, commit + push, post the final loop summary
(landed + outstanding) and mark FEATURE LOOP DONE.

The steer landed. Iteration 8 went through a verify-fix cycle (a `block_expand`
provide layer and a `fails` line for `main`), then greened the full gate — `lab.sh
verify` 118/118 Blood tests + 13 probes, 4 signed builds, audit + budget — and
`dist:mac` built; multi-window committed as `25ca54ba` (13:32) and pushed. The run
completed at 13:33 AEDT with the closing summary: the feature loop is complete, all
eight iterations landed with tests, evidence docs and full gates, and the six
remaining backlog items (mini windows, per-tab volume, browser import, dev tools,
frame-time harness, notarisation) documented for the next cycle. The literal
"FEATURE LOOP DONE" phrase was never posted; the closing summary was taken as the
DONE reply (the close-on-DONE steer had been absorbed into the run, and the user's
13:27 instruction was to close the automation once the final review item landed).
Thread settled; report finalised; queue task disabled.

## Overnight commits (01:43–04:14 AEDT)

Sidebar S-curve fixes → Electron-archive retirement (`de1f2dda`, `0b30378f`) → ISO8601
format fix (`5d1e171e`) → NSH PoC retirement (`c07e991c`) → downloads probe/ledger
(`d5335ef3`, `efd7aca3`, `81623234`) → NSH settings cleanup (`382d36a8`, `d8b0f833`) →
Bramble Touch ID fallback keys in a 0600 app file with Keychain migration (`a2da0cd6`) →
F21 ad-blocking parity (`df2edfb2`). All pushed; tree clean.

## Backlog

- **Inkfish**, **Blobfish**, **Rowfish** rewrites into Blood (`~/repos/Personal/Inkfish`,
  `~/repos/Personal/Blobfish`, `~/repos/Personal/Rowfish`).

## Orchestrator note

The 03:39 AEDT wake connected its per-turn T3 MCP bridge (`t3-code-55c758ee784fa020`) at
turn start, then lost it within minutes; the namespace never returned for the rest of the
~7-hour turn because the T3 app only reconnects a session's bridge at turn start. The
workers were unaffected — the adblock pass landed at 04:14 and the Bramble commit at 03:40
anyway. The next wake gets a fresh bridge and finishes the queue: settle threads 2–3,
resend the dep instruction, drive stage 5, then write the full report and disable the
"Surffish overnight queue" task once all five stages are done.

The 10:40 AEDT wake settled threads 2–3, unsnoozed the stage-5 thread, and sent the
stage-4 retry, then lost its T3 bridge mid-wait (~10:42 AEDT — second occurrence). The
stage-4 run continues in the background; the following wake picks up from the thread
states recorded above.

The 10:56 AEDT wake confirmed stage 4 closed (thread `f051787e` completed; dep bump in
`406fb81a`, full gate set green on Blood-only main, pushed), verified stage 5's thread
had no instruction in flight (runCount was still 1), sent the stage-5 next-phase
instruction (run ordinal 2, started ~10:57 AEDT), and waited the full 3 minutes — the
run was still working at hand-back. Stage 5 is now the only open stage; threads 1–3 are
settled and the queue task stays enabled until the FEATURE LOOP DONE summary lands.

The 11:06 AEDT wake found stage 5's run (ordinal 2) still running ~9 minutes in; it
waited the full 3 minutes and the run continued (worker has an in-flight uncommitted
edit to `kit/core/tabs.blood`). HEAD `a90ec99c` is level with `origin/main`. Nothing
else to do — the next wake checks the run's result again.

The 11:17 AEDT wake found stage 5's run (ordinal 2) still running ~21 minutes in,
actively debugging an overview-tile render (`ov_row0` exists, tile child missing); the
worker's uncommitted edits now span 7 files (`core_tests.blood`, `tabs.blood`,
`chrome.blood`, `PageHost.m`, `main.blood`, `RESULTS.md`, `fishkit-manual-checklist.md`).
Waited the full 3 minutes; the run continued. HEAD `bd58761f` is level with
`origin/main`. Next wake checks the run's result again; if it finished without
FEATURE LOOP DONE and nothing is in flight, send the next-phase instruction.

The 11:26 AEDT wake found stage 5's run (ordinal 2) still running ~30 minutes in.
Progress since the last wake: the worker committed the tab-overview phase
(`776b24fa` — per-Space grid, select/close in place) and moved on to **tab groups**
(FFI/session-persistence checks done, core snapshot/restore changes being written;
uncommitted edits now span 5 files again). Waited the full 3 minutes; the run
continued. HEAD `776b24fa` is level with `origin/main`. Next wake checks the run's
result again; if it finished without FEATURE LOOP DONE and nothing is in flight,
send the next-phase instruction.

The 11:36 AEDT wake found stage 5's run (ordinal 2) still running ~40 minutes in.
Progress since the last wake: the worker committed and pushed the **tab-groups**
phase (`edafdd37` — collapsible sidebar sections with menu-driven membership; 107
Blood tests green, gates run) and is now starting **iteration 3** in the same run —
probing split-view feasibility (two native surfaces). Waited the full 3 minutes;
the run continued. HEAD `edafdd37`, tree clean, level with `origin/main`. Next
wake checks the run's result again; if it finished without FEATURE LOOP DONE and
nothing is in flight, send the next-phase instruction.

The 11:46 AEDT wake found stage 5's run (ordinal 2) still running ~50 minutes in.
Progress since the last wake: the worker committed and pushed the **split-view**
phase (`af89dca5` — companion page beside the selected one; 108 Blood tests green,
full verify green) plus a docs renumbering follow-up (`90e5673e`), and is now
starting **iteration 4: reader mode** — uncommitted edits span `core/lib.blood`,
`core/package.blood`, `window/PageHost.m`. HEAD `90e5673e` is level with
`origin/main`. Waited the full 3 minutes; the run continued. Next wake checks the
run's result again; if it finished without FEATURE LOOP DONE and nothing is in
flight, send the next-phase instruction.

The 12:08 AEDT wake found stage 5's run (ordinal 2) still running ~72 minutes in,
now in **iteration 4: reader mode** with the implementation essentially done — the
worker reports 109/109 Blood tests green and is writing reader docs before
committing. Notable: the worker spotted concurrent `core/` edits in the shared
tree — **lab-history migration work from stage 1's thread** (thread `17fb381d`
started a new run ordinal 10 at 11:45 AEDT doing History → Session → Settings →
Policy → Perf migrations, post-queue user-driven work). Both workers are sharing
the root checkout; the stage-5 worker reviewed the concurrent work as coherent
and complete and plans to commit the two features separately. Uncommitted edits
now span 13 files across both features; HEAD `5c047f81` is level with
`origin/main`. Waited the full 3 minutes; the run continued. Next wake checks the
run's result again; if it finished without FEATURE LOOP DONE and nothing is in
flight, send the next-phase instruction.

The 12:11 AEDT wake read both threads at turn start, then **lost the T3 bridge
mid-turn (~12:12 AEDT — third occurrence)**, so no wait/send/settle was possible
this turn. What it observed first: stage 5's run (ordinal 2) was still going and
landed commits — `3b893843` (lab history records onto Blood, F10 mirror),
`f7804bca` (**reader view** — extracted article in one readable column) and
`e43761c0` (lab session record onto Blood, from stage 1's thread) at 12:10–12:11,
all pushed. Stage 1's thread was mid-run on its post-queue migrations
(History → Session done; Settings → Policy → Perf presumably next). Stage 3's
thread had been re-activated by repeated stale verify-watcher wakes (~12:06
AEDT), all confirming "F21 is landed and pushed; nothing outstanding" — it shows
`settled: false` again and should be re-settled at queue end. At hand-back:
HEAD `e43761c0` level with `origin/main`, tree dirty with 4 files
(`core/lib.blood`, `core/package.blood`, `kit/ui/chrome.blood`,
`window/PageHost.m`) from the still-running workers. Next wake (fresh bridge):
check stage 5's run result — if it finished without FEATURE LOOP DONE and
nothing is in flight, send the next-phase instruction; also check stage 1's
thread state.

The 12:17 AEDT wake got a fresh bridge at turn start (thread list + one 45 s
wait on stage 1's thread), then **lost it again mid-turn (~12:16 AEDT — fourth
occurrence)**. Before the drop: stage 1's thread (`17fb381d`, run ordinal 10)
was still running — its post-queue migrations, not queue work; stages 2–4
settled; stage 5's run (ordinal 2) still going. Repo state: HEAD `3973f83b`
level with `origin/main`; tree dirty with 13 files (+279/−28) spanning the
stage-1 thread's migration edits (`MIGRATION.md`, `lab/Settings.swift`,
`tests/SettingsProbe.swift`, `lab.sh`, `tools/swift-budget.ts`) and the
stage-5 worker's remaining feature edits (`core/lib.blood`,
`core/lifecycle_tests.blood`, `kit/ui/chrome.blood`, `window/PageHost.m`,
`window/main.blood`, `window/package.blood`, `core/package.blood`). No
wait/send/settle possible this turn. Next wake (fresh bridge): check stage
5's run result — if it finished without FEATURE LOOP DONE and nothing is in
flight, send the next-phase instruction; when the queue drains, settle the
re-activated stage-3 thread and finish the report.

The ~12:25 AEDT wake got a fresh bridge (thread list, thread reads, log
greps all worked), then **lost it mid-turn again — fifth occurrence**, this
time dropping the `t3u-computer-use` namespace too. Before the drop: stage
1's thread (run ord 10) was still running — post-queue migrations, with
Settings committed (`a090c9f2`) and Policy next; stage 5's run (ord 2) was
in "Verify green — the snapshot rasterises offscreen. Docs:". The 45 s waits
on both workers never completed. Stages 2–4 remain settled.

**Bridge-drop diagnosis** (user asked: "can we actually fix this bug?"):
opencode.log shows 25 `Connection closed` events overall; each overnight
drop follows a _newer_ t3-code bridge instance connecting seconds earlier
(23:42:25 `bdbc71ce` → 23:42:33 drop; 01:15:57 `5576f9fe` → 01:17:03
drop). t3-code is not in opencode.jsonc's `mcp` block (only ask + baku are
local) — the T3 app injects it via the experimental MCP API (a
`DELETE /api/experimental/mcp/t3-code-… → 404` was logged at 23:49).
`experimental.mcp_timeout: 600000` is a per-call timeout, not the cause
(drops land 8–70 s into a live call). Conclusion: the T3 app's bridge
closes the older connection when newer sessions connect; opencode drops the
95-tool namespace for the rest of the in-flight turn and re-adds it on the
next session — so wakes self-heal and a drop costs at most one wake. No
local config knob fixes the eviction; the real fix is T3-app-side (bridge
keep-alive / no eviction) — worth a report to the T3 team.

Codified workaround: on losing the namespace mid-turn, finish with shell/git
only (this note), commit, push, end the turn.

The ~12:40 AEDT wake got a fresh bridge (thread list, reads of both worker
threads), then lost it mid-turn again — sixth occurrence: the first
`t3_thread_wait` returned "Connection closed" and the t3-code namespace never
returned for the rest of the turn. Before the drop: stage 1's thread
(`17fb381d`, run ordinal 10) was still running its post-queue migrations
(Settings committed `a090c9f2`, Policy next); stage 5's thread (`19df00bf`,
run ordinal 2) was still running, mid read-aloud (JS handler, reading strip,
tests). Stage 3's thread shows settled again (settledAt 12:17 AEDT), so its
re-settle is already done.

After the drop, shell/git only (the workaround above): both workers landed
everything that was in flight. Stage 1's migration work is finished —
`792ea880` (lab navigation policy onto Blood) and `dcb974d7` (lab perf line
onto Blood; "the backlog is empty": every Foundation-only lab file now wraps
the fishcore C ABI). Stage 5 landed two more phases — `3892a4af` (read
aloud, WebKit speechSynthesis) and `91f75568` (check for updates: GitHub
latest release fetched on sync, Browser menu + About status pill). HEAD
`91f75568` is level with `origin/main`, tree clean. No wait/send/settle was
possible this turn; the queue task stays enabled.

Next wake: (a) check stage 5's run — if it finished without FEATURE LOOP
DONE and nothing is in flight, send the next-phase instruction; (b) stage
1's migration backlog is empty, so its thread needs no queue sends — settle
it with threads 2–5 at queue end if still unsettled; (c) the T3 bridge keeps
evicting mid-turn, so the full report + task disable still need a wake that
keeps its bridge (or finish shell/git-only as above).

The ~12:46 AEDT wake got a fresh bridge (thread list + reads of both worker
threads worked), then lost it again — seventh occurrence, this time dropping
the t3u-computer-use namespace too. The first `t3_thread_wait` (stage 1,
45 s) failed with "MCP server not available". Before the drop: stage 1's
thread (`17fb381d`) is on run ordinal 11 (started 12:38 AEDT) — **user-driven
post-queue work**, not a queue send: the user asked "can we finish this off?"
and the worker is sweeping the last four lab surfaces (persistence writers,
Shield/adblock + FishJS, `@c_fn`/blocking.ts/compile_objc/bundle callers).
Stage 5's run (ordinal 2, ~2 h in) pushed `91f75568` and is scoping
**iteration 8: multi-window** (the `active`-singleton refactor); no FEATURE
LOOP DONE yet. Stage 3's thread confirmed settled in the thread list
(settledAt 12:17 AEDT). Repo: HEAD `d6cb6e7f`, tree clean, level with
`origin/main`. Next wake: check stage 5's run result — if it finished
without FEATURE LOOP DONE and nothing is in flight, send the next-phase
instruction; stage 1 needs no sends (user-driven run, wait-only); settle
threads 1–5 and write the full report on a wake that keeps its bridge.

The ~12:58 AEDT wake got a fresh bridge and **kept it for the entire
turn** — all four 45 s waits on stage 5's run completed (first wake with
no bridge drop). The run (ordinal 2, ~3 h in) is still going: iteration 8
(multi-window, the `active`-singleton refactor) has the ObjC side green at
116/116 and is mid-way through the Blood `main()` restructure; the
worker's uncommitted edits grew during the wait from 4 to 6 files
(`core/lib.blood`, `core/lifecycle_tests.blood`, `core/package.blood`,
`lab.sh`, `window/PageHost.m`, `window/ShieldRules.m`). Stage 1's thread
(`17fb381d`, run ordinal 11) is still running its user-driven lab sweep
(shield exports landed; one test failure under investigation) — no queue
sends needed. Stages 2–4 remain settled. HEAD `5f41fab4` is level with
`origin/main`. Next wake: check stage 5's run result — if it finished
without FEATURE LOOP DONE and nothing is in flight, send the next-phase
instruction; settle threads 1–5 and write the full report on a wake that
keeps its bridge.

The 13:15 AEDT wake (user: "wrap up all items so we can get a current project status,
including all WIP items") found stage 1's thread closed on its 12th run — the stack
review fully closed, `fishkit:verify` exit 0, everything pushed, settled — and stage
5's run (ordinal 2, ~3 h in) still in iteration 8 (multi-window; `PageHost.m`
+308/−134 uncommitted, the other iteration-8 files since committed). Stages 2–4
settled. A wrap-up steer was sent to stage 5 (mode auto — delivered): finish iteration
8, green the suite, commit + push, post the final summary and mark FEATURE LOOP DONE.
Two 45 s waits elapsed with the run still going. Added the "Current project status —
wrap-up" section above, updated stages 1 and 5, and pushed. Queue task stays enabled;
the next wake settles stage 5, finalises this report and disables it.

The 13:17 AEDT wake got a fresh bridge; one 45 s wait on stage 5's run completed
(still running — the wrap-up steer is being executed: the worker reported 118/118
Blood tests green, the multi-window refactor and PageHost host registry done, F29/W17
evidence docs written, and `lab.sh verify` running in the background before `dist:mac`,
commit and push). The second wait hit the **eighth bridge drop** and the namespace
never returned for the rest of the turn. Shell/git only afterwards: HEAD `ee953ec3`
level with `origin/main`; the tree still carries the six iteration-8 files
(`window/PageHost.m`, `window/main.blood`, `kit/ui/chrome.blood`,
`tests/PageDiagnostics.m`, `RESULTS.md`, `fishkit-manual-checklist.md`). Next wake:
check stage 5's run — if it finished with the FEATURE LOOP DONE summary, settle the
thread, finalise this report and disable the queue task; otherwise keep the ≤3-min
wait loop per the queue rules.

The 13:27 AEDT wake (user: "once that final review item is done, close this
automation") found stage 5's run still going — verify had flagged two errors
(`block_expand` needing a provide layer, a `fails` line for `main`), the worker
was fixing them before the verify → dist:mac → commit → push → FEATURE LOOP DONE
sequence. Waited the full 3 minutes; the run continued. HEAD `8937620b` level
with `origin/main`; the six iteration-8 files remain the worker's uncommitted
WIP. Next wake: keep the ≤3-min wait loop — when FEATURE LOOP DONE lands,
settle the thread, finalise this report (drop "partial", close the status
section) and disable the "Surffish overnight queue" task (find its id via
list_scheduled_tasks), per the user's instruction.

The 13:29 AEDT wake got a fresh bridge; the first 45 s wait on stage 5's run
completed (still running — the wrap-up verify-fix is in progress), then the
**ninth bridge drop** ended the namespace for the rest of the turn. HEAD
`0c056e75` level with `origin/main`; the six iteration-8 files
(`window/PageHost.m`, `window/main.blood`, `kit/ui/chrome.blood`,
`tests/PageDiagnostics.m`, `RESULTS.md`, `fishkit-manual-checklist.md`) remain
the worker's uncommitted WIP, and its close-on-DONE steer is queued. Next wake:
keep the ≤3-min wait loop — when FEATURE LOOP DONE lands, settle the thread,
finalise this report (drop "partial", close the status section) and disable
the "Surffish overnight queue" task, per the user's instruction.

The 13:43 AEDT wake (tenth) got a fresh bridge and **kept it for the whole turn**.
Stage 5's run (ordinal 2) had completed at 13:33 AEDT — multi-window landed as
`25ca54ba`, verify 118/118 + 13 probes green, `dist:mac` built, tree clean, `main`
level with `origin/main` — and the worker posted its closing summary declaring the
feature loop complete with six backlog items for the next cycle. The literal
"FEATURE LOOP DONE" phrase never appeared (it exists only in this thread's own
notes); the closing summary was taken as the DONE reply. This turn finalised the
report (this section), settled threads 2–5, and disabled the "Surffish overnight
queue" task. **Queue closed — no further wakes.**
