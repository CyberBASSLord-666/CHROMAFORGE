# Live 12 Suite workflow coverage

This engineering comparison is pinned to Ableton’s **version 12** manual. It covers all 43 manual chapters. The section numbers identify the actual reference topics. The device and library inventory is separate. An entry describes what a musician can do in CHROMAFORGE 1.5 and which acceptance test would close a remaining gap. A passing test for one task does not certify an entire chapter. The comparison uses the published reference and CHROMAFORGE’s implementation and tests. There has been no controlled head-to-head evaluation of musicians, audio drivers or both products on identical hardware.

[Version 12 manual and contents](https://www.ableton.com/en/live-manual/12/welcome-to-live/) · [Version 12 release notes](https://www.ableton.com/en/release-notes/live-12/) · [Device and content inventory](SUITE-DEVICES.md) · [App verification](../VERIFICATION.md)

## Finding, opening and sharing work

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 1, 2.1–2.3, 3.1–3.21 | Standalone browser app or local launcher, audio start/recovery, commands, musical and diagnostic views, replayable lessons, editable projects. | Native audio/MIDI driver preferences, full workspace customization and plug-in configuration. |
| 4.1–4.5 | Search and filter factory patches, inspect categories, audition, rank similar sounds against a chosen patch, mark favorites and manage personal presets. | User-defined cross-content tags, collections, saved searches and full navigation history across file types. |
| 4.6–4.10 | Local presets, song and clip imports, sampler pool and audio file pickers. | Index and watch external folders, preview arbitrary files before import, similarity search across raw audio files and replace samples in place. |
| 5.1–5.5 | Import MIDI and browser-supported audio, save local projects, restore drafts and carry source takes in portable project bundles. | Open native Live Set/Clip assets or demonstrate interchange preserving third-party plug-in state. |
| 5.6–5.10 | Bundled source audio, asset integrity checks, storage feedback and source downloads. | Locate missing files across disks and manage dependencies and unused content across a project library. |

## Song construction and performance

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 6.1–6.6 | Studio orders and repeats scenes, plays from section starts and handles a stepped conductor. Timeline has a beat-based audio playhead and its own tempo map. | One continuous audio/MIDI editing canvas with draggable locators, arbitrary arrangement loop/punch boundaries and tempo ramps. |
| 6.7–6.15 | Timeline moves and splits audio, trims/compensates joins, edits ranges on a grid and undoes edits. Studio orders scenes and provides per-track mixing. | Linked-track groups and ripple insert/delete time, multitrack consolidation and audio/MIDI clip editing across tracks. |
| 7.1–7.5 | Launch clips or scenes with quantized transitions, inspect active slots and assemble a sequence from scenes. | Capture a live succession of slot launches, mixer gestures and stoppages directly into an editable arrangement. |
| 8.1–8.6 | Piano roll, note/velocity fields, sample trim/reverse/transpose and warp controls across Studio and Timeline. | Simultaneously edit equivalent clip properties across arbitrary selected tracks. |
| 8.7–8.14 | Audition takes, loop a phrase, change sampler boundaries and replace a source. | Dedicated per-clip scrub, destructive crop-to-new-file and freely reversible offline sample processing. |
| 9.1–9.3 | Stepped tempo maps, warp markers, pitch-preserving Timeline stretching and track-level renders; Studio sampler can repitch by rate. | Add independently selected transient, tonal and complex-material algorithms; blind-test artifacts against source recordings. |
| 10.1–10.8 | Draw, select, move, resize, inspect and edit notes, velocity and expression lanes; write results back to a Studio clip. | Multiple clips on one shared note grid, drum/fold and scale navigation across clips, independent per-note probability. |
| 11.1–11.3 | Pattern generator, arpeggiator, quantization and previewable selection edits for velocity ramps, swing, timing stretch and scale fit. Apply the result as one undoable edit. | A modular transformation/generator host, cross-clip selection and user-installable MIDI tools. |
| 12.1–12.6 | Standard MIDI bend, channel pressure and poly pressure; the phrase model keeps source identity. | MPE zone negotiation, per-note slide with independently editable pitch/pressure/timbre curves, instrument and hardware interoperability tests. |
| 13.1–13.5 | Melody transcription targets a clean, single-pitch source and produces notes the musician can inspect. | Polyphonic harmony conversion, drum classification, transient slicing to a playable rack and measured transcription accuracy across music styles. |
| 14.1–14.3 | MIDI timing can be edited and quantized at phrase level. | Extract a groove from a recording, share it in a project groove pool and apply independent timing, dynamics and randomness nondestructively. |
| 15.1–15.4 | Load a Scala scale with octave or non-octave repeats, set its reference note and frequency, and store it with a live or Studio patch. | Per-key Scala keyboard-map files, MPE pitch output and microtuning exchange with a receiving hardware instrument. |
| 16.1–16.7 | Trigger a scene, queue clips on a boundary and play programmed scene repeats. | Per-clip gate/toggle/retrigger modes, selectable launch grids, legato launch offsets, conditional and probabilistic follow actions. |

## Recording, routing and audio production

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 17.1–17.5 | Select browser inputs, play a controller, send virtual keys and pads to a named MIDI output and channel, record instrument output, and monitor Studio and Timeline together. | Independently route several interface channels, sequence an external synth from a Studio track, and provide compensated hardware returns and feedback-safe track buses. |
| 18.1–18.4 | Track level, pan, mute/solo, meters, pre-fader channel processing, master level and limiting. | Group buses, arbitrary return/send effects, sidechain sources and mix recall across automation passes. |
| 18.5–18.9 | Virtual performance faders and track solo. | A/B crossfader assignments, independent headphone cue bus, calibrated track delay, compensation and per-track performance reporting. |
| 19.1–19.5 | Mic/line and synth capture, track takes, overdubbed MIDI phrases, optional quantization. | Arm multiple hardware inputs and record sample-aligned parts simultaneously; measure end-to-end latency and dropout behavior. |
| 19.6–19.10 | Metronome, count-in, local take storage, master WAV recording and retrospective MIDI capture. | Remote arm/punch across several tracks, configurable sample file formats and round-trip latency calibration. |
| 20.1–20.3 | Render a mix or aligned stems. Bounce a single Studio track with its effects directly to a muted, editable Timeline track at beat zero. Undo restores the previous Timeline. | Nondestructive freeze/unfreeze, in-place replacement and group bounce retaining recoverable source devices. |
| 21.1–21.7 | Record and audition audio takes and choose ranges for a comp with smoothed joins. | Linked multi-track comp passes, synchronized source selection across microphones and MIDI take comping. |
| 22.1–22.2 | Export stems from tracks with known sources. | Separate a *single already-mixed recording* into usable vocal, bass, drums and other stems, then evaluate bleed and artifacts. |
| 23.1–23.3, 24.1–24.4 | Built-in synthesis, track devices, effects, exports and protective dynamics run locally in the browser. | Arbitrary insert order, host latency reporting and compensation, third-party VST/AU host, preset/state restoration and sidechain routing. |
| 25.1–25.8 | Four named assignable macros, virtual faders, a percussion kit, instruments and sample tracks. | Nested instrument/effect/MIDI racks, parallel chains, velocity/key/selector zones and separable drum chains. |
| 26.1–26.9 | Record and edit supported performance controls and synth automation in phrases, and reopen automation with the project. | Arrangement-level automation lanes for tracks, returns and devices with override/re-enable state and curved segments. |
| 27.1–27.5 | Phrase automation and supported MIDI controller values travel with the clip. | Independent looping modulation envelopes, audio-clip mixer envelopes and relative modulation across arbitrary parameters. |
| 28.1–28.4 | Fullscreen Studio stage combines live input with the audible mix. Instrument notes follow their pitch colors, bends, velocity and amplitude envelopes. Drum light follows the scheduled drum sample’s envelope. Track mute and solo, reduced motion and visual detail are supported. | File-based video clips, frame-accurate edit and picture sync, scrubbing and movie export. |

## Instruments, extensions, hardware and validation

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 29–31 | Synthesis, sampling, playable percussion, MIDI processing and audio effects. | Test each native device family and preset interchange individually. See the device inventory. |
| 32, 33 | Fixed browser-native instrument and DSP architecture. | A documented user-device SDK, graphical patching, project dependencies, deterministic device loading and safe third-party DSP execution. |
| 34.1–34.2 | MIDI Learn with pickup and ranges, named input/output ports, channel selection and panic. Virtual keys and pads can send local performance gestures over MIDI. The command menu exposes playing and editing actions. | Arbitrary key remapping, feedback to hardware LEDs/motors and scripted bidirectional control surfaces. |
| 35, 36 | Standard MIDI keyboards, pads and mapped controllers use Web MIDI. | Test touch strips, sequencing, drum and melodic layouts, displays, encoders and bidirectional state with physical Push devices. |
| 37.1–37.3 | Internal transport, tempo-synced effects, BPM entry, tap tempo and local command scheduling. | Network Link, external MIDI clock master/slave, transport position and audio tempo following with measured drift. |
| 38.1–38.3 | Bounded voices, reduced visuals, workers for expensive import/render operations, chunked audio storage and resource limits. | Calibrated multi-hour, multi-device stress tests, underrun monitoring, CPU/disk profiling and project recovery after forced interruption on hardware. |
| 39, 40 | Tests inspect rendered PCM, MIDI events, tempo and controller timing; files can be measured independently. | Controlled comparisons for resampling, spectral artifacts, gain neutrality, device delay and actual MIDI-to-speaker latency across systems. |
| 41, 42 | Labeled keyboard-operable controls, focus handling, responsive interfaces, replayable lessons, keyboard shortcuts and commands. | Screen-reader musician acceptance, full editor shortcut parity, user rebinding and timed keyboard-only task completion on real devices. |
| 43 | Product credits and legal attribution belong to the respective products. | Keep third-party licenses and independently created factory material traceable when distributing releases. |

## Where CHROMAFORGE can earn an advantage

The existing differentiators are the note-driven color stage, an assignable XY surface, a browser-local instrument, portable browser projects, and skippable, replayable lessons that respond to actual musical actions. Establish superiority with a blinded listening test for audio and with musicians performing the same first-recording, arrangement-edit and controller-mapping tasks. Measure completion without coaching, time to the first audible note, time to a correct WAV, and recovery from a disconnected device. Market adoption and parity across the remaining rows are open outcomes.


## Reproduce the comparison

These acceptance scenarios operate the built instrument and inspect the resulting audio or MIDI.

| Musical question | Repeatable check |
| --- | --- |
| Do the imported tempos and meters survive a save, and are hits actually on time? | [Conductor and MIDI interchange](../e2e/conductor-acceptance.spec.ts) and [live and offline FM scheduling](../e2e/fm-conductor.spec.ts) |
| Does an imported held note sound continuous over a scene change? | [Sustained-note PCM and MIDI](../e2e/midi-held-scenes.spec.ts) |
| Does a channel change affect the recorded or exported sound? | [EQ, stereo width, compression and bypass](../e2e/channel-devices.spec.ts) and [isolated track bounce](../e2e/studio-timeline-bounce.spec.ts) |
| Can I recover editable notes from a clean sung or played line? | [WAV and Timeline transcription, audition and recovery](../e2e/audio-transcription.spec.ts) |
| Can I export a long song with audio intact late in the file? | [Long render and cancel/retry](../e2e/long-song-export.spec.ts) |
| Does the visual performance follow the actual parts I hear? | [Studio Stage playback, mute, solo, drums and live input](../e2e/studio-stage.spec.ts) |
| Can I find a neighboring sound, edit a phrase or play another instrument from the keyboard? | [Similar sounds](../e2e/similar-sounds.spec.ts), [piano-roll tools](../e2e/note-tools.spec.ts) and [virtual MIDI output](../e2e/midi-output.spec.ts) |

## Largest remaining production workflows

1. **Record a band or hardware studio.** Arm several independent audio and MIDI inputs, compensate through the monitored device graph, punch a range, and edit aligned takes across tracks. Verify long takes against a physical loopback reference.
2. **Construct and revise a song on one timeline.** Capture a live Session performance into editable tracks, move audio and MIDI together, record mixer automation, and render a selected range with tails.
3. **Exchange a complex mix.** Add routable groups, sends, sidechains and delay compensation before introducing a native plug-in host. Reopen a project on a second installation and compare each track and the master.
4. **Expand the sound library by capabilities.** Multisampling, per-pad sound design, wavetable/granular synthesis and instrument-specific content need distinct engines and audition material. A larger preset count alone does not close these rows.
5. **Validate ease of use.** Observe first-time musicians making and retrieving a WAV, and experienced producers moving a finished arrangement into another DAW. Publish completion times, user errors and controller/driver details alongside listening results.
