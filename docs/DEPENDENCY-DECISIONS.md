# Dependency and protocol decisions

Reviewed **1 December 2026**. This ledger distinguishes adopted foundations from
evaluated candidates. It records integration decisions; it does not claim that an
upstream library is qualified inside CHROMAFORGE before the listed checks pass.

## Applied in 1.19: reuse the instrument, capture and handoff foundations

**Problem:** narrowing the default experience to play, capture and export must
preserve existing sounds, expression, saved work and project compatibility.
Creating a second engine, MIDI codec, recovery store implementation or learning
progress format would add another behavior to maintain during that transition.

**Decision:** keep the current dependency graph and add small application-level
adapters. No runtime or development dependency is added or upgraded for this
scope change. React/React DOM 19.3.1 and Vite 7.3.8 remain the interface/build
foundation; the existing focus-trap 8.2.6 / tabbable 6.5.2 integration continues
to own modal keyboard containment. Their existing upstream sources, licenses and
shipping scopes remain recorded below. The standard npm CycloneDX inventory is
regenerated for application version 1.19.0 while preserving its 86 dependency
components.

| Boundary | Reused foundation | Narrow application adaptation |
| --- | --- | --- |
| Playing and expression | Existing `Instrument`, Web Audio engine, Web MIDI manager, virtual controller and MPE handling | A focused entrance and a small selection of existing factory sounds; no changed voicing or new DSP. |
| Phrase capture/editing | Existing phrase looper, recent-performance history and editor | One current sound/phrase with explicit save and replacement choices. |
| Local persistence | Existing validated project model and IndexedDB revision transaction | Separate focused named-save/draft keys, selection ownership and revision-checked cleanup; legacy content is rejected before writes. |
| Phrase WAV | Existing `StudioPlayback` offline renderer and WAV encoder | A private one-track/one-pass plan at phrase tempo, 24-bit stereo 44.1 kHz output, four-second tail, cancellation and cleanup. |
| MIDI handoff | Existing Standard MIDI File encoder; pinned development-only `midi-file` 1.2.4 independent codec | Export the captured phrase and supported expression; keep WAV for the instrument's rendered sound. |
| Learning | Existing action-checked coach and persistent progress | Three visible focused lessons, shared historical IDs and a complete internal progress registry. |
| Startup accounting | Vite's standard manifest and Node's gzip/SHA-256 implementations | Count the selected dynamic workspace and required restoration modules as startup, with a separate bootstrap graph. |

The local project model remains `chromaforge.project`. The focused importer does
not strip legacy tracks, recordings or device settings to make them fit. The WAV
render plan is ephemeral and does not alter a saved legacy session. Existing
schemas, codecs, upstream notices and protocol limits remain the authoritative
boundaries. [Sketch adapter](../src/focus/sketch.ts) ·
[Phrase renderer adapter](../src/focus/handoff.ts) ·
[Learning catalog](../src/learn/instrumentLessons.ts)

**Acceptance:** verify actual play/capture/export controls; reopen named sketches
and portable files; retain legacy selection, projects and drafts; exercise storage
failure and late-save selection; preserve complete recorded-instrument PCM and
supported expression. Check WAV bytes and timing independently and parse MIDI with
the existing independent codec. Keep visible lessons and previously earned credit
consistent across both workspaces. Count the complete selected startup graph,
not only its loader. The [verification record](../VERIFICATION.md) identifies
checks actually performed; this decision does not predeclare their results.

**Tradeoff and rollback:** the offline adapter still depends on the established
renderer, including its related code and fixed handoff choices. That cost is
accepted to preserve its existing audio behavior while narrowing the interface.
The retained legacy route remains available for existing songs. A route or adapter
rollback must retain focused saves and provide a readable export path; it must not
delete them or rewrite legacy projects.

## Adopted: optional UI loading through React and Vite

**Problem:** the main workspaces were already lazy, but optional connection,
project, native-rack and phrase-editing controls still contributed to the initial
JavaScript payload. A rendering failure outside a local boundary could also reach
the application's global handler and dispose the instrument.

**Decision:** use the installed React `lazy`, `Suspense`, and class error-boundary
lifecycle. Keep the Phrase editor's small, stateful disclosure mounted and load
its body only when opened. Keep dialog shells and unrelated playback controls
outside the loading boundary. Use Vite's supported manifest for measurement.
No additional runtime package or custom chunk loader is introduced.

**Versions:** React/React DOM 19.3.1, scheduler 0.28.0, Vite 7.3.8 from the reviewed
lockfile. React and Vite are MIT; shipped React notices remain in
`public/licenses`. Vite is a build tool.

**Acceptance:** smaller measured static JavaScript payload; real opening/closing
of the affected panels; unchanged Phrase editor remount semantics; loading and
failure contained locally; the sibling controls remain mounted and interactive.
First-open timing, low-end hardware performance and all network failure modes
require separate measurements and are not inferred from byte counts.

**Rollback:** restore the static panel imports without changing musical models,
project formats, audio scheduling or file interchange.

Primary references: [React lazy](https://react.dev/reference/react/lazy),
[React Suspense](https://react.dev/reference/react/Suspense),
[Vite build manifest](https://vite.dev/guide/backend-integration).

## Adopted: modal keyboard containment through focus-trap

**Problem:** the first 1.18.1 candidate failed the existing five-Tab Project desk
contract in both Chrome and Edge. Native `showModal()` supplies modality and
background inertness, but Tab could move focus into browser chrome while the
optional body was still loading. A visible Close control alone did not establish
keyboard containment.

**Decision:** pin [`focus-trap` 8.2.6](https://github.com/focus-trap/focus-trap), with
locked `tabbable` 6.5.2, at the shared `showAppModal` boundary. The library owns
dynamic Tab/Shift+Tab containment and the nested-trap stack. Native dialog
behavior retains initial focus, inertness, cancellation and focus restoration;
the existing component retains its Close and backdrop actions. Integrating the
shared helper also covers Learn and Stage settings instead of creating competing
modal systems. There is no React wrapper or additional peer dependency.

**Alternatives:** retaining only native modality failed the established keyboard
contract. A component-level React focus scope would require adapting every
imperative modal and coordinating its stack. A handwritten Tab walker would
duplicate the established library's visibility, disabled-control, radio-group
and dynamic-content handling.

**Lifecycle adapter:** pause an active parent around native opening so its trap
cannot intercept the child's autofocus callback; let the library manage stack
resumption. Use React layout-effect cleanup to close the child before DOM removal,
then deactivate its trap. This preserves native return to the actual opener,
including nested dialogs and direct native close events.

**Download integration:** enable `allowOutsideClick` while leaving
`clickOutsideDeactivates` disabled. Native `showModal()` already makes the
background inert to pointer targeting. The library's default document click
guard also cancelled synthetic activation of temporary download anchors appended
to `document.body`; those anchors do not take focus. Letting their clicks through
preserves the app's export helper and the library's keyboard containment. The
[second rejected candidate](evidence/1.18.1-rejected-candidate-2.json) records the
actual packaged-browser, CoreMIDI and native-rack export failures that established
this integration requirement.

**License and scope:** both packages are MIT and ship in the browser. Exact
installed notices are in `public/licenses/focus-trap.txt` and
`public/licenses/tabbable.txt`; archive integrity hashes remain in the lockfile.
The startup measurement includes their actual runtime cost. Upstream browser
support is not a substitute for CHROMAFORGE's own device and packaging gates.

**Maintenance:** official npm registry metadata identified these as the current
releases at review time, published on 22 November and 14 November 2026,
respectively. The
[focus-trap 8.2.6 release](https://github.com/focus-trap/focus-trap/releases/tag/v8.2.6)
addresses delayed focus restoration interfering with a newer trap. The adapter
still keeps native dialogs responsible for return focus and verifies nested
behavior independently.

**Acceptance:** preserve the original cold-open keyboard test; explicitly check
forward/reverse Tab during loading and a rejected load, dynamically resolved
controls, nested modal open/close, Escape, backdrop/Close actions and return to
the opener. Use real browser key events rather than synthetic DOM key dispatch.
Require completed JSON and asynchronous bundle downloads, inspect their contents,
and repeat keyboard containment while the exporting dialog remains open.
The original rejected candidate is retained in
[its evidence record](evidence/1.18.1-rejected-candidate.json).

**Rollback:** remove the narrow helper adapter and its two notices only alongside
a replacement that passes the same modal contract. Do not revert to the observed
focus escape merely to recover a small bundle reduction.

Primary references: [focus-trap API](https://github.com/focus-trap/focus-trap),
[tabbable API](https://github.com/focus-trap/tabbable).

## Adopted: independent Standard MIDI File codec for verification

**Problem:** export assertions depended on a second locally handwritten binary
MIDI parser. Agreement between local writers and local readers leaves room for
correlated format errors.

**Decision:** pin [`midi-file` 1.2.4](https://github.com/carter-thaxton/midi-file) as
a development dependency. Use its `parseMidi` implementation beneath the shared
test adapter and its `writeMidi` implementation to generate independent import
fixtures. Preserve wire-level note-on-zero versus note-off distinctions, absolute
tick positions, controllers, pitch bend, meta events and MIDI port data in the
adapter. Existing CHROMAFORGE-specific musical assertions remain in place.

**License and scope:** MIT, no runtime dependencies. The complete notice is in
[`docs/licenses/midi-file.txt`](licenses/midi-file.txt). It is installed for
development/tests; it does not enter the browser playback or import bundle.
The exact package archive integrity is retained in `package-lock.json`.

**Maintenance:** 1.2.4 is an established 2023 release. Low recent release activity
is a maintenance consideration; no claim of active upstream maintenance is made.
The narrow test-only API and pinned lockfile make the dependency replaceable.

**Why retain the production parser:** the current user-input boundary enforces
4 MiB, 256 tracks, 200,000 events, bounded variable-length fields, valid channel
bytes, supported time division, and application-specific metadata. The library
is not a substitute for those validation and allocation constraints. Replacing
that boundary solely to reduce code would weaken a concrete requirement.

**Acceptance:** existing phrase, arrangement, MPE, controller and meter/tempo
exports parse through the independent codec; independently encoded type 0/type 1
files and running status import correctly; malformed and oversized input still
fail at the production boundary. Unknown events in the test adapter must fail
explicitly rather than disappear from assertions.

The codec is permissive about some malformed wire encodings. The export-only
adapter bounds decoded deltas before encoding and requires an exact codec
round-trip of canonical CHROMAFORGE exports. Literal malformed pitch-bend and
five-byte delta fixtures ensure normalization cannot conceal an export defect.
This restriction belongs to the test oracle; it does not narrow valid external
imports. See the [guard experiment](evidence/midi-oracle-guard-checkpoint.json).

**Rollback:** remove the test adapter dependency and choose another independent
codec; no saved project, audio output or production file format changes.

Primary references: [upstream README and API](https://github.com/carter-thaxton/midi-file),
[license](https://github.com/carter-thaxton/midi-file/blob/master/LICENSE.md).

## Adopted: CycloneDX inventory through npm

Use npm's existing `sbom` command and the CycloneDX standard rather than defining
a private dependency-inventory format. The committed
[`npm.cdx.json`](dependencies/npm.cdx.json) is generated from the complete lockfile,
including development and platform-specific optional packages. It is a dependency
inventory, not a vulnerability clearance or an inventory of user-installed native
plug-ins. See [generation instructions and scope](ENGINEERING.md#dependency-inventory-and-updates).

Primary reference: [npm SBOM](https://docs.npmjs.com/cli/v11/commands/npm-sbom/).

## Adopted: browser failure traces through the installed Playwright SDK

**Problem:** a packaged WebKit input-opening failure retained a screenshot and
status text but no request or console history. The native module rejection could
not be attributed to a fetch, evaluation or context failure from those artifacts.

**Decision:** use the existing `@playwright/test` 1.65.1 trace facility with
`retain-on-failure`, DOM snapshots, source references and periodic screenshots
disabled. Keep the existing failure screenshot. Traces capture the original
failed attempt with zero retries, and the workflows upload them with the page
state. A focused diagnostic can keep every trace with `--trace on` and distinct
output directories. This avoids building a parallel network/console recorder.

**License and scope:** the installed Playwright package declares Apache-2.0 and
remains development-only. This enables an existing SDK feature; there is no new
dependency, browser runtime code or audio algorithm.

**Acceptance and limits:** preserve original assertions and retry policy; verify
that failure artifacts retain the trace and any diagnostic attachments. Keep
trace overhead separate from production performance measurements. Browser traces
do not replace the actual exported PCM or audio-clock observations when those
are needed. The optional native freeze observer has its own explicit timing and
unhandled-rejection limitations in the engineering guide.

Primary references: [Playwright trace viewer](https://playwright.dev/docs/trace-viewer),
[test trace options](https://playwright.dev/docs/api/class-testoptions#test-options-trace).

## Existing production foundations

| Component | Reviewed locked version | Purpose and deployed scope | License/notice |
| --- | --- | --- | --- |
| React, React DOM; scheduler | 19.3.1; 0.28.0 | Browser interface and rendering | MIT; `public/licenses/react.txt`, `react-dom.txt`, `scheduler.txt` |
| focus-trap; tabbable | 8.2.6; 6.5.2 | Browser modal keyboard containment | MIT; `public/licenses/focus-trap.txt`, `tabbable.txt` |
| fflate | 0.8.3 | Archive compression/decompression and release packaging | MIT; `public/licenses/fflate.txt` |
| saxes; xmlchars | 6.0.0; 2.2.0 | Bounded Live XML import adapter | ISC; MIT; `public/licenses/live-xml-tools.txt` |
| lucide-react | 0.577.0 | Tree-shaken interface icons | ISC and included Feather MIT notices; `public/licenses/lucide-react.txt` |
| Barlow, DM Sans, IBM Plex Mono | Fontsource packages 5.3.0 | Self-hosted fonts | OFL-1.1; individual files in `public/licenses` |
| Pedalboard | 0.9.26 requirement | Separately installed optional native plug-in host | Upstream GPL-3.0; see native setup documentation |
| websockets | 16.0 requirement | Separately installed native communication library | Upstream BSD-3-Clause; see native setup documentation |
| soundfile; soxr | 0.13.1; 1.0.0 requirements | Optional desktop separation audio I/O/conversion | Separate Python/native installation; review wrapper and binary notices when packaging |

The browser production closure's existing notices were checked against installed
licenses during this review. The native requirement versions are installation
requirements, not proof of the user's installed versions. NumPy, SciPy and
ONNX Runtime remain bounded ranges in the optional separator requirements; do
not infer exact installed versions or bundle licenses from these range strings.

## Deferred integration candidates — not installed or qualified

The earlier DAW-expansion research below is retained for reference. It is not the
active integration backlog. Reopen a candidate only when a concrete problem in
playing, phrase capture or handoff justifies the additional dependency and its
qualification work. [Current product boundary](PRODUCT-SCOPE.md)

| Candidate / upstream license | Earlier target | Required proof before adoption |
| --- | --- | --- |
| [Mediabunny](https://mediabunny.dev/guide/reading-media-files), MPL-2.0 | Stream supported compressed audio into the existing persistent Timeline asset store. | Bound decoded memory and queued writes; preserve source rate, frame count, stereo, decoder delay and cancellation; capability-check each browser codec; preserve the existing WAV path. |
| [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch), MIT | Optional higher-quality polyphonic pitch/time processing. | Version the sonic mode; preserve legacy playback; measure linked-microphone phase, seek/crop identity, latency, live/offline agreement, memory and listening quality. |
| [libsamplerate](https://libsndfile.github.io/libsamplerate/), BSD-2-Clause | Independent resampling quality reference before considering a runtime mode. | Rate-pair sweeps, alias/passband measurements, duration/impulse alignment, chunk-size independence, seek/preroll and CPU. |
| [Web Audio Modules 2](https://www.webaudiomodules.com/docs/intro/), SDK manifest declares MIT | A small standard browser plug-in adapter around one pinned, same-origin module. | Saved instance state, real timestamped automation, measured latency, offline/freeze parity, failure cleanup, missing-module behavior and standalone operation. |

These are research dispositions, not package-version approvals. Pin and record the
actual evaluated source before implementing a spike. Browser codec support,
WASM artifacts, transitive licenses and SDK/API version compatibility must be
verified for the chosen package version.

### Constraints discovered during the audit

The current non-WAV Timeline importer decodes the whole file through a 48 kHz
OfflineAudioContext, with a 20 MiB / 120-second input boundary. Existing persistent
storage is a useful integration point, but its capture writer encodes PCM16. A
streaming decoder must choose and document its storage precision; connecting it
to that writer does not establish lossless high-resolution import.

The current Timeline renderer has a same-rate bypass, absolute source mapping,
linked-grain decisions and bounded seek checkpoints. A stretch or resampling
library must adapt to these contracts, not merely produce audible output in an
isolated demo. A library-provided latency adjustment must not be compensated twice.

Future `.wasm` or standalone `.mjs` assets must also load through the packaged
launcher with correct MIME types under its `nosniff` policy. Vite development
success alone cannot establish packaged compatibility.

Keep the established native host for native plug-ins. A WAM module is a different
ecosystem and must not be presented as browser VST3/AU compatibility or as an
isolation boundary for arbitrary third-party JavaScript.
