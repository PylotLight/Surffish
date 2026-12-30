# `fishkit_ui` — Reusable macOS Liquid Glass UI Kit

`fishkit_ui` is a standalone Blood UI package built over `pkg/ui` with **zero**
browser (`fishkit_core`) or AppKit-adapter dependencies. It powers Surffish
(`poc/fishkit/window/main.blood`) and is designed to be depended on directly by
every other macOS Fish app built on Blood + Metal.

For architecture, startup/CPU performance patterns, and a step-by-step guide to
migrating other Fish apps using Surffish as the reference implementation, see
[`FISH_APPS_GUIDE.md`](../../FISH_APPS_GUIDE.md).

---

## 1. Adding `fishkit_ui` to Your App

Add `ui` and `fishkit_ui` to your app's `package.blood`:

```blood
Package {
    name: "my_fish_app"
    entry: "my_fish_app.main"
    deps: [
        Dep {
            name: "ui"
            source: .Blood
            allow_ffi: true
            allow_callbacks: ["blood_ui_live_relayout_cb"]
        }
        Dep {
            name: "fishkit_ui"
            source: .Path { path: "../fishkit/kit/ui" }
            allow_ffi: true
        }
    ]
}
```

> **Note:** `allow_callbacks: ["blood_ui_live_relayout_cb"]` enables smooth
> synchronous macOS live-resize inside `Window.poll_window`.

---

## 2. Module Overview

| Module     | File                                   | Purpose                                                                                                                                                                                            |
| ---------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens     | [`tokens.blood`](tokens.blood)         | Dark/Light `FishPalette`, semantic tones (`IconTone`, `ButtonTone`, `BannerTone`), `ControlSize`, `GlassMaterial`, `glass_knobs`, local `fnv1a_hash`                                               |
| Chrome     | [`chrome.blood`](chrome.blood)         | Window geometry constants, rail width clamp & debounced hover-peek reveal, framerate-independent `step_width_anim_dt`, `content_rect`, label truncation/monograms, native wake/command event codes |
| Components | [`components.blood`](components.blood) | Borderless Liquid Glass primitives: buttons, list/compact/setting rows, single-line inputs, banners, segment tabs, typography labels, dividers, and monogram/site badges                           |
| Shell      | [`shell.blood`](shell.blood)           | `GlassShellState` (animated sidebar + shelf + hover-peek + adaptive `poll_wait_ms`), `glass_window_apply`, and layout scaffolds (`topbar_frame`, `inspector_frame`, `settings_frame`)              |
| Tests      | [`ui_tests.blood`](ui_tests.blood)     | Standalone headless `FakeShell` and state-machine unit tests                                                                                                                                       |

---

## 3. Design Tokens (`tokens.blood`)

### Semantic Enums

- **`IconTone`**: `.Muted`, `.Primary`, `.Accent`, `.Danger`
- **`ButtonTone`**: `.Primary` (accent pill), `.Secondary` (soft glass pill), `.Danger` (red tint), `.Ghost` (transparent)
- **`ControlSize`**: `.Compact` (26 pt height, 11.5–12 pt text — inspectors/shelves) | `.Regular` (32 pt height, 12.5–13 pt text — main content & settings)
- **`BannerTone`**: `.Neutral`, `.Accent`, `.Warn`, `.Danger`
- **`GlassMaterial`**: `.Regular` (`0`), `.Clear` (`1`), `.Frost` (`2`), `.Opaque` (`3`)

### Palette & Glass Helpers

```blood
let p = fishkit_ui.palette(ui.tokens.Theme.Dark)
// p.text, p.muted, p.subtle
// p.hover_bg, p.press_bg, p.selected_bg
// p.accent, p.accent_bg, p.danger, p.danger_bg, p.warn, p.warn_bg, p.hairline

let fg = fishkit_ui.tone_color(.Accent, theme)
let mat = fishkit_ui.glass_material_from_u32(saved_mode)
let knobs = fishkit_ui.glass_knobs(mat, theme)
let _ = fishkit_ui.glass_window_apply(mut sh, mat, theme)
```

Chrome uses a continuous native glass surface. Controls float on the material with
subtle hover, pressed, selected and focus states rather than decorative card
strokes. Preserve accessible focus indicators and boundaries for editable fields.
Use semantic accent, warning and danger colours for actual state or action,
not to decorate ordinary rows. See [UI review gates](#9-shared-ui-review-gates).

---

## 4. Chrome Geometry & Motion (`chrome.blood`)

### Standard macOS Window Constants

| Constant                             | Value                          | Use                                                |
| ------------------------------------ | ------------------------------ | -------------------------------------------------- |
| `TOOLBAR_HEIGHT`                     | `44.0` pt                      | Unified top toolbar / titlebar band                |
| `TRAFFIC_LIGHTS_W`                   | `68.0` pt                      | Left spacer reserving macOS close/min/zoom buttons |
| `RAIL_COLLAPSED_W`                   | `56.0` pt                      | Collapsed icon-rail sidebar width                  |
| `RAIL_WIDTH_MIN` / `DEFAULT` / `MAX` | `164.0` / `220.0` / `350.0` pt | Expanded sidebar bounds                            |
| `SHELF_OPEN_W`                       | `264.0` pt                     | Right inspector shelf width                        |
| `CONTENT_INSET`                      | `8.0` pt                       | Outer glass margin around the primary stage        |

### Motion, Geometry & Text Helpers

- `clamp_rail_width(w: f32) -> f32` — clamps to `[164.0, 350.0]`.
- `rail_width(expanded: bool, saved_width: f32) -> f32` — `56.0` collapsed or clamped `saved_width`.
- `shelf_width(open: bool) -> f32` — `264.0` open or `8.0` closed.
- `content_rect(vw: f32, vh: f32, rail_w: f32, shelf_w: f32) -> ui.Rect` — exact inset stage rect (matches AppKit native sibling constraints).
- `rail_hover_expanded(pinned: bool, expanded: bool, x_pt: i32, wide_w: f32) -> bool` — expands when hovering `< 56 pt`, collapses past `wide_w + 14 pt` or on pointer exit (`x_pt < 0`). Pair with the `RAIL_HOVER_ENTER_DELAY_NS` / `RAIL_HOVER_LEAVE_DELAY_NS` debounce (below) so incidental edge passes stay deliberate.
- `RAIL_HOVER_ENTER_DELAY_NS` / `RAIL_HOVER_LEAVE_DELAY_NS` — hover-reveal debounce: the rail only expands after the pointer rests inside the reveal zone (300 ms) and only collapses after leaving it (300 ms).
- `step_width_anim_dt(current: f32, target: f32, dt_s: f32, speed: f32) -> f32` — framerate-independent `1 - exp(-speed * dt)` interpolation (typical `speed = 18.0`), snapping within `0.35 pt`.
- `truncate_label(s: str, max_bytes: u64) -> str` — UTF-8 safe ellipsis truncation.
- `badge_host(host: str) -> str`, `site_monogram(host: str) -> str`, `tab_monogram(title: str, fallback_index: u64) -> str`.

### Native Host Event Codes

When an app pairs Blood with an optional ObjC/AppKit adapter (`blood_ui_post_event`), use:

- `FISH_EV_WAKE` (`200u32`) — async native state changed; sync and redraw.
- `FISH_EV_CMD` (`201u32`) — menu/shortcut/native action command in `ev.a`, payload in `ev.b`.

---

## 5. Component Catalog (`components.blood`)

### Buttons & Tiles

| Component            | Dimensions        | Signature & Notes                                                                                                                                                                 |
| -------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `symbol_button`      | `28×28` pt        | `(mut v, key, symbol, label, tone: IconTone, selected: bool, theme, move msg)` — borderless SF Symbol toolbar/footer button with accessibility `describe` and keyboard focus ring |
| `mini_symbol_button` | `22×22` pt        | `(mut v, key, symbol, label, tone: IconTone, theme, move msg)` — compact inline icon action (close, refresh, zoom +/-)                                                            |
| `rail_icon_tile`     | `34×34` pt        | `(mut v, key, symbol, monogram, use_symbol: bool, label, active: bool, theme, move msg)` — collapsed rail or pinned-strip tile                                                    |
| `pill_button`        | `26` or `32` pt H | `(mut v, key, label, tone: ButtonTone, size: ControlSize, fill: bool, theme, move msg)` — separate container & label styles so labels never clip or inherit container padding     |

```blood
fishkit_ui.symbol_button(mut v, "shelf", "sidebar.right", "Inspector", .Muted, s.shell.shelf_open, theme, .ToggleShelf)
fishkit_ui.pill_button(mut v, "save", "Save & Connect", .Primary, .Compact, true, theme, .Connect)
fishkit_ui.pill_button(mut v, "stop", "Stop", .Danger, .Regular, false, theme, .Stop)
```

### Rows

| Component     | Height  | Signature & Notes                                                                                                                                                                                     |
| ------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_row`    | `32` pt | `(mut v, key, symbol, label, trailing, checked, accent, danger, theme, move msg)` — navigation/settings list row; shows `trailing` text or a `checkmark` symbol when `checked && trailing.is_empty()` |
| `compact_row` | `26` pt | `(mut v, key, symbol, label, trailing, checked, accent, danger, theme, move msg)` — dense inspector/shelf row (12 pt label, 11 pt trailing)                                                           |
| `setting_row` | Hug     | `(mut v, key, title, hint, value, active, danger, theme, move msg)` — full-width settings preference with title + muted hint on left and value/action on right; use emphasis only for meaningful state                          |

```blood
fishkit_ui.list_row(mut v, "nav_gen", "gearshape", "General", "", section == .General, false, false, theme, .SelectGeneral)
fishkit_ui.compact_row(mut v, "ks", "lock.shield", "Kill Switch", if armed { "Armed" } else { "Off" }, false, false, armed, theme, .ToggleKillSwitch)
fishkit_ui.setting_row(mut v, "auto", "Auto-Sleep Tabs", "", "5 min", false, false, theme, .CycleSleep)
```

### Inputs & Status Banners

| Component       | Height          | Signature & Notes                                                                                                                                                                               |
| --------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text_input`    | `26` or `32` pt | `(mut v, key, label, field: ui.TextField, w: ui.Sizing, size: ControlSize, theme, send)` — single-line glass field vertically centered in Metal (`h - pad_y*2 <= font_pt * 2.2`)                |
| `status_banner` | Hug             | `(mut v, key, symbol, title, subtitle, extra, tone: BannerTone, size: ControlSize, theme)` — rounded tinted status card with icon, title, optional subtitle, and optional 3rd metric/error line |

```blood
fishkit_ui.text_input(mut v, "host_in", "Host", s.host_field, .Fill, .Compact, theme, |move c| Msg.HostChanged { change: move c })
fishkit_ui.status_banner(mut v, "st", "checkmark.circle.fill", "Connected", "nas · 127.0.0.1:1088", "2 active · ↓ 1.2 MB/s", .Accent, .Compact, theme)
```

### Segment Tabs, Typography, Dividers & Badges

- `segment_icon_tab(mut v, key, symbol, label, active, theme, move msg)` — `26 pt` tall `.Fill` icon tab for inspector headers.
- `segment_text_tab(mut v, key, label, active, theme, move msg)` — `26 pt` tall `.Fill` text tab for inspector/toolbar switchers.
- `title_label(mut v, key, text, theme)` — `18 pt` semibold page title.
- `section_label(mut v, key, text, theme)` — `10.5 pt` semibold muted uppercase section heading (regular layouts).
- `compact_section_label(mut v, key, text, theme)` — `10 pt` semibold muted uppercase section heading (inspectors).
- `body_label(mut v, key, text, theme)` — `12 pt` regular muted description text.
- `hairline(mut v, key, theme)` — `1 pt` horizontal decorative divider.
- `vsep(mut v, key, theme)` — `1 pt` vertical decorative divider.
- `monogram_badge(mut v, key, mono, bg, fg, side)` — rounded square badge with `radius = side * 0.28`.
- `site_badge(mut v, key, host, sleeping)` — `18×18 pt` deterministic vivid monogram badge keyed by `site_badge_color(host)`.

---

## 6. App Shell State & Layout Scaffolds (`shell.blood`)

### `GlassShellState`

Holds collapsible/hover-peek sidebar state (with debounced reveal/collapse
timers), animated right shelf width, and selected glass material:

```blood
let shell = fishkit_ui.GlassShellState.new(true, 220.0, 0u32)
shell.toggle_rail()
shell.toggle_shelf()
let _ = shell.on_hover_move(x_pt, now_ns)          // arms/cancels hover timers
let revealed = shell.tick_hover_reveal(now_ns, drag_active)   // debounced expand
let collapsed = shell.tick_hover_collapse(now_ns, drag_active) // debounced collapse
let (changed, still_anim) = shell.step_anim(now_ns)
let wait_ms = shell.poll_wait_ms(scene.wants_frame(), still_anim) // 16ms anim, 25ms hover, 30s idle
```

### Layout Scaffolds

- **`topbar_frame(mut v) { mut v => ... }`**: 44 pt top bar with automatic 68 pt macOS traffic-light spacer on the left.
- **`inspector_frame(mut v, width, |mut v| { header }, |mut v| { body })`**: animated right inspector panel with header row + body.
- **`settings_frame(mut v, theme, |mut v| { nav }, |mut v| { body })`**: 186 pt left section nav + vertical hairline + scrollable right content column.

---

## 7. Complete Minimal App Example (Fast Startup + Zero Idle CPU)

```blood
namespace my_fish_app

enum Msg { ToggleRail, ToggleShelf, ToggleSettings }

struct State {
    shell: fishkit_ui.GlassShellState = fishkit_ui.GlassShellState.new(true, 220.0, 0u32)
    settings_open: bool = false
}

fn update(mut s: State, move msg: Msg) {
    match msg {
        .ToggleRail => s.shell.toggle_rail()
        .ToggleShelf => s.shell.toggle_shelf()
        .ToggleSettings => s.settings_open = !s.settings_open
    }
}

fn draw(s: State, mut v: ui.View<Msg>) {
    let theme = ui.tokens.Theme.Dark
    v.col("root", ui.Box.fill()) { mut v =>
        fishkit_ui.topbar_frame(mut v) { mut v =>
            v.spacer("sp", .Fill, .Hug)
            fishkit_ui.symbol_button(mut v, "prefs", "gearshape", "Settings", .Muted, s.settings_open, theme, .ToggleSettings)
            fishkit_ui.symbol_button(mut v, "shelf", "sidebar.right", "Inspector", .Muted, s.shell.shelf_open, theme, .ToggleShelf)
        }
        v.row("body", ui.Box.fill()) { mut v =>
            v.col("stage", ui.Box.fill().with_pad_all(16.0)) { mut v =>
                if s.settings_open {
                    fishkit_ui.settings_frame(mut v, theme, |mut v| {
                        fishkit_ui.list_row(mut v, "n0", "gearshape", "General", "", true, false, false, theme, .ToggleSettings)
                    }, |mut v| {
                        fishkit_ui.title_label(mut v, "t", "General", theme)
                    })
                } else {
                    fishkit_ui.title_label(mut v, "h", "Home", theme)
                }
            }
            if s.shell.shelf_open || s.shell.right_w() > fishkit_ui.CONTENT_INSET {
                fishkit_ui.inspector_frame(mut v, s.shell.right_w(), |mut v| {
                    fishkit_ui.segment_text_tab(mut v, "tab0", "Details", true, theme, .ToggleShelf)
                }, |mut v| {
                    fishkit_ui.compact_section_label(mut v, "s0", "INFO", theme)
                    fishkit_ui.compact_row(mut v, "r0", "info.circle", "Status", "Ready", false, false, false, theme, .ToggleRail)
                })
            }
        }
    }
}

pub fn main() -> u8 {
    provide { ui.WindowHost } {
        let sh = ui.Window.open(960.0, 640.0, "My Fish App", ui.tokens.Theme.Dark, .Standard { tabbed: true })
        if !sh.is_open() { return 1u8 }
        defer sh.close()
        let _ = fishkit_ui.glass_window_apply(mut sh, .Regular, .Dark)

        let s = State {}
        let scene = ui.Scene.new<Msg>(960.0, 640.0)
        let text = ui.OutlineText {}
        let empty_ev = ui.engine.HostEvent { kind: 0u32, mods: 0u32, a: 0, b: 0, t_ns: 0u64 }
        let evs: [ui.engine.HostEvent; 32] = [empty_ev; 32]

        // Present first frame immediately before any deferred disk/network setup.
        let first_kind = scene.step_host_with(s, mut sh, draw)
        let _ = sh.present(mut scene, first_kind, scene.wants_frame())

        let still_anim = false
        loop {
            if scene.quit || !sh.is_open() { break }
            let wait_ms = s.shell.poll_wait_ms(scene.wants_frame(), still_anim)
            let n = sh.poll_window(wait_ms, mut evs, mut scene, text)
            let need_redraw = false
            for i in 0u64..n {
                let ev = evs[i]
                if ev.kind == ui.engine.EV_MOVE && s.shell.on_hover_move(ev.a / 16i32, ui.WindowHost.now_ns()) {
                    need_redraw = true
                }
                let alive = sh.route_event_with(ev, mut scene, mut s, draw) { mut state, move msg, move cmds =>
                    update(mut state, move msg)
                    move cmds
                }
                if !alive { scene.quit = true; break }
            }
            if scene.quit || !sh.is_open() { break }
            let now_ns = ui.WindowHost.now_ns()
            if s.shell.tick_hover_collapse(now_ns, false) { need_redraw = true }
            let (anim_changed, next_anim) = s.shell.step_anim(now_ns)
            still_anim = next_anim
            if anim_changed { need_redraw = true }
            if n > 0u64 || need_redraw || scene.wants_frame() || still_anim {
                if need_redraw { scene.invalidate() }
                let kind = scene.step_host_with(s, mut sh, draw)
                if !(kind is ui.engine.FrameKind.Idle) || need_redraw {
                    let _ = sh.present(mut scene, kind, scene.wants_frame() || still_anim)
                }
            }
        }
        0u8
    }
}
```

---

## 8. Layout, Typography & Input Gotchas

1. **Always use `scene.step_host_with(s, mut sh, draw)` in live macOS windows** so CoreText (`HostText`) measures every label accurately; keep `ui.OutlineText {}` strictly for headless `FakeShell` tests (and as the dummy parameter passed to `Window.poll_window`).
2. **Single-line `text_input` vertical centering**: keep inner height `h - pad.top - pad.bottom` at or below `font_size_pt * 2.2` (`RUN_WRAP_HEIGHT_RATIO`) so Metal vertically centers text instead of switching to top-aligned multiline wrapping. `fishkit_ui.text_input` enforces this automatically for both `.Compact` and `.Regular`.
3. **Separate container and label styles on pill buttons**: never pass container padding to `v.text_box` inside a `v.row` button — `fishkit_ui.pill_button` keeps label `pad: ui.Insets.zero()` so `.Hug` buttons never clip.
4. **Modifier tracking across mouse release**: `shell_mac.m` delivers `EV_UP` with `mods == 0`. Track held modifier keys (`Cmd`, `Option`, `Control`) via `EV_MODS` and clear them on `EV_BLUR`, never on `EV_UP`.
5. **Idle wakeups**: never hardcode `wait_ms = 16` in an idle loop. Use `GlassShellState.poll_wait_ms(...)` and skip `step_host_with` when `n == 0 && !need_redraw && !scene.wants_frame() && !still_anim` — native input and `post_event` wake `poll_window` immediately with 0 ms latency.


---

## 9. Shared UI Review Gates

Apply this checklist to new or changed screens **after the actual workflow works**,
before merging. Keep FishKit's native glass identity, compact typography,
consistent SF Symbols, and app-specific content. The goal is quieter,
predictable interfaces, not making every screen look identical.

| Gate | FishKit rule |
| --- | --- |
| 1. Colour has a purpose | No arbitrary coloured stripes, gradients or repeated accent panels. Use the shared palette for selection, primary actions, warnings and errors; communicate state in text or symbols as well. |
| 2. Copy earns its space | Prefer a clear label. Pass an empty hint when the title is sufficient. Keep requirements, constraints, consequences, errors and recovery instructions. |
| 3. Dialogs remain simple | Prefer one sheet/dialog with inline controls; reserve OS-native pickers and separate confirmations for necessary platform or safety flows. Restore focus afterward. |
| 4. Plain vocabulary | Say "Save", "Open", "Connect", "Delete", not promotional slogans. Error messages identify what failed and a useful next action. |
| 5. Subtraction pass | Remove unrequested summaries, filler counters, redundant sections, duplicate controls and nested cards. Preserve actual functionality, meaningful metrics and discoverability. |
| 6. Exceptions stand out | Normal rows and ordinary values use neutral text. Highlight a genuine warning, error, unread count, selection or actionable state. Site/app monograms identify entities; they are not status badges. |
| 7. Stable geometry | Reserve media, loading, toolbar and native-view slots; loading and refresh must not move nearby controls under a pointer. Explicit resize, user-driven expansion and deliberate brief animation are allowed; avoid reflowing embedded content on each animation frame. |
| 8. Full-row activation | A row with one primary destination/action should use the full row hit target, with visible hover and focus. Independent controls (close, toggle, context menu) must not also trigger the parent action. Support Tab/keyboard navigation, meaningful accessible names and activation exactly once. |
| 9. Follow familiar products | Use macOS conventions and the closest established reference (Finder, Safari, iTerm, VS Code, etc.) for layout, shortcuts and interaction. Use appearance references to guide design, not as substitutes for working controls. |
| 10. One loading state | For each async region choose one neutral geometry-matched placeholder, progress indicator or existing content with refresh status. Avoid competing skeletons/spinners and do not make placeholders interactive. Show actual empty, error or retry states. |

### Component selection

- `list_row` / `compact_row`: use for ordinary navigable or actionable rows;
  neutral by default (`accent = false`, `danger = false`). Use `checked`
  for actual selection/check state; do not mark every healthy item as selected.
  `trailing` is meaningful secondary data, not mandatory decoration.
- `setting_row`: title + only necessary hint; reserve the coloured value/action
  treatment for meaningful active/danger state. **The current neutral value still
  has a soft pill background**; review use in dense preferences. Prefer plain
  text for passive values, while keeping an actual changing value discoverable.
- `status_banner`: use when a state needs a persistent summary, warning or
  recovery action, not for every successful operation. Keep connection status
  if it affects a task; make normal in-list success quiet.
- `pill_button`: use one primary action per logical region; secondary and ghost
  tones for alternatives, danger for truly destructive actions. Preserve labels
  and confirmation requirements.
- `symbol_button` / `mini_symbol_button`: appropriate for familiar compact
  toolbar actions. Prefer ordinary named SF Symbols, not decorative sparkle
  icons. Include accessibility labels and test focus and hit targets.
- `hairline` / `vsep`: use sparingly when group boundaries matter; avoid borders
  nested inside other borders. Retain focus rings and field boundaries.
- `site_badge` / `monogram_badge`: optional identity fallback when actual imagery
  is unavailable; do not repeat an identifier elsewhere without a reason.

### Reference audit and acceptance

Source review (Blood 0.0.26-era FishKit): full-width `list_row`,
`compact_row` and `setting_row` already attach click handlers and descriptions
to the parent row. The shared palette already distinguishes selection, accent
and danger without decorative left stripes. Row focus styling is less explicit
than `symbol_button` and `pill_button` (which set `focus_for`), so verify keyboard
navigation/activation on the pinned Blood host before claiming parity.
The existing `ui_tests.blood` `FakeShell` smoke tests assert geometry/node counts;
they do not prove real-window keyboard access or loading stability. Do not claim
these checks have passed based on a screenshot or successful compile.

For each UI change, record the affected screens, reference, and evidence:
- [ ] Remove redundant copy/ornamentation; verify all original features,
  values and warnings remain.
- [ ] Test a real representative workflow (including failure and retry).
- [ ] Use `FakeShell` geometry/state tests for changed reusable controls:
  check bounds at narrow/default/wide sizes, compare actionable rects before
  and after asynchronous completion, assert the intended message fires once
  where supported by the pinned API.
- [ ] On macOS, test light/dark appearance, Reduce Transparency, narrow and
  enlarged windows; contrast, labels, focus indicator, keyboard traversal,
  Enter/Space activation, Escape, contextual actions and native views.
- [ ] Check hover-peek and inspector transitions while content is loading:
  no accidental action, lost focus, competing placeholder or unexpected reflow;
  preserve the adaptive idle event loop.
- [ ] Report actual results, including tests not run. A headless layout test
  never replaces the real Mac interaction pass.

Inspired by [Gökhan Kurt's UI cleanup series, part 1](https://x.com/gkurttech/status/2136014514784989589),
cross-checked against [Flavio Copes' illustrated breakdown](https://flaviocopes.com/unslop-ui/)
and [Sulat's review workflow](https://news.sulat.com/2026/12/26/unslop-your-ui/).
The rules above adapt those ideas to native Blood apps, not a web CSS checklist.

---

## 10. Design-system audit and redesign standard

Apply the four non-negotiable design goals alongside §9: **consistency first,
strengthen the system, remove cognitive friction, and edit aggressively**.
Review every component, colour, interaction state and hierarchy, not just the
happy-path screenshot. This is the target design contract for the next FishKit
revision; §3–6 describe the currently shipped API. The proposals below are not
yet implemented or visually validated. Keep native Liquid Glass, platform
conventions and app functionality. Do not introduce a new look per app.

### 10.1 Spacing and geometry

All authored layout padding, margins and gaps must resolve to semantic tokens
from **0 / 4 / 8 / 12 / 16 / 24 / 32 / 48 pt** (logical points, not physical
pixels). Zero means no gap. Use multiples of 4 for fixed component dimensions;
do not confuse a control's size with a spacing token.

| Token | Value | Use |
| --- | ---: | --- |
| space.xs | 4 | Related text lines, small icon/control separation |
| space.sm | 8 | Compact row padding, toolbar/control gaps |
| space.md | 12 | Regular row horizontal padding, compact group inset |
| space.lg | 16 | Default content inset, label/action separation |
| space.xl | 24 | Section separation, spacious panel inset |
| space.2xl | 32 | Major groups and spacious page margins |
| space.3xl | 48 | Distinct page-level regions only |

Target control sizes: compact row/input/button 28 pt, regular 32 pt, prominent
40 pt; toolbar 44 pt stays, inline icon hit box 24 pt, toolbar icon hit box
28 pt, collapsed rail tile 36 pt. Keep the 56 pt collapsed rail and 220 pt
expanded default; normalize the 350 pt maximum to 352 and settings navigation
186 to 188 pt. The 68 pt traffic-light reserve is a platform-geometry token
rather than a gap. Existing user-resized widths, native safe areas, text
measurement/line metrics, 1-device-pixel separators, and interpolated animation
positions are not arbitrary layout spacing; document them as measured or
platform-derived exceptions. Do not snap live drag or animation every 4 pt.
Keep geometry constants synchronized with native sibling constraints.

### 10.2 Type and icon hierarchy

Use the macOS system face via the Blood host, with semantic type roles (size /
target line height / weight). Use actual font metrics and validate text fits;
line heights are layout targets, not a claim that the current Blood API exposes
an explicit line-height setter. Respect text scaling and scripts needing taller
line metrics.

| Role | Size / line height (pt) | Weight and usage |
| --- | --- | --- |
| Caption / metadata | 11 / 16 | Regular, secondary text; never critical instructions |
| Compact body | 12 / 16 | Regular; inspector, dense rows |
| Body / control | 13 / 20 | Regular; medium for action labels, selected rows |
| Section | 14 / 20 | Semibold, sentence case |
| Page title | 20 / 28 | Semibold, one per main region |
| Display | 24 / 32 | Semibold, rare empty-state/onboarding headline |

Use monospaced/tabular figures where alignment conveys meaning (logs, metrics,
code), not for all UI copy. Align icon slots and label baselines across rows;
leading alignment for prose, trailing for comparable values. Do not use
uppercase, tiny text or colour alone to manufacture hierarchy. Remove duplicate
headings where the navigation label already supplies context.

Use SF Symbols for macOS chrome: regular-weight monochrome glyphs, semantic
names, consistent 16 pt slot/glyph target for regular controls, 12 pt inline,
20 pt for prominent rail icons. Reserve filled/stronger-weight symbols for a
selected or meaningful state. Use the same symbol and accessible action name
for the same action everywhere. Allow native optical alignment inside a fixed
slot; do not pad each symbol differently to compensate. Favicons, app icons
and data visualizations are identity/content, not substitute action glyphs.
Icon-only actions need a tooltip and accessible name, and unfamiliar actions
need visible copy. Avoid mixed emoji, imagery and icon stroke styles in chrome.

### 10.3 Colour, surface, elevation and states

Retain the teal accent and the native material modes. Introduce semantic
foreground, surface, border, focus and state roles instead of repeating literal
colours in apps. Current palette has extremely faint dark hover (1.8%),
selection (3.6%) and divider (2.4%) overlays; these must be tested against
real composited glass, not judged solely on RGBA values.

Candidate starting tokens (opaque fallback/reference surface, sRGB):

| Role | Dark | Light |
| --- | --- | --- |
| surface.base | #171C23 | #F5F7FA |
| text.primary | #F4F8FC | #16202C |
| text.secondary | #D4DCE6 | #36485C |
| text.tertiary | #AAB8C8 | #526478 |
| accent / focus | #7EE8DA | #0E7569 |
| danger | #F87171 | #B91C1C |
| warning | #FBBF24 | #92400E |
| success | #86EFAC | #166534 |
| border.control | #8191A3 | #687A8B |

The above foregrounds have at least 4.5:1 contrast on their respective opaque
reference backgrounds (control boundary at least 3:1). These calculations do
not certify the translucent materials, state fills or arbitrary backdrop
combinations; measure rendered colours in light/dark, bright/dark/busy
wallpapers and Reduce Transparency. Use a more opaque local backing when
needed. Aim for 4.5:1 for normal meaningful text and 3:1 for meaningful
control boundaries and indicators; test focus visibly against adjacent colours.

Start neutral overlays at dark white / light ink (#16202C), 6% hover, 12%
pressed, 10% selected; retain selected identity during hover/press (dedicated
combined variant, rather than replacing selection with neutral hover). Use
semantic accent tint at 12% for selected/secondary emphasis, and an accent
solid with contrasting on-accent text (#171C23 dark / #FFFFFF light) for the
single prominent primary action. Warning/danger/success tint 12% with readable
semantic text plus icon/label; success remains quiet unless important. Define
a distinct disabled treatment with an accessible disabled state and no click
dispatch; never confuse disabled with ordinary secondary metadata. Focus uses
an explicit 2 pt high-contrast ring, independent of hover or selection;
validate host support and add a shared fallback if necessary. Disabled controls
may have lower contrast but explain the prerequisite when not obvious.

Use radii 4 (small badge), 8 (controls/rows/segments), 12 (group/banner), 16
(window/surface), and a computed half-height radius only for intentional pills.
Borderless resting navigation and ordinary rows; use one visible control
boundary for editable inputs, restrained hairlines for actual group boundaries.
Use no per-row shadows: E0 flush content, E1 native continuous glass chrome,
E2 only detached menus/popovers/sheets. E2 uses native platform elevation;
if a custom overlay needs fallback, start with 0/4/16 pt soft black at 20%
dark/12% light, then verify visually. No shadow on every nested card. Do not
simulate glass with repeated blur layers or permanent animations.

### 10.4 Current source audit → target redesign

Source inspection of `tokens.blood`, `components.blood`, `chrome.blood`,
and `shell.blood` identifies these concrete migrations. This covers the
shared primitives and shell, not every app-specific consumer or runtime state.

| Current implementation | Proposed change / rationale |
| --- | --- |
| `symbol_button` 28 pt with explicit focus; `mini_symbol_button` 22 pt with 6 pt radius; `rail_icon_tile` 34 pt with 9 pt radius | Keep 28; normalize mini to 24, rail to 36; all 8 pt radius and fixed symbol slots. Every action gets focus and accessible state; larger predictable targets. |
| `list_row` 32 pt with 10 pt padding/gap; `compact_row` 26 pt, radius 7, gap 8 | Regular 32/pad 12/gap 8; compact 28/pad 8/gap 8; both radius 8. Preserve full-row hit area, selected/check semantics and trailing slot. Shared baseline & alignment; explicit focus. |
| `setting_row` 12×10 pt pad, 2 pt text gap, 13.5 pt title, 10 pt radius and every value in a pill | 12×8 pt pad, 4 pt gap, 13/20 title, radius 8. Plain trailing value when passive; visible toggle, chevron, picker or action when interactive. Split passive/read-only from actionable rows; never register a no-op click. Avoid redundant hint. |
| `pill_button` compact 26 pt, 9 pt horizontal pad, 7 pt radius and 11.5/12.5 pt fonts; primary is faint tinted | Compact 28/8 pad and regular 32/12 pad, 8 pt radius, 12/13 pt labels. Strong primary variant, secondary/ghost/destructive variants, persistent selection/focus/disabled states. |
| `text_input` 26/32, 4/5 vertical pad, 8/10 horizontal, 1 pt hairline | 28/32, vertical 4/4, horizontal 8/12, radius 8. Visible editable boundary, focus, invalid and disabled indicators; retain field text and native IME. Verify the existing Metal text-centering constraint and long labels. |
| `status_banner` 9×7 or 12×10 pad, 7/10 icon gap, 1.5 text gap, radius 9/10 | Compact 8/regular 12 pad, 8 icon gap, 4 text gap, radius 12. Strong exception state, one recovery action; ordinary connected status in a plain row. |
| `segment_icon_tab` vs `segment_text_tab`: 26 pt and radii 12 vs 8 | Both 28 or regular 32, radius 8, consistent selected/pressed/focus states. Logical group keyboard navigation and accessible selected state. |
| `title_label` 18; section labels 10/10.5 with irregular padding; `body_label` 12, 10×2 pad | Semantic roles above; use consistent parent inset and 4/8 pts for text grouping. Keep typography independent of incidental container padding. |
| `hairline` / `vsep` always 1 pt; very faint palette hairline | Explicit divider token, reference 1 device pixel where supported; only at meaningful boundaries. Separate field border and focus from decorative separator. |
| `monogram_badge` proportional radius and font; `site_badge` 18 pt with vivid hash colour and low-opacity sleeping treatment | 16/20 pt identity slots, radius 4/8, contrast-tested mono foreground chosen for each hash colour. Keep sleep meaning via non-colour indicator or label when needed; do not wash out essential identification. |
| `topbar_frame` padding 10; shelf bottom 6 and header gap 3; settings left pad 20, nav 186, body gap 6 | Toolbar pad 8, shelf bottom 8/header gap 4, settings inset 16/24, nav 188, body gap 8. Retain native light reserve, stage ownership, adaptive idle/event loop and explicit user-resize. |
| Palette shallow hover/press/selected contrast; only symbol/pill explicitly use `focus_for`, no general disabled variants | Centralize role-based state derivation and accessible interaction contract. Confirm actual host keyboard semantics rather than assume lack of `focus_for` proves a broken widget. |

Before/after layout concept for a preference section (illustrative, not a
screenshot of current Surffish):

```text
BEFORE                                AFTER
Connection                            Connection
[ Connection status: Connected ]      Connected · nas
[ Host ]             [ nas ]          Host                    nas ›
[ Local port ]       [ 1088 ]         Local port             1088 ›
[ Connect ] [ Disconnect ]            [ Disconnect ]
[ Everything is working normally ]    (one status; no repeated success copy)
```

Use the trailing affordance only where the whole row really opens an editor
(plain text for noneditable values). Preserve connection details, diagnostics
when requested, and confirmation if disconnect has consequences. If offline,
replace the existing status with failure/retry in the same region, not a second
card. Do not remove functionality in the name of visual simplicity.

### 10.5 Interaction and editing review

- **Affordance / mapping (Don Norman):** controls look and behave like their
  actual action. Place controls beside the object affected; use familiar
  Mac mappings and predictable keyboard shortcuts.
- **Feedback / constraints:** show pending, completed and failed results in
  the affected region. Disable impossible actions with an intelligible reason,
  keep destructive actions explicit, and support undo/recovery where feasible.
- **Don't Make Me Think (Steve Krug):** use descriptive verbs, natural order,
  visible current state, and one obvious next step. No hover-only critical
  action or unlabeled mystery icon. Observe a person performing the task
  without coaching; a pause to decode a control is an audit finding.
- **Subtraction:** challenge every label, border, card, icon, separator and
  competing action. Remove duplicates first, then consolidate overlapping
  controls. Preserve discoverability, meaningful data, error recovery and
  accessibility. One clear hierarchy, one primary action per region.

### 10.6 Delivery gate and implementation order

1. Inventory all shared components and app-owned deviations, every density,
   material and state (rest, hover, pressed, focus, selected, disabled,
   pending, empty, error/retry; combined states too). Record alignment,
   spacing, borders, gaps, hierarchy, semantic role and keyboard behaviour.
2. Introduce named layout/type/radius/state/elevation tokens in
   `tokens.blood`; migrate the shared components and scaffolds together.
   Preserve current call signatures through a transition where possible;
   add explicit variants instead of app-specific style literals. Document
   every intentional platform/measured exception. Verify Blood's pinned API
   before adding optional fields or relying on native focus/elevation support.
3. Audit one real settings page and one dense inspector as reference
   consumers; take before/after screenshots at identical window sizes and
   states. Show what was removed, why, which tokens changed, and what task
   became easier. Only then apply to other Fish apps. Keep the app-specific
   surfaces (web content, note editor, terminal grid, table data) distinct.
4. Add token/geometry and state regression tests alongside `ui_tests.blood`
   (no undocumented spacing literals in shared layout; no clipping at
   narrow/large size; focus and disabled activation behaviour where supported;
   stable loading slots). Real Mac pass: keyboard/VoiceOver, light/dark,
   Reduce Transparency, contrast, hover/selection combinations, scaled text,
   native views and live resize; check idle/render performance did not regress.
5. Deliver the audit table, updated token/type/icon spec, real before/after
   images, working redesigned screen, and checked/unchecked test results.
   Do not mark migration complete until the task works and visual/interaction
   checks pass. §9 remains mandatory. A document or mockup alone is not a
   completed redesign.

Additional inspiration: [Yasir Ahmad Noori's design audit prompt](https://fixupx.com/yasirahmadnoori/status/2137899655421956531)
(user-supplied prompt text; the linked post could not be independently read).
