# Design: split the `App.tsx` monolith

Status: **implemented.** The original proposal and baseline are preserved below.
The split keeps `App.tsx` as the only mount entry point. The store owns the
shared signals and includes the feed refresh, proxy startup and route-exclusion
operations used by hydration. Store actions encapsulate mutations of the space
ID counter, resize drags and settings jump sequence. Helpers that read
preferences, including address resolution and clock formatting, live in
`helpers.ts`. The AI message sequence stays private to its send helper.
Test IDs, signal keys and persistence formats are preserved.

## 1. Current state (verified 2026-12-22)

- `poc/nsh/App.tsx` is **21,162 lines, 563 top-level declarations**.
- It contains, in order: imports (lines 1–55); types and pure helpers
  (58–~4,000); module-level `signal(...)` state interleaved with the
  helpers that read/write it (711–~4,300); presentational components
  (4,127–5,700); `NewTabView` (5,724–7,700); settings support components
  (7,701–8,203); `SettingsPanel` (8,207–13,374, ~5,200 lines); the `App`
  component (13,375–21,162, ~7,800 lines); `mount(...)` at the very end.
- The bundler already resolves relative imports, assets and the shared
  `../../src/shared/*` modules (see existing imports at the top of
  `App.tsx`), and `poc/nsh/tsconfig.json` includes `**/*.ts` / `**/*.tsx`
  under `poc/nsh/`. New modules under `poc/nsh/src/` are picked up
  automatically. No `noUnusedLocals` is set in `.nsh/tsconfig.json`, so
  generated imports are type-safe even before pruning.
- Baseline gates on this state (all green): `cargo check`/`cargo test`
  (29/29), `nsh check`, headless `nsh test` (145/145),
  `nsh test --target macos fixtures/Visual.test.tsx`, `bun fmt --check`,
  `bun lint`, `bun run typecheck`, `bun run test` (1243 pass).
- Do **not** touch `poc/nsh/ext/**` (Rust) for this refactor. Do not
  rename any `testID`, signal key (`surffish.*`), storage format, or
  native command/event name.

## 2. Target architecture

New directory `poc/nsh/src/`. `App.tsx` stays the composition root and
the only file that calls `mount(...)`.

| Module               | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Imports                                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/types.ts`       | Every `interface` / `type` alias currently in `App.tsx` (`Tab`, `Navigation`, `Palette`, `Bookmark`, `InstalledExtension`, `FeedEntry`, `ToolbarButtonDef`, …).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | none                                                                                                                                       |
| `src/crash.ts`       | Crash bookkeeping: `MAX_AUTO_RELOADS`, `CRASH_LOOP_WINDOW_MS`, `emptyCrashRecord`, `recentTimes`, `recordCrash`, `recordAutoReload`, `canAutoReload`, `CRASH_REASONS`, `crashReasonLabel`. Pure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `types`                                                                                                                                    |
| `src/wake.ts`        | Wake-snapshot parsing: `parseWakeState`, `parseStoredWakeState`, `sameWakePage`, `WakeField`/`WakeState` types (or keep those types in `types.ts`). Pure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `types`                                                                                                                                    |
| `src/util.ts`        | Pure helpers only: URL/search (`cleanLinkUrl`, tracking params, keyword engines, `parseKeywordSearch`, `buildKeywordSearchUrl`), HTTPS-only upgrade, Cloudflare challenge, external-protocol resolution, `addressTarget`, `prerenderUrlSkip`, `sameNavigationUrl`, ad-block rule parsing (`parseAdblockRule`/`parseAdblockList`/`applyAdblockOptions`/`splitAdblockLine`), feed parsing (`parseFeed`, `decodeFeedEntities`, `feedTagText`, `discoverFeedLinks`), site-route parsing (`normalizeSiteRoutePattern`, `parseSiteRoutes`, …), import parsing (`parseImportTree`, `parseImportHistory`, `parseSiteDataList`, `mergeImportedBookmarks`, …), clock/zone helpers (`formatClock`, `zoneTime`, `manualZoneOffset`, `manualZoneClock`, `weatherGlyph`, …), formatting (`formatStorageBytes`, `describeSiteData`, `savedChoicesForHost` — move the last two only if they stay pure), `escapeRegExp`, `ipv4Parts`, `isLocalOrPrivateHost`, `normalizeHttpsExceptions`, `hostMatches`, `isTrackingParam`, `decodeParamName`. | `types` (+ `nsh` only if a helper needs it)                                                                                                |
| `src/theme.ts`       | `Theme`, `Palette`, `PALETTES`, `withAlpha`, `opaque`, `pal()`, `glassSurface`, `scrimStyle`, frame/mini opacity signals and their setters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `types`, `state` (only the signals `theme`, `frameOpacity`, `miniOpacity`, `reduceTransparency`)                                           |
| `src/state.ts`       | **The store.** Every module-level `signal(...)` and bare `let` module state in `App.tsx`, plus the setters that only manipulate signals and call `persist()` (`setFrameOpacity`, `setTheme`-style setters, `setToolbarLayoutState`, `setHttpsOnly`, …), plus `persist()` itself and `hydrate()` (currently `App.tsx:2507–2929`). Owns all `surffish.*` storage keys.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `types`, `util`, `nsh` (`signal`, `Storage`)                                                                                               |
| `src/helpers.ts`     | Signal-mutating domain helpers that do not render: history/recording (`recordHistory`, `pruneHistory` if it touches state), feeds (`refreshFeed`, `addFeed`, `removeFeed`, `markFeedRead`, `discoverFeedsForPage`, `persistFeeds`), watchers (`recordDigest`, `checkClosedWatcher`, `toggleWatch`, …), tab groups (`orderedTabsOf`, `faviconMapOf`, `rememberFavicon`, group rename), toolbar layout (`toolbarSideButtons`, `moveToolbarButton`, …), search keywords (`addSearchKeyword`, `removeSearchKeyword`), HTTPS exceptions (`addHttpsException`, `upgradeForHttpsOnly`), site routes (`addSiteRouteFrom`, `setSiteRoutes`, `withSiteRouteForPattern`), extensions registry ops, updates (`checkUpdates`, `notifyAppUpdate`, …), SSH/proxy ops (`startSshTunnel`, `stopSshTunnel`, `retrySshTunnel`, `setProxyKillEnabled`, …), `sendAiMessage`, `buildHar`/`recordNetwork`, import apply (`mergeImportedHistory`, `importErrorMessage`, … if state-touching), `quickUnlock*` helpers.                                 | `types`, `util`, `state`, native bindings (`SshProxy`, `WebExtensions`, `BrowserImport`, `SiteData`, `Notifications`, `checkForUpdate`, …) |
| `src/native.tsx`     | `TabWeb` and `SymbolIcon` native-component definitions (currently `App.tsx:264–382`). They use only `nsh` APIs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `nsh`                                                                                                                                      |
| `src/components.tsx` | Presentational / row components: `FrameTooltip`, `FrameButton`, `ExtensionButton`, `TabMark`, `TabStrip`, `GroupHeader`, `TabRow`, `ShelfSegmentTabs`, `ToolbarSettingsRow`, `DiagnosticsTabRow`, `SwipeHintBadge`, `SettingRow`, `StyledSwitch`, `SiteDataRowView`, `SiteRouteRowView`, `ImportSourceRowView`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `types`, `util`, `state`, `helpers`, `theme`, `native`, `nsh`, `nsh/base`                                                                  |
| `src/newtab.tsx`     | `NewTabView` (currently `App.tsx:5724–7700`) and any local constants it alone uses.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `types`, `util`, `state`, `helpers`, `theme`, `components`, `nsh` (+ existing asset imports)                                               |
| `src/settings.tsx`   | `SettingsPanel` (currently `App.tsx:8207–13374`) and `SETTINGS_SECTIONS` / `SETTINGS_GROUPS` (currently `App.tsx:8184–8204`). Keep the existing props interface unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `types`, `util`, `state`, `helpers`, `theme`, `components`, `nsh`, `nsh/base`                                                              |
| `App.tsx` (root)     | `offlinePhotos` (or move with `newtab.tsx`), the `App` component (currently `App.tsx:13375–21162`), and `mount(...)`. It imports everything above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | all of the above                                                                                                                           |

### Layering rules (no cycles)

```
types  ←  crash, wake, util, theme, state, helpers, native, components, newtab, settings, App
util   ←  state, helpers, components, newtab, settings, App     (util imports ONLY types)
crash/wake ← state, helpers, App
theme  ←  components, newtab, settings, App                     (theme imports ONLY state signals)
state  ←  theme, helpers, components, newtab, settings, App     (state imports types, util, nsh — NEVER helpers/theme/components)
helpers ← components, newtab, settings, App                     (helpers imports types, util, state, native bindings — NEVER components)
native ←  components, App
components ← newtab, settings, App
```

If a block you are moving references a name from a "lower" layer that
does not exist yet, the block belongs in a higher layer. When in doubt,
leave the block in `App.tsx` until the layer it needs exists — a smaller
`App.tsx` is not worth a cycle.

## 3. Mechanical extraction method

1. Parse `App.tsx` into top-level declaration blocks: a block starts at a
   line matching `^(function|const|let|interface|type|class)\s+Name` and
   runs to the line before the next such declaration (trim trailing blank
   lines). The `mount(...)` call at the end is **not** a declaration and
   stays in `App.tsx`. Keep the file-header comment in `App.tsx`.
2. Move blocks per the table in §2. Add `export` to every moved
   declaration (for `const`/`let`/`function`/`interface`/`type`).
3. In each new module, generate imports for every identifier the moved
   text references that is defined in another module: value imports for
   `const`/`let`/`function` declarations, `import type { … }` for
   `interface`/`type` declarations. Scan with word boundaries; false
   positives (property names) are harmless for typecheck and are pruned
   in the cleanup pass.
4. In `App.tsx`, replace each moved block with an import of the moved
   names from the new module. Preserve the existing import block order
   style (nsh → nsh/* → native crate → relative).
5. Run `bun fmt` on every touched file, then `nsh check`. Fix errors
   iteratively; do not "fix" by changing behaviour.
6. Prune unused imports with `bun lint` guidance, then re-run
   `nsh check`.

## 4. Extraction order (verify after every stage)

1. **Types + pure leaves:** `types.ts`, `crash.ts`, `wake.ts`,
   `native.tsx`. Gate: `nsh check`, headless `nsh test`.
2. **Pure helpers:** `util.ts`. Audit each candidate block first: if it
   reads/writes a signal, touches `Storage`, or calls a native binding,
   defer it to `helpers.ts`/`state.ts`. Gate: `nsh check`, headless
   `nsh test`.
3. **Store:** `theme.ts` then `state.ts` (signals, setters, `persist`,
   `hydrate`). Find `hydrate()`'s call site in `App` (it runs in an
   effect) and keep that effect in `App.tsx`; only the function moves.
   Gate: `nsh check`, headless `nsh test`, then
   `nsh test --target macos fixtures/Visual.test.tsx`.
4. **Domain helpers:** `helpers.ts`. Gate: `nsh check`, headless
   `nsh test`.
5. **Components:** `components.tsx`. Gate: `nsh check`, headless
   `nsh test`, Visual fixture.
6. **Screens:** `newtab.tsx`, then `settings.tsx`. Gate: `nsh check`,
   headless `nsh test`, Visual fixture, plus `ExtensionOptions` and
   `ExtensionClick` fixtures (extension UI paths).
7. **Final:** `App.tsx` is composition root only. Full gate set:
   `cargo check`/`cargo test`, `nsh check`, `nsh test`,
   `nsh test --target macos fixtures/Visual.test.tsx`,
   `bun fmt --check`, `bun lint`, `bun run typecheck`, `bun run test`.
   Then `nsh build --release` + `./app-bundle.sh`; stop any NSH processes.

## 5. Known traps (learned the hard way in this repo)

- `Each` only tracks signal reads made inside JSX attribute expressions;
  capturing an accessor value once in the render body goes stale. Do not
  "tidy" render bodies while moving components.
- Signal writes inside `effect`s need `queueMicrotask`.
- Native components (`TabWeb`, `SymbolIcon`) need explicit width/height.
- The `command(name, args)` helper is local to `App`; components that
  need it (e.g. extension actions) already take callbacks as props —
  keep that pattern, do not reach into `App` from a module.
- `TabWeb` event handlers (`onNavigation`, `onFavicon`, …) and the
  `tabRefs` map live in `App`; moving `TabWeb`'s _definition_ is safe,
  moving its _usages_ is not part of this design.
- `settingsJump` / `settingsJumpSeq` are module state used by
  `SettingsPanel` and `App`; keep them in `state.ts`.
- `hydrate()` must run before first render reads restored state — keep
  its effect call site and ordering untouched.
- `bun fmt` reformats whole files; run it only on files you touched.
- `bun run test` is an explicit file list; `bun test` picks up
  `poc/nsh/App.test.tsx` and fails on `nsh/test` resolution — never use it.
- Headless `nsh test` stubs `TabWeb`; real WebKit behaviour needs
  `--target macos` fixtures.

## 6. Out of scope

- Splitting the `App` component's render sections further (it stays one
  component in `App.tsx`; a follow-up design can break it into
  `frame.tsx` / `shelf.tsx` / `page.tsx` with props).
- Any behaviour, styling, persistence, or native (Rust) change.
- Editing `App.test.tsx` or fixtures except if an import path must move
  (it should not: `App.tsx` stays at `poc/nsh/App.tsx`).

## 7. Collecting and pushing

When the refactor is green, commit the pre-existing working-tree changes
plus this design and the split as one coherent set on `poc/nsh-app`
(currently `HEAD fd3d9a1`, 41 changed/untracked paths), then push with
plain `git` (the `~/.local/bin/git` wrapper tunnels PylotLight remotes
through the SOCKS5 forwarder; do not prefix env vars). Stop every
background NSH process started during the work before finishing.
