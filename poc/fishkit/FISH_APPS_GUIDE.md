# Updating Fish Apps on FishKit + Blood (Surffish Reference Guide)

Surffish (`poc/fishkit/window/main.blood` + `PageHost.m`) is the reference
implementation for macOS Fish apps built on **Blood + `pkg/ui` + `fishkit_ui`**.
This guide documents the shared architecture, component boundaries, performance
rules, and migration checklist for updating other Fish apps (utilities,
menu-bar apps, inspectors, and document/two-pane apps).

- **Component & API reference:** [`kit/ui/README.md`](kit/ui/README.md)
- **Workspace build & verification:** [`README.md`](README.md) / [`lab.sh`](lab.sh)
- **Shared UI review gates:** [`kit/ui/README.md` §9](kit/ui/README.md#9-shared-ui-review-gates) and [§10 design-system audit](kit/ui/README.md#10-design-system-audit-and-redesign-standard) (required for new and changed screens; §10 defines the proposed next-revision tokens and migration acceptance).

---

## 1. Layering: What Every Fish App Shares vs. Owns

| Layer                          | Package / Path                                 | Dependencies                                | Reuse across Fish apps                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. UI Kit**                  | `fishkit_ui` (`poc/fishkit/kit/ui/`)           | Blood `ui` only                             | **100% shared** — Liquid Glass tokens, `GlassShellState`, topbar/inspector/settings scaffolds, buttons, rows, inputs, banners, badges, `poll_wait_ms`                  |
| **2. Pure Core**               | `fishkit_core` (`poc/fishkit/kit/core/`)       | Blood `std` only                            | **Selective reuse** — versioned JSON settings (`settings.blood`), SSH/SOCKS5 proxy state & `~/.ssh/config` parser (`proxy.blood`), history/library/tab/adblock modules |
| **3. App Chrome & State**      | App's `main.blood` (ref: `window/main.blood`)  | `ui`, `fishkit_ui`, optional `fishkit_core` | **App-owned** — app `State`, `Msg`, `update_with_effect`, `draw`, deferred startup, headless `FakeShell` tests                                                         |
| **4. Optional Native Adapter** | Thin `.m` ObjC file (ref: `window/PageHost.m`) | AppKit / system frameworks                  | **Only when needed** — menu-bar `NSStatusItem`, embedded `WKWebView`, `NSOpenPanel`, Touch ID / Keychain, or OS notifications not yet in `ui.desktop`                  |

### Choosing the Right Shape for Each Fish App

| App Category                                                             | Recommended Stack                                                                                                                             | Native ObjC Needed?                        | Reference                                                                                            |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| **Two-pane / Inspector / Utility app** (e.g. notes, log viewer, manager) | Blood + `ui` + `fishkit_ui`                                                                                                                   | None (or tiny `.m` for `NSOpenPanel`/menu) | [`kit/ui/README.md` §7](kit/ui/README.md#7-complete-minimal-app-example-fast-startup--zero-idle-cpu) |
| **Menu-bar / Status app** (e.g. FishStatus, monitors)                    | Blood + `ui` (`SurfaceMode.OverlayHud` / popover) + `fishkit_ui` + thin `NSStatusItem` adapter (or Swift thin host calling Blood `staticlib`) | `NSStatusItem` + popover anchor            | [`examples/status/main.swift`](examples/status/main.swift) + [`core/lib.blood`](core/lib.blood)      |
| **Settings / Proxy / Network companion**                                 | Blood + `ui` + `fishkit_ui` + `fishkit_core/settings.blood` + `fishkit_core/proxy.blood`                                                      | Optional `NSTask` / socket broker          | `window/main.blood` `.Connection` + `.Proxy` shelf                                                   |
| **Web / Hybrid app** (Surffish)                                          | Blood + `ui` + `fishkit_ui` + `fishkit_core` + `PageHost.m` (`WKWebView` sibling)                                                             | `WKWebView` / `WKWebExtensionController`   | `poc/fishkit/window/`                                                                                |

---

## 2. Reference Patterns from Surffish

Every pattern below is live and tested in `poc/fishkit/window/main.blood` and
`poc/fishkit/window/PageHost.m`.

### Pattern A — Fast Startup (< 150 ms to First Painted Glass Frame)

1. **Minimize pre-window I/O.** Before `ui.Window.open(...)`, load _only_ the
   tiny files needed for initial window geometry/policy (e.g. `settings.json`
   ~300 B). Never parse large histories, `~/.ssh/config` include trees, filter
   lists, or extension directories before opening the window.
2. **Present the first Metal frame before deferred startup work.**
   ```blood
   let first_kind = scene.step_host_with(s, mut sh, draw)
   let _ = sh.present(mut scene, first_kind, scene.wants_frame())
   ```
   Run secondary loads (library, history, background services, caches) on the
   first loop iteration (`!s.startup_deferred_done`, with `wait_ms = 1`) so the
   window is already visible on screen.
3. **Restore heavy child views lazily.** In Surffish, `restore(mut s)` restores
   every saved tab's title/URL/space in the sidebar, but marks all non-selected
   tabs `sleeping = true` so only **1** `WKWebView` spawns at launch instead of
   N. Apply the same rule to any multi-document or multi-pane Fish app: hydrate
   metadata immediately, create native views on first selection.
4. **Load rarely-used external configs on demand.** Surffish reads
   `~/.ssh/config` only when the user actually opens the `.Proxy` shelf or
   `.Connection` settings (`ensure_ssh_hosts_loaded`), never at launch.
5. **Coalesce async batch completions.** When loading N plugins/extensions/items
   asynchronously, track `pendingCount` and reconcile/rebuild UI **once** when
   `pendingCount == 0` instead of once per item.

### Pattern B — Zero-Idle-CPU Event Loop

Blood's `Window.poll_window(wait_ms, ...)` blocks inside AppKit's
`nextEventMatchingMask:untilDate:`. Native input events and
`blood_ui_post_event` (`FISH_EV_WAKE` / `FISH_EV_CMD`) wake it **immediately**
(0 ms latency).

- **Never pass a fixed `wait_ms = 16` when idle** — that wakes the process
  62.5 times/second forever and burns ~1–2% idle CPU.
- **Use adaptive timeouts** via `GlassShellState.poll_wait_ms(...)` (or
  Surffish's `compute_poll_wait_ms`):
  - `1 ms` — deferred post-first-paint startup pending
  - `16 ms` — sidebar/shelf width animating or `scene.wants_frame()`
  - `25 ms` — hover-leave collapse grace countdown active (100 ms)
  - `1000 ms` — live telemetry panel visibly open (e.g. byte-rate counters)
  - `5000–30000 ms` — idle (0.0% host CPU)
- **Skip `scene.step_host_with` on pure idle timer wakeups:** only call
  `step_host_with` + `present` when
  `n > 0 || need_redraw || scene.wants_frame() || still_anim`.
- **Gate expensive FFI syncs with monotonic revision counters.** In Surffish,
  `Pages.ext_revision(host)` and `Pages.download_revision(host)` let `sync()`
  skip copying arrays/icons across FFI unless the native collection actually
  changed, and 8 KB log tails are copied only when the log view is visible.

### Pattern C — Avoid APFS `F_FULLFSYNC` Main-Thread Stalls

In Blood's standard library, `std.sys.Fs.write` / `std.sys.write_text` performs
a safe atomic write (temp file + `fcntl(F_FULLFSYNC)` + `renameat` + parent dir
`fcntl(F_FULLFSYNC)`). On macOS APFS/NVMe, each `F_FULLFSYNC` flushes the drive
write cache (~5–15 ms):

- **Never call `std.sys.Fs.write` inside a loop over dozens/hundreds of files on
  the main thread.** (Staging 200 files with `std.sys.Fs.write` cost ~2.5 s at
  launch in Surffish before caching!)
- **Cache immutable staged/compiled artifacts on disk** keyed by content digest
  (see `prepare_bramble_touch_id_stage_cached` in `kit/core/bramble.blood` and
  `load_or_compile_adblock_shards` in `kit/core/adblock.blood`).
- **Debounce frequent state saves** (`history_dirty` + `flush_history_if_dirty`
  every 10 s and on quit) instead of rewriting JSON files on every title or
  selection change.
- **Deduplicate `NSUserDefaults` writes** in ObjC adapters by comparing against
  the last saved dictionary before calling `setObject:forKey:`.

### Pattern D — Pure State Reducer + Explicit Effects (`update_with_effect`)

Keep every state transition pure and testable without a window or native host:

```blood
enum EffectTag { None, NoSync, PersistSettings, OpenFile, ... }

fn update_with_effect(mut s: State, move msg: Msg) -> EffectTag { ... }
fn apply_effect(mut s: State, eff: EffectTag) needs { ... } { ... }
```

This lets `blood test` exercise every state machine transition and UI layout in
milliseconds via `ui.FakeShell` without opening macOS windows.

### Pattern E — Embedding Native AppKit Sibling Views over Metal

When an app embeds a native `NSView` (e.g. `WKWebView`, `NSTextField`,
`PDFView`) inside a Blood Metal window:

1. Reserve the stage slot in Blood with `v.surface("native", 1u32, .Fill, .Fill)`
   (or `fishkit_ui.content_rect(vw, vh, left_w, right_w)`).
2. Retrieve the `NSWindow *` from ObjC via `blood_mac_nswindow(host)`.
3. Attach the native container as a sibling subview pinned with Auto Layout to
   `left_w`, `right_w`, `TOOLBAR_HEIGHT` (44 pt), and `CONTENT_INSET` (8 pt).
4. During sidebar/shelf slide animations, wrap constraint updates in
   `[CATransaction begin]; [CATransaction setDisableActions:YES]; ... [CATransaction commit];`
   and freeze child webview width to the widest endpoint until settle to avoid
   per-frame content reflows.
5. Push native events back to Blood via `blood_ui_post_event(host, FISH_EV_WAKE, 0, 0, 0)`
   or `FISH_EV_CMD` instead of polling from Blood.

### Pattern F — Headless `FakeShell` Layout Contract Tests

Surffish locks down its UI layout with deterministic `FakeShell` tests using
`scene.rect_of(id)` (see the bottom of `poc/fishkit/window/main.blood` and
`poc/fishkit/kit/ui/ui_tests.blood`):

```blood
test "sidebar and inspector render without clipping" {
    let s = State {}
    let sh = ui.FakeShell {}
    let scene = ui.Scene.new<Msg>(1100.0, 760.0)
    scene.prefer(.Instant)
    let _ = scene.step_with(s, mut sh, ui.OutlineText {}, draw)
    let root = ui.Id.root().child("root")
    assert scene.rect_of(root.child("topbar")) is .Some(_)
    assert scene.node_count() > 10u64
}
```

---

## 3. Migration Checklist for Updating Other Fish Apps

1. **Point `package.blood` at `fishkit_ui`** (`.Path { path: "..." }` or shared
   workspace path) and enable `blood_ui_live_relayout_cb`.
2. **Adopt `GlassShellState` + `glass_window_apply`** for Liquid Glass material
   cycling (`Regular` / `Clear` / `Frost` / `Opaque`), collapsible/hover-peek
   sidebar, and animated right inspector shelf.
3. **Replace bespoke widgets with `fishkit_ui` primitives** (`topbar_frame`,
   `inspector_frame`, `settings_frame`, `symbol_button`, `pill_button`,
   `list_row`, `compact_row`, `setting_row`, `text_input`, `status_banner`).
4. **Render live windows with `scene.step_host_with`** (`HostText` / CoreText)
   and keep `OutlineText` for `FakeShell` unit tests only.
5. **Wire adaptive `poll_wait_ms` + deferred post-first-present startup** so the
   window opens in < 150 ms and idles at ~0.0% CPU.
6. **Add a `FISHKIT_PERF=1` launch mark** (`attach`, `first-present`,
   `first-usable`) and a `FakeShell` contract test locking down key layouts.
7. **Reuse `fishkit_core` settings/proxy stores** if the app shares preferences
   under `~/Library/Application Support/FishKit/` (versioned `settings.json`).

8. **Make the workflow work, then run the [shared UI review gates](kit/ui/README.md#9-shared-ui-review-gates).**
   Preserve native glass, accessibility, app identity, and all functionality.
   Reduce ornamentation and duplicate copy; reserve emphasis for meaningful
   states. Validate stable loading geometry, full-row and keyboard interaction,
   single-dialog workflows, and established macOS/app conventions.
   Apply the [design-system audit](kit/ui/README.md#10-design-system-audit-and-redesign-standard):
   inventory components and states, enforce the 4/8/12/16/24/32/48 pt spacing
   scale, use shared type/icon/radius/state roles, and remove redundant UI.
   Migrate token changes through FishKit first; distinguish proposed targets
   from the currently shipped API. Preserve intentional native/measured exceptions.
9. **Record evidence before declaring UI parity.** Review the before/after
   screen against a real product reference, run the relevant headless layout
   and reducer tests, and exercise real macOS window interaction (including
   accessibility, focus, resize, loading, and error/retry paths). Explicitly
   mark tests not run. Deliver before/after rationale and same-size screenshots,
   the updated token/type/icon specification, a working redesigned screen and
   the actual interaction/contrast/performance test results. Apply the gates
   to each migrated app; do not imply a
   change to the shared package retroactively validates consumers.
