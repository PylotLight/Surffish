# Implementation queue

F0.5 passed its bounded headless checks. F1A and Swift F2 probes build;
F1B retained native controls. The F2 route decision is Blood-owned
FishWindow with FishKitLab as fallback. Automated checks pass; manual
checks in [COMPARE.md](COMPARE.md) remain open. F3's headless blocking probe (A01–A03 against real WebKit) passes and all
three hosts now own the shield, exceptions and diagnostics; app-level A
checks remain manual. The owned F4 extension probe and pinned F5 Bramble /
uBlock Origin Lite classification pass headlessly; their manual outcomes
remain open. F7's menu-bar utility builds and audits without WebKit, Blood
or Rust; S01 remains manual. F6 adds optional launch instrumentation, a
five-sample perf harness and a 100-transition P03 lifecycle test; P01/P02/P04
still need human workload and process-review evidence. F9's migration
inventory maps the NSH checklist, records gate decisions and proposes the
next bounded port. See [results](RESULTS.md) and [MIGRATION.md](MIGRATION.md).
Work in `poc/fishkit-lab`, under `poc/fishkit/`.
Each ticket is an assignment for one implementer. Finish or hand off the
current ticket before starting another; only one frame owner. No changes
to NSH, Electron, the installed SDK or other worktrees. No commit, push,
release, signing identity changes or system setup without maintainer approval.

## Copyable assignment

> Implement the next unblocked FishKit ticket only. Read `poc/fishkit/README.md`,
> `DESIGN.md`, `BUILD.md` and `TESTS.md`. Check the actual branch, dirty files
> and existing handoffs before editing. Preserve unrelated changes. Use Blood
> for policy and state, small ARC adapters for OS object lifetimes. No Rust,
> NSH runtime, Electron or production profiles. Never automate GUI input,
> permission prompts or system dialogs. Run the applicable headless checks;
> leave real-window checks pending human evidence. Stop owned processes.
> Return changed files, build inputs, exact commands, results, unresolved
> issues and the next ticket. Update only FishKit's evidence and ticket state.

## Runner contract

Extend `bash lab.sh <command>` from this directory. See [README](README.md)
for implemented commands. `verify` runs the automated suite. The table
describes goals; the audit trusts pinned toolchain internals, and the
report requires human observations. Keep root scripts untouched.

| Command    | Contract                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `doctor`   | Print host/SDK/compiler/package versions, architecture, missing dependencies and resolved paths. Never install silently.             |
| `build`    | Reproducible arm64 Lab bundle under `out/`, release by default, optional `--host appkit` or `--js` only when available.              |
| `audit`    | Check inputs, compile/link logs, archive origins, binary dependencies and bundled resources. Nonzero on Rust or unverifiable inputs. |
| `test`     | Offline, headless reducer, geometry, bridge, fixtures and policy tests. No launching a GUI.                                          |
| `fixtures` | Local loopback server on an ephemeral port, disposable state, bounded lifetime; stop on error and exit.                              |
| `report`   | Validate evidence records, distinguish skipped/unsupported from pass and summarise the decision gates.                               |

The bundle must run directly from Finder without Bun, a development server,
SSH, a framework checkout or an installed Blood compiler. Provide documented
manual scenario selection (menu or launch configuration in a test build),
never a remote automation endpoint.

## F0 — Clean build and provenance

**Own:** `tools/`, manifests, lock data, `.gitignore`, build guide, minimal
`lab/`. Check available Apple tools and compiler distribution. Pin versions,
origins, licensing, integrity data and paths. Prefer local isolated tooling;
if installation requires permission, document the blocker and finish the
runner and fixture contract. Build a minimal Blood binary, then a `ui`
counter in a standalone bundle with unique ID, version and usage metadata.
Record the transitive change between builds. Confirm no Cargo/Rust on PATH
is needed via a restricted build environment; inspect static archives and
link maps as well as `otool -L`. A clean link alone proves little.

**Exit:** B01–B03. Provide replay instructions from a clean checkout.
Stop for review on compiler failure or an unremovable Rust dependency.

## F0.5 — Browser state before renderer expansion (headless checks passed)

See `core/lib.blood`, `core/lifecycle_tests.blood` and `tests/main.swift`.
The two reusable slots support open, select, close, begin, cancel, complete
and rail toggle. Keep `bash lab.sh test` passing for both hosts. The Lab
uses the generated C header, while the Swift control runs independently.
The model bound and deliberately broken counterexample are in `RESULTS.md`.

## F1A — Blood-owned window, material and input

**Needs:** F0. **Own:** `kit/ui/`, `kit/mac/`, Lab window scenario.
Render reference geometry and a colored placeholder page. Enumerate the
actual pinned window APIs. Surface the selected material and fallback reason
in diagnostics. Demonstrate glass/vibrancy, opaque mode, live resize, focus,
rail and shelf. Implement the minimal child-container seam with a native
test view; verify it receives focus and leaves drag regions intact. Use the
AppKit control if the Blood host requires a renderer rewrite. Preserve a
reproducible patch with owner, version check and maintenance cost.

**Exit:** R01–R05. A synthetic screenshot cannot close a visual gate.

## F1B — Swift window and embedded Blood surface

Use `FishKitLab` beside `FishKitControl`. Probe a separately embedded Blood
sidebar only if the pinned renderer exposes a viable host seam. Check that
neither host steals page input. Keep the native controls if embedding needs
private APIs, a second event loop or a renderer fork.

## F2 — Two real tabs

**Needs:** F1 container. **Own:** `kit/web/`, ARC delegates, reducer,
loopback fixtures. Start with two distinct local pages. Add omnibox, tab
selection and close, history, popup requests, load failure recovery,
termination handling and persistent test profile. Instrument lifecycle
counts and geometry revisions. Keep the app usable offline.

**Exit:** W01–W05. If Blood `ui` fails, repeat the smallest failing case
with the AppKit control before proposing a framework change.

**Stop after F2 for a decision.** Suggested investigation limits: one day
each for F0 and F0.5, two each for F1A, F1B and F2. Preserve incomplete
results rather than extending the budget silently. Reject an embedding
route for broken overlay order, clipping, focus, IME, drag/drop or resize
after one bounded host change. If neither embedding direction works,
prefer Swift views + Blood core if the ABI passes. If the ABI fails,
keep the control for diagnosis and pause. Record the choice and local
patch burden before F3. No framework rewrite or automatic TSX pivot.

## F3 — Native blocking

**Needs:** F2. **Own:** rule manager, shield UI and resource fixtures.
Use unique request IDs, no caching, control resources and server request
counts. Check toggles and isolated exceptions before adding filter syntax.

**Exit:** A01–A03; retain fixture logs with the rule revision.

## F4 — Local WebExtensions

**Needs:** F2, after F3 in the single-owner queue. **Own:** extension
registry, WebKit delegates and owned extension fixture. Start with the
existing no-op manifest, then create a richer independent probe with a
content marker, message reply, toolbar icon, popup and options page.
Map capabilities with explicit denials. Exercise existing/new tabs and
clean unload. Record the first milestone verdict now.

**Exit:** X01–X04. No store, credentials or network required.

## F5 — Real extension compatibility

**Needs:** F3–F4. **Own:** opt-in fixture manifests and evidence.
Use maintainer-supplied, pinned local packages where available; record
version, source, hash and permitted test origins. Keep packages, vaults
and credentials out of Git. Run Bramble and uBlock Origin Lite separately
and together. Store download/install/update is a later independent claim.
Do not change third-party code to turn a failure into a pass.

**Exit:** X05–X09 classified individually, including blocked cases.
No credentials or missing fixture is a skip, never an inferred success.

## F6 — Hardening and cost

**Needs:** first milestone. **Own:** lifecycle counters, accessibility
review, performance harness and report. Replay the same data set on NSH and
the Lab, compare samples and profile any regression. Verify packaged restart,
profile isolation, reduced motion/transparency and teardown. Keep system
dialogs and live pointer/device tests human-only.

**Exit:** P01–P04 with baseline caveats and untested OS versions explicit.

## F7 — Reuse without a browser

**Needs:** F1, after core browser evidence. **Own:** `examples/status/`.
Build a menu bar-only utility using the same settings, theme and host services:
status item, popover, counter, settings, quit, relaunch. No WebKit page,
JS or background polling. Identify accidental browser dependencies. Extract
only code now used by both apps.

**Exit:** S01 and independent B03 audit.

## F8 — Optional TSX

**Needs:** pure Blood measurements. **Own:** `kit/js/`, JS-specific build
inputs, one isolated component. Implement the minimal bridge in the design.
Compare identical interactions and a small real NSH component port, including
changed lines and API gaps. Never block the Blood-only target on JS tools.

**Exit:** J01–J02 and independent B03 audit. Record keep/drop decision.

**Exit record:** J01–J02 pass under `bash lab.sh test-js` and the B03 audit
stays green with no app target linking the bridge. Bundle sizes, probe-level
interaction cost, budget behavior and the keep-optional decision are
recorded in [RESULTS.md](RESULTS.md).

## F9 — Decision and migration inventory

**Needs:** results or explicit blockers for prior tickets. Publish a short
decision per gate in `RESULTS.md`, linking evidence, caveats and remaining
human checks. Map [manual checklist](../../docs/fishkit-manual-checklist.md) rows
to Lab IDs or future work. Estimate missing adapters from measured changes. Propose the
next bounded port; no production cutover as part of this ticket.

## F10 — Ordered tabs at the app level

**Needs:** ordered Fishcore model (`72ebd4e`). **Own:** Swift host tab
strips and reorder affordances, the FishWindow rail and ordered native
pages, per-profile session stores and per-profile omnibox history.
**Exit:** W01–W05 app-level claims; `lab.sh test/control/build/window/
status/audit` plus the repo gates green; manual checklist carries the
ordered cases; deferrals recorded in RESULTS.md.

## F11 — Rewrite composition: no Python, Swift budget

**Needs:** the F10 port. **Own:** the tools language (Bun/TypeScript only),
the Swift replacement budget and the composition docs. **Exit:** zero `.py`
anywhere in the repo; `bash lab.sh budget` green and enforced; full
`lab.sh verify` green with no Python in any step; the verdict recorded in
RESULTS.md and MIGRATION.md.

## F12 — Extension action UI

**Needs:** the F4 probe and the F5 staged packages. **Own:** the host
registries, toolbar action, popup, options page and the bundled fixture.
**Exit:** headless registry probes for both host families; the bundle audit
digests the fixture; real-window popover sanity stays on the manual
checklist.

### Handoff record

For each ticket append: date, owner, source revision + dirty diff identifier,
files touched, exact toolchain, build flags and commands, test IDs and
outcomes, sanitized artifact paths, open risks, fallback selected, next
ticket and any decision needed. Distinguish code complete from accepted.
If human review is pending, mark it and proceed only with independent work.
