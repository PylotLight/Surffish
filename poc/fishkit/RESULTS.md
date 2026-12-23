# FishKit Lab evidence

2026-12-23 · `poc/fishkit-lab` skeleton over `2d84275` · Apple Silicon,
Swift 6.4.4, SDK 27.3, Blood 0.0.19 (`54f5e63e`). Run the commands in
[README](README.md) from this directory. Generated artifacts live under `out/`.

| Probe    | Observed                                                                                                                                                   | Still open                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| F0 / B01 | Generated C header + Apple arm64 static archive. Swift-only, Swift/Blood and standalone Blood UI bundles compiled and locally signed. Clean replay passed. | Independent machine replication.                                                                             |
| F0 / B02 | Manual pending.                                                                                                                                            | Finder launch, quit, reopen, persistent setup checks.                                                        |
| F0 / B03 | No application Rust source or Cargo build step.                                                                                                            | Full static provenance and independent dependency audit for each target.                                     |
| F0.5     | Three Blood tests passed. Both headless host variants passed lifecycle, delayed callback and material tests.                                               | Live WebKit event delivery belongs to W04.                                                                   |
| F1A      | Standalone Blood `ui.app` toggle compiled with eight locked packages.                                                                                      | Visual check, whole-window glass, native child API and WebKit integration.                                   |
| F1B / F2 | Swift shells compile with the material selector and two nonpersistent WebKit views.                                                                        | Runtime behavior, screenshots, embedded Blood surface feasibility, navigation lifecycle and full R/W matrix. |

Replayed `bootstrap`, `test`, `build`, `control` and `window` from a temporary
source copy excluding `out` and `.blood` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`.
Neither Cargo nor rustc was available on that PATH. All commands passed,
including archive checksum and signature checks. Machine-level caches remained
available. `otool -L` showed only system libraries for all three executables.
This does not establish the provenance of every static object.

## F0.5 — bounded state checks

`bash lab.sh test` exercises the real reducer through the generated header
and a separate Swift control. Cases include closing during a load, reusing
a slot, superseding a request, wrong-tab tokens, cancellation, duplicate
completion, background completion and reopening after the last close.
The ABI test also checks short, inconsistent and exhausted snapshots.

`verify` exhaustively explores two reusable slots with at most four
allocations total (opening a tab and starting a load each cost one).
Rail changes, selection, closure, cancellation and completion remain
available at the bound. The production model must return `Proved`; a
truncated search fails. A nonempty model must have a selected live ID;
completions must preserve both slot IDs. Negative control: open ID 1,
begin request 2, close ID 1, deliver completion (1, 2). The deliberately
broken test model recreates ID 1 and trips the invariant. The production
model leaves the empty snapshot unchanged. This does not test real input,
timing or WebKit process failures.

No app windows launched during automated checks. All remaining acceptance
cases are unrun. No adblock, extension, Bramble or performance claims.
Next owner: investigate the F1A native child seam in the pinned Blood host
while awaiting human checks. Keep the F2 host decision open.
