# Fish Apps — Blood and FishKit migration architecture

**Status:** proposal for review, not an implementation or release.  
**Baseline:** Surffish [`9f58c827391c423a2626b68e490d47b633cca274`](https://github.com/PylotLight/Surffish/commit/9f58c827391c423a2626b68e490d47b633cca274), released-version metadata v0.3.0-beta.1; source reviewed 2026-12-25.  
**Companion document:** [Fish Apps Guide](../poc/fishkit/FISH_APPS_GUIDE.md) is the reference implementation guide. This document defines the portfolio architecture, adoption stages and release gates; individual app designs live in their respective repositories.

## 1. Goal and decision

Use Surffish as the working reference for a family of native, low-overhead Fish applications. Move business logic, state transitions and applicable UI to Blood, using one reusable FishKit presentation layer. Preserve each application's contracts, data and platform reach until the replacement proves parity. Do not translate Electron/React/Swift line by line; design around native window ownership and deterministic domain state. Do not rewrite a mature system library, game host, DB driver, or protocol implementation merely to reduce another language count.

Surffish is already the primary Blood application, not another candidate for an Electron rewrite. Its archived Electron app remains a useful behavioral comparison. The existing `poc/fishkit/` path is a working production reference despite its directory name; avoid moving it as part of this documentation initiative.

## 2. What the reference actually provides

| Source at the baseline | Role and reuse |
|---|---|
| [`kit/ui/package.blood`](../poc/fishkit/kit/ui/package.blood) and [component reference](../poc/fishkit/kit/ui/README.md) | Standalone `fishkit_ui` v0.1.0 using Blood `ui`, FFI and live relayout callback. First choice for desktop presentation. |
| [`tokens.blood`](../poc/fishkit/kit/ui/tokens.blood) | Palette, tone, glass material, theme adapter. Preserve system appearance and accessible contrast. |
| [`shell.blood`](../poc/fishkit/kit/ui/shell.blood), [`chrome.blood`](../poc/fishkit/kit/ui/chrome.blood) | `GlassShellState`, rail/shelf state, material cycling, layout helpers, 44pt toolbar/8pt content inset, adaptive poll waits. Do not inherit browser command IDs as the universal app protocol. |
| [`components.blood`](../poc/fishkit/kit/ui/components.blood) | Symbol/pill buttons, list and compact rows, preference rows, input, banner, segmented controls, labels, separators. Extend these with app-agnostic table/tree/split-pane contracts once a second consumer proves the need. |
| [`kit/core/`](../poc/fishkit/kit/core) | Pure Blood browser domain (tabs/history/library/omnibox/adblock/Bramble), settings and SSH/SOCKS5 parser and state. Selectively extract general settings envelope and proxy parser/state; do not make every app depend on browser-specific code or share one mutable preferences file. |
| [`window/main.blood`](../poc/fishkit/window/main.blood) | Application-specific State, Msg, reducer, effects, rendering, dispatch, native completion sync, headless layout tests. Use the pattern; don't copy 3,000 lines of browser behavior into other apps. |
| [`window/package.blood`](../poc/fishkit/window/package.blood) / [`PageHost.m`](../poc/fishkit/window/PageHost.m) | Explicit allowlisted FFI; native WebKit page host, AppKit menu/lifecycle, system frameworks including Security/LocalAuthentication. Keep browser-specific host in Surffish. Extract only proven minimal native primitives. |
| [`examples/status/main.swift`](../poc/fishkit/examples/status/main.swift) / [`core/lib.blood`](../poc/fishkit/core/lib.blood) | Small Swift host invoking Blood staticlib, alternative for platform lifecycle features such as status/menu only. Not a second universal UI runtime. |
| [`lab.sh`](../poc/fishkit/lab.sh), [`scripts/dist-mac-blood.ts`](../scripts/dist-mac-blood.ts) | Checksum-pinned bootstrap, local check/test/build/audit, arm64 bundle assembly and signing; template for each app's testing and packaging. |
| [`docs/fishkit-manual-checklist.md`](fishkit-manual-checklist.md), [`TESTS.md`](../poc/fishkit/TESTS.md), [`RESULTS.md`](../poc/fishkit/RESULTS.md) | Headless evidence and real-window acceptance remain separate. The checked-in checklist still marks real-window cases pending; do not treat the documented beta as proof all controls/accessibility or data migrations work. |

### Version and risk policy (mandatory)

- Pin the **actual** Blood toolchain used at this baseline: `lab.sh` installs 0.0.22, and [`package.lock`](../poc/fishkit/package.lock) locks `ui` and `abi` to commit [`0d07ddcf89721ce27cff19f8a346029fc0f28937`](https://github.com/anomalyco/blood/commit/0d07ddcf89721ce27cff19f8a346029fc0f28937) (UI ref `v0.0.22`). Older FishKit design/README text mentions 0.0.19; prefer the executable build script and lock over stale prose. A compiler upgrade is an explicit, suite-tested change, never automatic to `dev`.
- [Blood's pinned README](https://github.com/anomalyco/blood/blob/0d07ddcf89721ce27cff19f8a346029fc0f28937/README.md) identifies early pre-alpha, no compatibility guarantee and known ownership-check gaps. The [HTTP library](https://github.com/anomalyco/blood/blob/0d07ddcf89721ce27cff19f8a346029fc0f28937/pkg/http/README.md) and crypto explicitly say they are unaudited and unsuitable for production. Use audited, OS-trusted or existing mature libraries for TLS, authentication, encryption, signing, SSH host verification and secrets; don't use Blood's experimental crypto to replace existing wire formats.
- Apple silicon macOS 15.4+ is Surffish's target, with Liquid Glass on macOS 26 and supported fallbacks. Linux/Windows/mobile are independent targets: preserve existing supported builds until real CI and installed smoke tests prove a replacement. Upstream native UI support does not imply every platform/API is production-ready.
- Dependency licenses and native framework availability must be checked at the pinned revision. Keep existing signing identities, bundle IDs and data locations stable for production updates. A separate beta bundle/data profile is safer during parallel testing; test the actual upgrade path before switching the identifier back.

## 3. Target package graph and ownership

Start with a pinned copy or path dependency of the actual FishKit UI source on a bounded second-consumer POC, retaining license and upstream source hash. The existing FishKit README intentionally calls for extraction after a second small app consumes it; don't invent an already-published FishKit dependency. Once the second app's tests and UI parity gates pass, propose a dedicated shared package release, with a compatibility matrix and a manifest/lock entry pinned by both repos. Consumers update deliberately, not a floating submodule branch. No requirement for a monorepo; each application keeps its release lifecycle.

```
app workspace
  app_core        typed models, reducers, policies, versioned DTOs; no UI or FFI
  app_services    typed service interfaces; fake/in-memory test providers
  app_ui          app State, Msg, draw, effect dispatch; desktop projects only
  app_native      optional small ABI and native SDK/OS adapters
  app_cli         headless entry points and protocol integration, when appropriate
  fishkit_ui      shared tokens, shell, primitives, deterministic layout tests
  fishkit_common  selective general packages after extraction is proved
```

These are proposed responsibilities, not existing package names other than `fishkit_ui`. Every app owns its top-level reducer, domain model, versioned persistence, and app-specific components; it may use the generic kit, not depend on Surffish application state. For headless servers/CLIs, omit `app_ui` and FishKit entirely. Browser-served dashboards may need a maintained web UI, independently of a native client.

### Native boundary

- Core policies operate over typed service interfaces (filesystem, clock, network, credential vault, DB, task runner, notifications) with fake providers. Reducers are deterministic and return explicit effect intents; translate native results into typed messages.
- For operations not supported safely in Blood, keep the existing mature implementation behind a narrow C ABI or supervised IPC. Never expose an arbitrary pointer, script, shell command or privileged file operation to rendering code. Validate lengths, lifetime/ownership, callbacks, cancellation, errors and multi-thread delivery. FFI allowlists belong in `package.blood`.
- Native UI is limited to capabilities requiring the OS: AppKit window lifecycle/status item, file picker, accessibility/input integration, Keychain/Touch ID, native editors/PDF/WebKit when needed. Host on the main thread; background I/O/protocol work never blocks drawing. Use a UI wake event (the reference `FISH_EV_WAKE` / `FISH_EV_CMD` mechanism), generation IDs and revision counters to avoid stale callbacks and perpetual copy/polling loops.
- Treat Native SDK or legacy subprocess support as an explicit boundary ticket, not accidental permanent duplication. Define the test that permits retiring it; if a Blood package is pre-alpha or lacks contract/security parity, keep the adapter.

### UI and responsiveness contract

- Ports use `GlassShellState` only if a rail/inspector matches the workflow; menu bar utilities use native status anchor/appropriate overlay rather than a fake browser rail.
- Build with real `scene.step_host_with`/HostText and `present`; headless `ui.FakeShell`/OutlineText only for geometry and state assertions. Render theme tokens, keyboard shortcuts, accessibility labels and focus indicators by default. Test VoiceOver, IME, clipboard, menus, live resize, Retina, dark/light, reduced motion and transparency, not just screenshots.
- Present a lightweight first frame, then restore expensive metadata, file trees, connections/plugins or native views lazily. Coalesce events and move expensive IO off the UI thread; keep durable writes debounced and recoverable, never a main-thread `Fs.write` loop or a busy 16 ms idle tick.
- Adopt adaptive polling with immediate native wakeups, animation cadence only while animating, a visible telemetry refresh where relevant, 5–30s idle timeout. Skip scene step when no events, dirty state or animation. Use `FISHKIT_PERF=1`-style marks for first-present and first-usable, measure CPU idle with background activity distinguished, and compare old/new app under controlled fixture workloads. Reference targets of <150ms first frame and ~0% idle host CPU are aspirations to verify, not measured guarantees for each app. Budget transfer throughput/scroll latency separately.

### Data, credentials and compatibility

Each app gets separate bundle and Application Support paths; never adopt Surffish's `~/Library/Application Support/FishKit` wholesale. Record actual legacy schemas, filename locations, SQLite/WAL behavior, sync/remote API formats, user preferences and secret identifiers. Use transaction/atomic migrations on copies with a reported schema version, backups and dry-run validation. Maintain import/export and old/new side-by-side read compatibility where feasible, no destructive conversion as part of first launch. If dual writers cannot be safe, use explicit handoff/read-only migration and block simultaneous writes.

Secrets remain in Keychain/OS storage or existing audited service layers; don't move secrets to JSON, logs, fixture snapshots or shell args. Never use a real vault, account, production server, database, or game save in an automated acceptance fixture. Preserve trust semantics and promptly fail closed (no automatic silent TLS/proxy downgrade). Use bounded, cancellable IO with stable request IDs; redact diagnostic logs and test failure recovery.

## 4. Portfolio adoption sequence

This is a recommended dependency/learning order rather than a release calendar; work streams can prepare fixtures in parallel while keeping each app independently releasable.

| Stage | Candidate / gate | Why |
|---|---|---|
| 0 | Surffish reference audit and manual shell/packaging matrix | Stabilize the pinned toolchain and define a shared shell contract; record evidence, not just a green build. Fix common components once, not across eight copies. |
| 1 | Blobfish read-only container/blob browser slice | Prove table/tree/inspector primitives and cancellable long-running effects in a non-browser desktop app. Keep cloud auth/HTTP behind mature adapter. Once shell passes, extract FishKit UI package. |
| 2 | Rowfish connection + metadata + read-only query grid | Reuse desktop shell, virtualized rows and cancellable background jobs; preserve existing DB drivers and SSH semantics until each is parity-tested. Add mutations only after safeguards. |
| 3 | Inkfish note list + editor + local persistence | Reuse panels and controls; editor keyboard/IME, crash recovery and sync/encryption are deliberate gating spikes, not generic components. Keep existing readers and mobile interoperability. |
| 4 | Desktop companions and device panels | Native menu/status lifecycle, live event reconciliation, command round-trip and device/API compatibility. Keep web/panel/service deployment shape where required. Contract parity comes before GUI migration. |
| 5 | NoitaForge companion and CLI | Use shared desktop shell for setup, tools and status. Existing lifted engine/runtime, platform SDKs, Steam/game integration remain on explicit tested ABI/CLI boundaries; port pure orchestrator logic incrementally. |
| 6 | ShowFlow and ask-mcp service/CLI tracks | Use Blood domain logic, typed services, deterministic tests and CLI/build conventions, not macOS chrome in a Linux container. Keep current audited network/auth/MCP interoperability and deployment artifacts until genuine parity. |

The practical second consumer need only be a read-only shell with a fake adapter. A full Blobfish rebuild is **not** a dependency for starting every other domain POC. A small utility can be substituted if it exercises the same shared shell contract faster. Use measured evidence to revise the order.

## 5. Standard milestone gates for every repo

| Milestone | Deliverables | Exit criterion |
|---|---|---|
| D0 Inventory | Source/commit baseline, feature and data inventory, platform/release constraints, contract fixtures, test command map | Maintainer approves scope and non-goals. No code changes in design branch. |
| P0 Feasibility | Pin compiler + lock; minimal native or headless entry point; approved reusable components; spike risky APIs on disposable data; fallback explicitly chosen | Local check/test/build, distribution shape, representative integration and performance measurement. Record failures rather than promise parity. |
| P1 Vertical slice | Typed models, reducer/effects or headless service, fake provider, read-only existing data/endpoint integration, theme and state restoration | Contract fixture replay + actual entrypoint smoke; no side effects in legacy data. |
| P2 Parity | Feature checklist delivered in small slices; cancellable IO and security boundaries; compatibility tests across original and replacement | Representative happy, edge and failure paths pass on all promised platforms. Migrations on copies are independently verified. |
| P3 Parallel beta | Separate profile/bundle or deployment tag; importer dry-run and reversible backup; performance/size baseline; CI and artifact checks | Installed-application/manual matrix or staging environment tests, no credential/data loss. Signed identity compatibility where relevant. Legacy fallback remains available. |
| P4 Cutover | Release notes, rollback plan, stable bundle/CLI/API identity, user-approved release | Restore/rollback exercise, data integrity and cross-version clients proven. Only now archive, never destroy, old implementation. |

Each implementation milestone has explicit unit/contract, integration, negative-case and manual checks. Reuse the test pattern from Surffish: Blood unit/property tests and FakeShell for pure logic/layout; native/CLI fixture probes for host contracts; GUI/IME/real release tests on supported machines. Avoid repeated CI on design-only work: verify docs by readback; `[skip ci]` commits on review branches, no workflow dispatch. Later implementation should run focused local checks before a deliberate CI batch. Preserve current repo-specific release conventions (no version bump/tag/release until authorized).

## 6. Cross-repository shared-component extraction checklist

1. Capture the Surffish baseline version, license, compiler checksum and fixtures. Freeze UI API for second consumer; select small needed extension instead of copying browser features.
2. Agree package boundary and naming, keep pure common modules separate from application-specific `fishkit_core` browser state and macOS UI. Add a test suite for any shared tree/grid, button or panel primitive including long labels, focus, selection, compact mode and disabled/error states.
3. Publish a versioned shared package only after two applications pass their contracts at the same pin. Include manifest lock, changelog, migration notes, ownership and test matrix. Initially maintain backwards compatibility within that pin; no auto-upgrade of consumers.
4. Extract native helper only when multiple apps need the same capability and it has an audited ABI; do not put one huge Objective-C host in every bundle. Keep per-app FFI allowlists, explicit data ownership, stable IDs and platform tests.
5. Use common build/bootstrap conventions: checksum-pinned toolchain; deterministic workspace check/test; build release artifact; audit architecture/imports/signature/manifest; verify on a clean install. Keep per-app actual bundle IDs, icons, entitlements, signing and packaging. Never copy private signing material into a repo.
6. Track an app's progress with its repo-specific `docs/BLOOD_REWRITE_DESIGN.md` and phase checklist, test evidence, known gaps and rollback conditions. Record upstream blockers with reproducible small fixtures and maintain local adapter; do not rely on a speculative upstream fix.

## 7. Immediate next steps

Review and approve the per-repository designs, choose the first low-risk desktop consumer and run its P0 using disposable data and the exact 0.0.22 pin. Run Surffish's existing manual shell/packaging checklist in parallel on a Mac. Do not proceed to new production credentials or user-data migration until the relevant security, interoperability and rollback gates pass. Keep feature work, cutovers and releases as separate authorized steps.

No runtime code, configuration, CI workflow, version, release, or user data is changed by this proposal.
