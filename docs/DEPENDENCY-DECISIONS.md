# Dependency and protocol decisions

Reviewed **1 December 2026**. This ledger distinguishes adopted foundations from
evaluated candidates. It records integration decisions; it does not claim that an
upstream library is qualified inside CHROMAFORGE before the listed checks pass.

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

## Existing production foundations

| Component | Reviewed locked version | Purpose and deployed scope | License/notice |
| --- | --- | --- | --- |
| React, React DOM; scheduler | 19.3.1; 0.28.0 | Browser interface and rendering | MIT; `public/licenses/react.txt`, `react-dom.txt`, `scheduler.txt` |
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

## Next integration candidates — not installed or qualified

| Priority | Candidate / upstream license | Concrete target | Required proof before adoption |
| --- | --- | --- | --- |
| 1 | [Mediabunny](https://mediabunny.dev/guide/reading-media-files), MPL-2.0 | Stream supported compressed audio into the existing persistent Timeline asset store. | Bound decoded memory and queued writes; preserve source rate, frame count, stereo, decoder delay and cancellation; capability-check each browser codec; preserve the existing WAV path. |
| 2 | [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch), MIT | Optional higher-quality polyphonic pitch/time processing. | Version the sonic mode; preserve legacy playback; measure linked-microphone phase, seek/crop identity, latency, live/offline agreement, memory and listening quality. |
| 3 | [libsamplerate](https://libsndfile.github.io/libsamplerate/), BSD-2-Clause | Independent resampling quality reference before considering a runtime mode. | Rate-pair sweeps, alias/passband measurements, duration/impulse alignment, chunk-size independence, seek/preroll and CPU. |
| 4 | [Web Audio Modules 2](https://www.webaudiomodules.com/docs/intro/), SDK manifest declares MIT | A small standard browser plug-in adapter around one pinned, same-origin module. | Saved instance state, real timestamped automation, measured latency, offline/freeze parity, failure cleanup, missing-module behavior and standalone operation. |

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
