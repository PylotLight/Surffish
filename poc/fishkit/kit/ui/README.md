# `fishkit_ui` — Reusable macOS Liquid Glass UI Kit

`fishkit_ui` is a standalone Blood UI package over `pkg/ui` with zero browser
(`fishkit_core`) dependencies. It powers Surffish and can be depended on by any
other macOS desktop app built on Blood + Metal.

## Modules

- **`tokens.blood`** — Color palette (`Dark` / `Light`), tones (`IconTone`,
  `ButtonTone`, `BannerTone`), `ControlSize` (`Compact` / `Regular`),
  `GlassMaterial` (`Regular` / `Clear` / `Frost` / `Opaque`), `glass_knobs`,
  and local `fnv1a_hash`.
- **`chrome.blood`** — Window geometry constants (`TOOLBAR_HEIGHT`,
  `TRAFFIC_LIGHTS_W`, `RAIL_COLLAPSED_W`, `RAIL_WIDTH_MIN`/`MAX`/`DEFAULT`,
  `SHELF_OPEN_W`, `CONTENT_INSET`), `clamp_rail_width`, `rail_hover_expanded`,
  framerate-independent width animation (`step_width_anim_dt`), `content_rect`,
  truncation/monogram helpers, and native event codes.
- **`components.blood`** — Borderless Liquid Glass primitives:
  `symbol_button`, `mini_symbol_button`, `rail_icon_tile`, `list_row`,
  `compact_row`, `setting_row`, `pill_button`, `text_input`, `status_banner`,
  `segment_icon_tab`, `segment_text_tab`, `section_label`,
  `compact_section_label`, `body_label`, `title_label`, `hairline`, `vsep`,
  `monogram_badge`, `site_badge`, and `site_badge_color`.
- **`shell.blood`** — Reusable app shell state (`GlassShellState` with
  sidebar/shelf animation & hover-peek hysteresis), `glass_window_apply`, and
  layout scaffolds (`topbar_frame`, `inspector_frame`, `settings_frame`).

## Quick Start

Add `fishkit_ui` as a path dependency in your app's `package.blood`:

```blood
Package {
    name: "my_app"
    entry: "my_app.main"
    deps: [
        Dep { name: "ui", source: .Blood, allow_ffi: true, allow_callbacks: ["blood_ui_live_relayout_cb"] }
        Dep { name: "fishkit_ui", source: .Path { path: "../fishkit/kit/ui" }, allow_ffi: true }
    ]
}
```

Minimal window entrypoint using live CoreText measurement (`step_host_with`)
and native macOS glass:

```blood
namespace my_app

enum Msg { ToggleRail, ToggleShelf }

struct State {
    shell: fishkit_ui.GlassShellState = fishkit_ui.GlassShellState.new(true, 220.0, 0u32)
}

fn draw(s: State, mut v: ui.View<Msg>) {
    let theme = ui.tokens.Theme.Dark
    v.col("root", ui.Box.fill()) { mut v =>
        fishkit_ui.topbar_frame(mut v) { mut v =>
            v.spacer("sp", .Fill, .Hug)
            fishkit_ui.symbol_button(mut v, "shelf", "sidebar.right", "Inspector", .Muted, s.shell.shelf_open, theme, .ToggleShelf)
        }
        v.row("body", ui.Box.fill()) { mut v =>
            v.col("stage", ui.Box.fill().with_pad_all(16.0)) { mut v =>
                fishkit_ui.title_label(mut v, "h", "Hello Liquid Glass", theme)
            }
            if s.shell.shelf_open {
                fishkit_ui.inspector_frame(mut v, s.shell.right_w(), |mut v| {
                    fishkit_ui.segment_text_tab(mut v, "tab0", "Details", true, theme, .ToggleShelf)
                }, |mut v| {
                    fishkit_ui.compact_section_label(mut v, "s0", "INFO", theme)
                    fishkit_ui.compact_row(mut v, "r0", "sparkles", "Ready", "OK", false, true, false, theme, .ToggleRail)
                })
            }
        }
    }
}

pub fn main() -> u8 {
    provide { ui.WindowHost } {
        let sh = ui.Window.open(960.0, 640.0, "My App", ui.tokens.Theme.Dark, .Standard { tabbed: true })
        if !sh.is_open() { return 1u8 }
        defer sh.close()
        let _ = fishkit_ui.glass_window_apply(mut sh, .Regular, .Dark)
        let s = State {}
        let scene = ui.Scene.new<Msg>(960.0, 640.0)
        let _ = scene.step_host_with(s, mut sh, draw)
        0u8
    }
}
```

## Layout & Typography Notes

- Always render live macOS windows with `scene.step_host_with(s, mut sh, draw)`
  so CoreText (`HostText`) measures every label accurately; keep
  `ui.OutlineText {}` strictly for headless `FakeShell` tests (and as the dummy
  parameter passed to `Window.poll_window`).
- Single-line `text_input` keeps inner height `h - pad.top - pad.bottom` at or
  below `font_size_pt * 2.2` (`RUN_WRAP_HEIGHT_RATIO`) so Metal vertically
  centers text instead of switching to top-aligned multiline wrapping.
