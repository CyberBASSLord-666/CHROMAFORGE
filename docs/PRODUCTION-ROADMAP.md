# Focused product roadmap and acceptance evidence

Updated **1 December 2026**. The approved product direction is
**play → capture → export**. The active goal is an expressive instrument with
safe musical idea capture and dependable handoff. Full-featured DAW development
and Live Suite parity are retired. Read [Product scope](PRODUCT-SCOPE.md) before
using an older comparison or backlog to choose work.

## Current implementation boundary

The focused instrument opens by default. It reuses the existing engine, MIDI
path, sound browser, phrase looper/editor, capture history and export foundations.
Sketch saves and recovery are separate from legacy session records. The explicit
**Legacy workspace** link opens the previous application at `?workspace=legacy`.

This describes the source behavior being developed and integrated. It does not
predeclare a published release, a passed platform gate, a latency improvement or
new physical-device qualification. [VERIFICATION.md](../VERIFICATION.md) records
actual results and their source identity; the release record identifies what is
published.

## Active work and acceptance

| Priority | Work | Required outcome |
| --- | --- | --- |
| 1 | A clear instrument entrance | Start/resume audio, choose a sound, play keys/pads/MIDI and shape controls without entering Studio or Timeline. Keyboard focus, touch layout, errors and optional-panel loading remain usable. |
| 2 | Safe idea capture | Record and replay a phrase; recall recent playing with an explicit replacement choice. Preserve notes, supported expression, patch and controller settings in a named sketch and recoverable draft. |
| 3 | Dependable handoff | Render phrase WAV, export MIDI and export an editable sketch. Verify actual files, timing, note endings, tails and error/cancellation paths. A MIDI file must not be described as carrying the instrument sound. |
| 4 | Compatibility | Focused saves never overwrite legacy shelves or drafts. Reject legacy song content in the sketch importer without writing partial state. Existing songs remain accessible through the legacy workspace. |
| 5 | Focused learning and documentation | Three concise lessons teach playing, recording and handoff. Preserve all earlier lesson IDs and practice credit. Label legacy handbook instructions without breaking their links. |
| 6 | Qualification and refinement | Measure controller recovery, capture fidelity, output integrity, sound quality and interaction on the named target devices. Fix observed obstacles before adding unrelated capabilities. |

## Three acceptance demonstrations

1. **Play.** Start audio, choose a sound, play/release notes and use a performance
   control. Exercise Panic, interrupted audio and denied/disconnected MIDI where
   the environment supports them. Physical claims require actual hardware.
2. **Capture.** Record and replay a phrase, inspect a recent take, save a sketch,
   reopen it and exercise recovery. Check both the current sound and editable
   performance; verify that earlier legacy projects remain intact.
3. **Export.** Render a WAV and inspect its audio; export MIDI and inspect it with
   an independent codec; export/import the sketch and compare retained state.
   Check the operating system's download result where the browser permits it.

Tests must exercise actual success and failure boundaries. A click or dialog
opening does not establish that a recording was saved or a file was delivered.
Action-checked lessons advance only after their corresponding operation succeeds.

## Next improvements stay inside the scope

Prioritize evidence from the three demonstrations: controller reliability,
recording and replay fidelity, useful sound selection, understandable editing,
recovery, portable files and clear lessons. Preserve sonic compatibility when
changing an engine. Any candidate library must have a concrete requirement,
small adapter boundary, license record and acceptance measurements.

The earlier long Session streaming and stretch-engine proposals are deferred
with DAW expansion. Mediabunny, alternative stretch engines and third-party
runtime ecosystems are not installed or qualified merely because they were
researched. Revisit a candidate only if a problem within the focused product
justifies it. [Dependency decisions](DEPENDENCY-DECISIONS.md)

## Legacy maintenance

Studio, Timeline, native hosting and older song/project formats stay available
for existing work. Important compatibility, data-loss, security and accessibility
fixes remain in scope. New routing buses, arrangement editors, native hosting
locations, mastering suites, additional synthesis families and full Live Set
reconstruction are not scheduled expansion work.

Keep existing project fixtures, playback/export paths, learning IDs and saved
progress. Do not silently reduce an imported song to the instrument state. Do
not delete the old workspace merely to reduce startup bytes. Optional legacy UI
should load only when it is requested while its compatible behavior is retained.

The [workflow comparison](SUITE-WORKFLOWS.md) and
[device inventory](SUITE-DEVICES.md) preserve historical coverage and differences.
They are references for maintenance, not a task list to close every gap.

## Release discipline

Keep source, schema guards, README, handbook, lessons, dependency decisions,
verification and release notes synchronized with the behavior being shipped.
Reuse established libraries, SDKs and protocols before adding a subsystem.
Measure the affected boundary and preserve recoverable user work.

Run focused local checks during development. Batch a coherent release candidate
before spending hosted CI minutes, and preserve all required release gates.
Inspect failures before rerunning. A development checkpoint is not a published
release; a simulated host is not physical qualification. Retain the measured
source and exported artifacts where they are needed to investigate audio errors.

Preserve the Site's current audience. Inspect actual access before deployment;
this product change does not authorize making a Site more or less public.
[Engineering practice](ENGINEERING.md) · [Repository instructions](../AGENTS.md)

## Historical production implementation record

The following table describes the earlier 1.18 production milestone. Its
remaining differences are **deferred historical scope**, not active acceptance
requirements. Consult the versioned verification record for the exact measured
source, platform and installed plug-ins; these rows do not reclassify earlier
checks as tests of the focused release.

| Area | Implemented scope | Acceptance evidence | Historical differences, not active tasks |
| --- | --- | --- | --- |
| Shared channel processing | Studio tracks, Timeline recordings, groups and Echo/Room returns share ChannelDevices and ordered effects. | Model tests; actual browser graph, Timeline export and group/return comparisons. | Timeline device automation, arbitrary return graphs, nested groups and independent cue output. |
| Effect racks | Nested parallel chains, branch gain/pan/mute, shared dry/wet, stable IDs, eight macros, bounded mappings and named variations. | Exact static and recalled PCM; mapped hold/linear controls and direct-lane priority; save/reopen tests. | Cross-device audio modulation, additional modulation targets and external rack interchange. |
| Stock effects | Resonant filter, motion, saturation, stereo delay, chorus, algorithmic room, linked compressor and gate. | Impulse timing, decay stability, channel linking, phase and block-window checks. | Additional dynamics, amp/cabinet, pitch, spectral, looping and restoration families listed in the inventory. |
| Device automation | Numeric Studio track, nested device and branch parameters; macro lanes; gesture capture; stable identity and deletion validation. | Envelope and capture tests; held-edge and integrated LFO phase browser comparisons. | Clip-relative device envelopes, Timeline/group/return device-parameter lanes and a general modulation host. Existing return level, feedback and delay-time lanes remain available. |
| Native processing | Independent authorized chains per Studio track, bounded vendor program state, beat-based parameter scheduling shared by live/offline paths. | TypeScript and Python contracts; actual production React controls with explicit companion test double. | Vendor binary qualification, native auxiliary/sidechain buses, surround and physical driver paths. |
| Insert alignment | Measured pad/track/branch/group/return compensation, downstream control clocks, native common-lead separation and bounded delay storage. | Six actual Studio browser comparisons, eight Timeline checks, exact selected-range PCM and transactional allocation tests. | Physical driver/plugin latency qualification and a user-adjustable route-delay device. |
| Pad processing | One persistent shared channel graph per custom sample pad, overlapping-hit dynamics, continuing tails after choke and freeze-once source processing. | Four actual browser PCM/timing/tail/freeze comparisons; parser and aggregate-budget boundaries. | Independent pad sends, native insert instruments and extractable instrument chains. |
| Stereo sampling | Preserved left/right source PCM, mixed mono/stereo layers, loops, MPE, versioned instrument/bank/project exchange and unchanged storage caps. | Nine production-editor/worklet browser checks; exact legacy mono identities and measured SFZ byte compatibility. | Broader sampler modulation and the independent instrument-rack system. |
| Input monitoring | Explicit selected mono/stereo listening branch, optional shared effects, independent dry capture and lifecycle cleanup. | Generated multichannel PCM verifies selection and unchanged capture. | Physical interfaces, independent cue outputs, combined devices and long-run driver tests. |
| Session performance | Held Repeat, stable Jump destinations, seeded scene follow actions and captured outcomes. | Scheduler tests, generated worklet PCM and independent sample-envelope comparisons. | Controller launch feedback and richer conditional rules. |
| Grooves | Persistent shared pool, live clip assignments, shared controls, per-clip bypass, deterministic commit, source editing and freeze/MIDI parity. | [Groove model/DSP tests](../tests/studio-groove.test.ts), [Session scheduling tests](../tests/clip-launch.test.ts), and three exact browser PCM comparisons at the development checkpoint. | Audio clip groove assignments and dense-mixture extraction qualification. |
| FM synthesis | Four operators, four routing algorithms, independent envelopes, ratios/levels, feedback, four starting voices, MPE and sustain. | Legacy FM fingerprint, spectrum/envelope tests, production AudioWorklet exact stereo PCM and real editor/save/reopen checks. | A larger synthesis and modulation library; the remaining instrument families are separately tracked. |
| Learning | New action-checked workshops, paths and written guides accompany each completed feature. Old IDs and practice credit are preserved. | Catalog, navigation, event and progress migration tests; visible browser catalog. | Add lessons at each later acceptance milestone. |
