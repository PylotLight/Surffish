# FishKit Lab evidence

2026-12-23 · `poc/fishkit-lab` skeleton over `2d84275` · Apple Silicon,
Swift 6.4.4, SDK 27.3, Blood 0.0.19 (`54f5e63e`). Run the commands in
[README](README.md) from this directory. Generated artifacts live under `out/`.

| Probe    | Observed                                                                                                                                                  | Still open                                                                                                   |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| F0 / B01 | Generated C header + Apple arm64 static archive, Swift-only and Swift/Blood bundles compiled and locally signed. Blood UI executable compiled separately. | Clean checkout replay and standalone Blood UI packaging.                                                     |
| F0 / B02 | Manual pending.                                                                                                                                           | Finder launch, quit, reopen, persistent setup checks.                                                        |
| F0 / B03 | No application Rust source or Cargo build step.                                                                                                           | Full static provenance and independent dependency audit for each target.                                     |
| F0.5     | One Blood unit test passed. Both headless Swift builds passed 12 state transitions and 10 material checks each.                                           | Typed dynamic tabs, asynchronous service fakes and `verify` models.                                          |
| F1A      | Standalone Blood `ui.app` toggle compiled with eight locked packages.                                                                                     | Visual check, whole-window glass, native child API and WebKit integration.                                   |
| F1B / F2 | Swift shells compile with the material selector and two nonpersistent WebKit views.                                                                       | Runtime behavior, screenshots, embedded Blood surface feasibility, navigation lifecycle and full R/W matrix. |

Repeated `build` and `window` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`
using the downloaded compiler and existing caches. Both succeeded. `otool -L`
showed only system libraries for all three executables; both app binaries are
arm64. This does not establish the provenance of every static object.

No app windows launched during automated checks. All remaining acceptance
cases are unrun. No adblock, extension, Bramble or performance claims.
Next owner: finish F0 provenance and manual evidence; advance F0.5 while
waiting for human checks. Keep the F2 host decision open.
