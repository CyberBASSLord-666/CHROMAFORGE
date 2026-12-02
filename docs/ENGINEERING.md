# Engineering approach and iteration guide

Updated **1 December 2026**.

CHROMAFORGE prioritizes established open-source libraries, SDKs, and standard
protocols wherever they satisfy the product's musical, reliability, portability,
performance, and licensing requirements. Integration includes careful adaptation,
measurement, documentation, and maintenance. Reusing a library is not evidence
that a workflow or device has been qualified.

## Decide what to reuse

Start with the existing stack. React provides component loading, rendering and
error boundaries; Vite provides the build graph; Web Audio and Web MIDI provide
browser device APIs; fflate and saxes already provide archive and XML parsing;
the optional native companion uses Pedalboard and websockets. Extend those
foundations before adding an overlapping framework or protocol.

For a new dependency, record a short decision in
[Dependency decisions](DEPENDENCY-DECISIONS.md): the problem, alternatives,
upstream source, exact evaluated version, license, deployed scope, maintenance
evidence, adapter boundary, tests, and rollback. Prefer a small adapter that keeps
application models independent of the library's internal object graph. Evaluate
runtime dependencies and development-only references separately.

For audio integrations, measure sample rate, channels, latency, seek and loop
behavior, note-off and sustain, live/offline parity, cancellation, tail ownership,
memory, and cleanup. Version a changed sonic algorithm when old projects would
otherwise sound different. Retain a proven path while qualifying an optional
replacement. File importers must retain explicit byte, event, duration, and
allocation limits, even when a decoder comes from a library.

For protocol work, use the published protocol and an independent peer or codec.
A self-round-trip only proves that two local implementations agree. A successful
virtual device check does not qualify physical hardware or arbitrary vendors.

## Complete one useful iteration

1. State the observed problem and affected behavior. Read its existing tests,
   limits, and release evidence.
2. Capture a reproducible baseline: bytes, allocation, timing, output error,
   latency, or another measure that corresponds to the problem.
3. Integrate the selected foundation behind a small boundary. Refactor duplicate
   logic only in the affected area; preserve musical state and file compatibility.
4. Exercise success, failure, cancellation, and cleanup where the change affects
   them. Use independent expected values or an external implementation for
   interoperability checks.
5. Record the actual result and its limits. Update the user guide and lessons for
   changed workflows, or the developer walkthrough for internal work.
6. Batch a coherent release candidate. Run the required release gates once the
   local evidence is clean; inspect failures before spending more hosted minutes.

## Local checks and startup measurement

Use the locked dependency graph:

```sh
npm ci
npm test
npm run build
npm run measure:startup
```

During implementation, run only the tests that exercise the affected contract;
the complete model suite and production build belong at the integration
checkpoint. UI changes require the real browser controls where the environment
supports them. Follow the managed preview instructions instead of starting a
second development server.

`measure:startup` reads Vite's generated `.vite/manifest.json`. Its schema 2 report
accounts for the selected workspace even when that workspace is a dynamic import:

| Report field | Required startup modules |
| --- | --- |
| `bootstrap` | `index.html` and its recursive static imports. |
| `workspaces.instrument` | Bootstrap, `FocusedApp`, focused sketch restoration when separately emitted, and the static closure of each. |
| `workspaces.legacy` | Bootstrap, legacy `App`, legacy session/native restoration when separately emitted, and the static closure of each. |
| Top-level `javascript` and `css` | The complete default instrument path, identical to the instrument workspace totals. |

Each JavaScript and CSS asset is counted once within a graph, with raw bytes,
per-file gzip bytes and SHA-256 identifiers. A restoration module that Vite folds
into an included static chunk is listed under
`startupSourcesNotSeparatelyEmitted`; it must not be added a second time.
Optional dynamic panels remain in `deferredEntries`. Missing workspace roots or
static manifest dependencies fail the measurement instead of returning a partial
startup total. The [graph helper](../scripts/startup-graph.mjs) defines the required
boot imports alongside the [application bootstrap](../src/main.tsx).

The small bootstrap alone is not the default experience's download cost. Compare
complete required boot graphs when reviewing a workspace split. Retain historical
schema 1 reports with their original source identity and method; do not relabel
their static-entry totals as measurements of the new focused route.

This is a static payload measurement. It does not establish first paint time,
interaction latency, real server compression, or a reduction in the complete
installed application. Fonts, audio assets and optional controls remain outside
its totals. Build the exact candidate before measuring: the report's package
version comes from the current source manifest and cannot prove that an older
`dist/` directory was rebuilt from that source.

Use React's module-level `lazy` with a nearby `Suspense` boundary for optional
panels. A collapsed editor must defer its body, not merely hide it with CSS.
Keep the shell, dialog close control, audio engine and unrelated workspaces
mounted while a panel loads. Contain failed optional loads with a local React
error boundary; never reload the page or dispose the instrument automatically.

Use the shared native modal helper for modal focus management. Its pinned
`focus-trap` adapter keeps Tab and Shift+Tab inside the current dialog while
content loads, fails or changes. Keep native dialog cancellation, inertness and
focus restoration as the single owners of those behaviors. Exercise nested
modals and real keyboard events; a click-through smoke check does not establish
the cold-loading keyboard contract.

Keep `allowOutsideClick: true` in this native-modal adapter. Native modality owns
background pointer targeting; the focus library must allow the export helper's
temporary body-mounted download links to receive their synthetic clicks. This
option does not deactivate the trap. Verify actual JSON and asynchronous project
bundle downloads while the dialog remains open, then repeat keyboard navigation.
Testing only an in-dialog WAV link does not cover this export path.

Close native dialogs in layout-effect cleanup, before React detaches their DOM
elements. This allows native opener restoration to complete before the library
resumes an underlying trap. A paused parent must also allow the new native
dialog's initial focus event through, including the target's React callback.

## Diagnose audio failures from retained output

Start with the installed Playwright test runner's standard failure trace. The
production configuration uses `retain-on-failure` because retries are disabled.
It retains actions, console messages, network activity, DOM snapshots and source
references for the original failed attempt. Periodic trace screenshots are off;
the existing failure screenshot and page-state artifact remain. Open a retained
trace with `npx --no-install playwright show-trace path/to/trace.zip`.
Use this existing SDK before adding a custom network or browser-event recorder.
Tracing adds test overhead and is not a production performance measurement.

Keep the actual before/after WAVs and measurements before asserting PCM equality.
For a freeze comparison, also export the frozen project through the ordinary
Project interface: its portable archive contains the cache that playback used.
This separates source rendering, cache persistence and frozen replay without
adding a diagnostic API to the application. Global, per-channel and per-section
errors help distinguish a gain change, missing channel, shifted source or scene
boundary. Preserve the original threshold and the rejected candidate's identity.

`e2e/track-effects.spec.ts` retains this evidence for each raw-freeze scenario.
The normal browser failure artifacts include its WAV and JSON files; packaged
desktop jobs retain the complete feature-result directory. The optional
`CHROMAFORGE_TRACE_FREEZE=1` observer records native source and offline-context
events in a bounded test-only store. Run ordinary cases before traced cases:
observing promise settlement and event delivery can affect wall-clock timing.
The observer's rejection handler also marks a native promise handled; traced
runs cannot qualify unhandled-rejection reporting, although awaiting the
original promise still receives its original rejection.
Record dropped events, exact source/archive hashes, browser build, repetitions
and retries alongside the result. An isolated pass does not establish the cause
of an earlier failure or replace the full release gates.

## Focused workspace boundaries

The default route serves one expressive instrument, short phrase capture and file
handoff. `?workspace=legacy` selects the retained application for existing songs.
The native-launch fragment selects legacy before the credential is consumed;
workspace-preserving recovery links must not forward that fragment.
Keep credential consumption synchronous before the first boot `await`. Loading
the interface or saved work can wait; clearing the one-use launcher credential
from the address cannot depend on a deferred module request. The native browser
gate checks the URL immediately after document load. Preserve that assertion
when changing the startup graph.
See [workspace routing](../src/workspace.ts) and the
[product scope](PRODUCT-SCOPE.md).

Reuse the shared `Instrument`, MIDI manager, phrase looper/editor and validated
project format. The focused sketch boundary rejects legacy Studio/Timeline/device
content before it writes anything. Named sketches and per-tab recovery drafts use
separate focused namespaces; large payloads reuse the existing IndexedDB revision
transaction under disjoint keys. A late save may remain on the shelf without
selecting a newer workspace's project. Revision checks prevent stale recovery
cleanup from removing a newer write. Keep the musical snapshot separate from its
currently selected identity. [Sketch persistence](../src/focus/sketch.ts)

Phrase WAV handoff adapts a validated snapshot to the existing offline renderer:
one synth track, one scene, one arrangement pass, constant phrase tempo, unity
track/master gain and centered pan. The adapter requests 24-bit stereo output at
the renderer's existing 44.1 kHz rate with a four-second tail, forwards cancellation
and disposes the renderer. It does not create a second DSP implementation or
convert the musician's sketch into a legacy song. MIDI handoff calls the existing
Standard MIDI File encoder. [WAV adapter](../src/focus/handoff.ts) ·
[MIDI encoder](../src/loop/midiFile.ts)

Keep the complete learning progress registry while narrowing the visible catalog.
The focused view reuses the first-note and phrase-recording lesson IDs and adds
one handoff lesson. Opening either view must preserve the other view's progress.
Tests of render-plan adaptation, cancellation and resource cleanup do not replace
actual exported PCM checks. Storage model tests do not replace real save, import,
download and recovery interaction. The
[focused walkthrough](lessons/focused-instrument.md) connects those boundaries to
the musician's three tasks.

## Dependency inventory and updates

npm already generates the standard CycloneDX format. Regenerate the committed
inventory after changing the lockfile:

```sh
chromaforge_sbom_dir=$(mktemp -d)
mkdir -p "$chromaforge_sbom_dir/chromaforge" docs/dependencies
cp package.json package-lock.json "$chromaforge_sbom_dir/chromaforge/"
npm --prefix "$chromaforge_sbom_dir/chromaforge" sbom --sbom-format=cyclonedx --sbom-type=application --package-lock-only --include=dev --include=optional --include=peer > docs/dependencies/npm.cdx.json
rm -r "$chromaforge_sbom_dir"
```

The temporary prefix contains byte-identical manifest and lockfile copies. npm
uses the directory basename for the root component's display name, so the
canonical `chromaforge` prefix keeps that name aligned with its package URL and
BOM reference when a checkout has a different name. The standard npm output is
not rewritten; dependency records and the graph are unchanged by this prefix.

The explicit include flags retain development, optional and peer components even
when the local npm configuration normally omits them. The lockfile inventory
includes development tools and platform-specific optional packages. It is not a
claim that every listed package ships in the browser. The initial inventory was
generated with npm 11.19.1 in CycloneDX 1.5 format; the updated inventory contains
86 components, including the two modal-focus runtime packages.
The deployment scopes and upstream licenses are summarized in
[Dependency decisions](DEPENDENCY-DECISIONS.md). Runtime notices live in
`public/licenses`; development-only notices live in `docs/licenses`.

For 1.19.0, the application component and root references were regenerated with
the version metadata; the same 86 dependency components remain. No dependency
addition or upgrade is implied by that inventory refresh.

The inventory does not include the user's separately installed native plug-ins,
Python environment, downloaded separation models, or original/third-party media
assets. Those retain their native setup and asset attribution records. Do not
label an npm inventory as a complete machine or native distribution SBOM.

Check upstream release notes, browser/runtime compatibility, license changes and
advisories before upgrades. Keep exact lockfile integrity hashes. Apply targeted
updates with relevant tests; avoid a broad `npm audit fix --force` or unrelated
major upgrades. The native requirement files have their own supported Python and
binary compatibility constraints.

Do not regenerate the SBOM during every build: npm includes a generation timestamp
and serial number. Commit it with the reviewed dependency change so the standalone
release archive remains reproducible.

## Learning and evidence

User-facing capabilities need an accurate, usable lesson that teaches a musical
outcome. Internal refactors need a developer explanation of what changed, why,
how to reproduce the measurement, and what remains unqualified. Neither category
should inflate the other category's lesson counts.

The [reuse and performance walkthrough](lessons/engineering-iteration.md) covers
the first implementation of this approach. The
[focused instrument walkthrough](lessons/focused-instrument.md) teaches the
play/capture/handoff workflow and explains its reuse and compatibility boundaries.
The
[production roadmap](PRODUCTION-ROADMAP.md) tracks remaining product work; the
[verification record](../VERIFICATION.md) separates development results from
released cross-platform evidence.

## Primary references

- [React lazy](https://react.dev/reference/react/lazy)
- [React Suspense](https://react.dev/reference/react/Suspense)
- [React useLayoutEffect](https://react.dev/reference/react/useLayoutEffect)
- [Vite build manifest](https://vite.dev/guide/backend-integration)
- [npm SBOM command](https://docs.npmjs.com/cli/v11/commands/npm-sbom/)
- [Playwright trace viewer](https://playwright.dev/docs/trace-viewer)
