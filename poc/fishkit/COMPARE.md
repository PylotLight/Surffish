# F2 — comparing the three Mac hosts

Run `bash lab.sh verify` from `poc/fishkit/` first. It builds all three apps
in `out/` and prints the binary hashes. It never starts the GUI. For manual
review use Finder and a disposable desktop with no personal content visible.
Keep all three windows at the same size, display scale and background.
Always record the build, macOS version and hardware with the observations.

## Highest-value checks first

1. **Composition:** In FishWindow, open Shelf, collapse Sidebar, then
   expand it. Resize continuously. The web page should stay inset below
   one 37 pt strip. Watch the page corners, toolbar junction and bottom
   edge. Compare with FishKitLab and the Swift-only FishKitControl.
   Capture collapsed and expanded windows with their surroundings.
2. **Keyboard ownership:** Type different non-sensitive text in each page.
   Select, copy, switch tabs, paste, scroll and return. Try IME composition
   in both the address field and the page. Check Cmd+L returns focus to
   the field. On FishWindow open Browser → Page Details (Cmd+I) while
   WebKit has focus. The popover should be above the page and dismiss
   without leaving a dead click region. Test right click on the page.
3. **Material:** Compare Auto over dark and bright backgrounds while
   active and inactive. FishWindow cycles Auto/Frost/Solid; the Swift
   hosts expose Auto/Glass/Vibrancy/Opaque. Frost and sidebar vibrancy
   use different system materials. Record which mode is actually visible.
   On a system with Reduce Transparency active, all should be opaque.
4. **Native shell:** In the Swift apps try hover reveal, pinning, dragging
   the sidebar edge, middle-click close, right-click → Close Tab and Cmd+T.
   The diagnostics shelf (Cmd+D) should show two pages with eight KVO
   registrations, falling to zero after closing both. Verify the rail
   width and pinned state survive relaunch. Compare Reduce Motion where
   available. FishWindow supports Open/Close tab and the shared reducer;
   hover reveal, pinning, edge dragging, middle-click and diagnostics counts
   remain Swift-only.

## Optional local site

Run `bash lab.sh fixtures` in another terminal. Use the printed URL exactly,
including `http://` and port. The process binds IPv4 loopback only and exits
after 15 minutes or Ctrl-C. Leave it running across app relaunches so the
origin stays constant. No SSH, accounts, network downloads or remote driver.

- Follow Lagoon → Reef → Redirect, back/forward and Cmd+R. Check title,
  location and history controls. Swift tabs should show teal and pink
  fish icons respectively; switch during a load to check attribution.
  The denied scheme should stay internal
  and create no external prompt. On Swift leave one slot free for New tab.
  A user-initiated popup with no free slot should be refused.
- Select Slow page and close before the three-second response.
  Reopen the slot and wait for the old request. Check that the fresh page
  is unchanged. Repeat with Stop, then a replacement navigation. With
  the fixture server stopped, check error display and recovery.
- Record the visit counter. Switch the test profile and navigate to the
  same URL. Persistent and ephemeral counters are independent. Relaunch,
  explicitly select the persistent profile, revisit, clear data and revisit
  again. Swift clears from the shelf; FishWindow closes both tabs and uses
  Browser → Clear Test Site Data. Each app's persistent profile is separate,
  and all three start ephemeral.

## Evidence and decision

Keep local captures in `out/evidence/<run-id>/` alongside `checks.json`.
Use one record per target, OS and hardware combination. Example:

```json
{
  "target": "FishWindow",
  "sha256": "copy the current executable SHA-256 from bash lab.sh report",
  "os": "macOS version and build",
  "hardware": "Mac model and display scale",
  "reviewer": "initials",
  "checks": [
    {
      "case": "R04",
      "status": "manual pending",
      "notes": "Resize and overlay comparison pending."
    }
  ]
}
```

Use the [matrix](TESTS.md) for complete acceptance criteria. A passing R
case also requires `"capture": "window.png"` in that row; reference the
other required images in the notes. Use `bash lab.sh report` to validate.
The report groups current results by cohort, excludes old binaries and
does not judge image content. A passing script alone never closes F2.

The current route is Blood-owned FishWindow, with FishKitLab as fallback.
Revisit that choice if focus, overlay order, IME or clipping fail on a live
window. Prefer Swift + Blood if the native integration requires a renderer
fork. A failure in both hosts is a reason to inspect shared AppKit/WebKit
code before blaming Blood. Record the outcome in [RESULTS.md](RESULTS.md);
an unrun manual case is not a pass.
