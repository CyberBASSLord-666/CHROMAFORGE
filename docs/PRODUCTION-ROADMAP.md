# Production roadmap and acceptance evidence

Updated **1 December 2026**. This ledger tracks the implementation work following the Live 12 Suite gap review. A feature is complete only within its stated scope and after its relevant checks pass. The [workflow comparison](SUITE-WORKFLOWS.md) and [device inventory](SUITE-DEVICES.md) remain the full reference. Named Ableton devices, algorithms, licensed libraries and third-party ecosystem compatibility are not implied by a similar musical use.

## Current implementation

| Area | Implemented scope | Acceptance evidence | Remaining work |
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

## Current acceptance boundary

The completed rows describe the 1.18 production milestone. Actual browser measurements cover generated source signals, React controls, shared Web Audio graphs and an explicitly simulated native catalog/return. They do not qualify physical interfaces or installed vendor plug-ins. The [verification record](../VERIFICATION.md) and [checkpoint evidence](evidence/production-audio-checkpoints.json) retain the precise cases and limitations.

Continuous granular scanning and chromatic articulation remain a separate design. New streaming settings must preserve the existing deterministic static texture byte for byte, use bounded worklet source ownership and cancellation, and integrate with note-off, sustain, freeze and portable asset handling. Long Session audio likewise needs file-backed source references, independent clip length and bounded prefetch; raising a duration constant does not complete that architecture.

## Remaining acceptance backlog

| Workstream | Concrete acceptance target |
| --- | --- |
| Modulation | Bounded rack-local LFO and input-envelope mappings with audio-thread processing, explicit ownership, direct-automation precedence, offline parity and safe range behavior. |
| Instrument breadth | Richer wavetable modulation, dual-oscillator experimental synthesis, modal mallets/bodies, bowed and electric-key models, independently patched instrument racks and broader sampler modulation. Each model requires predictable controls, finite output, release behavior and listening examples. |
| Audio devices | Multiband and transient processing, a dedicated limiter, amp/cabinet modeling, pitch correction/harmonizer/vocoder, spectral tools, phaser/flanger, reduction, loopers and additional restoration. Ship separate measured algorithms and lessons instead of relabeling existing effects. |
| Long-form scale | File-backed long Session audio, longer and more generally routed freeze, scalable source caches, memory estimates and recovery under pressure. Preserve real source windows and portable asset integrity. |
| Editing | MIDI take comping, a shared graphic note grid across clips, additional material-specific warp algorithms, harmony transcription and broader source transforms. |
| Automation | Independent clip envelope lengths and additional device/route/Timeline targets with well-defined seek, loop, capture and interpolation behavior. |
| Hardware and native I/O | Driver/output selection, independent cue bus, native sidechain/auxiliary pins, multiple clocked devices, latency calibration and physical controller feedback. Software simulation alone cannot close these targets. |
| Sync and extensibility | Link-style shared transport/audio, continuous incoming clock synchronization, an audio-device SDK and third-party runtime formats. Protocol and ecosystem compatibility require explicit implementations and interoperability checks. |
| Set and file interoperability | More complete Live Set audio/warp/routing reconstruction, dependency relinking, folder indexing/watchers and project-library file management. Unsupported content must remain visibly reported. |
| Content | Original curated instrument and effect presets, kits and example songs with listening notes and redistributable sources. Ableton or partner Packs require separate rights and are not bundled. |
| Qualification | Physical Windows/macOS/Linux interfaces and native binaries, controller interoperability, long-session endurance, accessibility review, independent listening and controlled comparison. Record the actual device, browser, rate, buffer, duration and observed result. |

## Release discipline

Keep schema guards, README, handbook, tutorial catalog, comparison tables, verification and release notes synchronized with shipped behavior. Store reproducible evidence with the source. Run required local gates before updating the private Site and the external repository. Preserve the Site's existing audience and avoid consuming hosted CI minutes for routine development iterations. A development checkpoint is not a published release and a simulated host is not physical qualification.
