# Live 12 Suite workflow coverage

This engineering comparison is pinned to Ableton’s **version 12** manual. It covers all 43 manual chapters. The section numbers identify the actual reference topics. The device and library inventory is separate. An entry describes what a musician can do in CHROMAFORGE 1.13 and which acceptance test would close a remaining gap. A passing test for one task does not certify an entire chapter. The comparison uses the published reference and CHROMAFORGE’s implementation and tests. There has been no controlled head-to-head evaluation of musicians, audio drivers or both products on identical hardware.

[Version 12 manual and contents](https://www.ableton.com/en/live-manual/12/welcome-to-live/) · [Version 12 release notes](https://www.ableton.com/en/release-notes/live-12/) · [Device and content inventory](SUITE-DEVICES.md) · [App verification](../VERIFICATION.md)

## Finding, opening and sharing work

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 1, 2.1–2.3, 3.1–3.21 | Standalone browser app or local launcher, audio recovery, commands, replayable lessons, editable projects and an optional desktop companion for native plug-in prints. | Driver selection, buffer sizes and full workspace customization on physical systems. |
| 4.1–4.5 | Search and filter factory patches, audition, rank similar sounds, mark favorites and manage personal presets. Name and recall searches in the preset browser and recording shelf. Tag personal or factory sounds and demo songs with shared named collections, search those names and transfer memberships. | File-system tags, collection membership for recordings and user files, and full navigation history across content types. |
| 4.6–4.10 | Local presets, song and clip imports, sampler pool and audio file pickers. In the sample instrument editor, select a WAV folder or files, search filenames and paths, audition sources before import and replace a mapped recording across its zones. Recordings can be searched, previewed and downloaded by take. | Persistent folder indexing and watching, arbitrary-format previews and similarity search across raw audio files. |
| 5.1–5.5 | Import MIDI and browser-supported audio, restore drafts and carry takes, sample banks and native plug-in prints in portable projects. | Open native Live Set/Clip assets and exchange a complete live third-party device graph between hosts. |
| 5.6–5.10 | Bundled source audio, asset integrity checks, storage feedback and source downloads. | Locate missing files across disks and manage dependencies and unused content across a project library. |

## Song construction and performance

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 6.1–6.6 | Place MIDI and audio on one song ruler, cue named locators, punch a fractional beat range, and draw linear-in-beat tempo ramps on the Studio or audio clock. Master rendering and MIDI interchange follow the tempo curve. | Arbitrary transport loops and drag editing of automation across tracks. |
| 6.7–6.15 | Copy or cut fractional time across Studio and recorded audio. Paste it repeatedly at an independent song cursor, insert silence, duplicate, delete and undo both workspaces together. Consolidate selected Studio or recorded lanes to individual aligned audio clips, or join eligible instrument regions to editable MIDI phrases. | Move clipboard content between projects, and consolidate arbitrary routed or externally generated performances with automatically captured hardware audio. |
| 7.1–7.5 | Launch scenes and capture their actual transitions, repeats, local tempos and fractional stop into an editable arrangement. | Capture individual slot launches, mixer gestures and arbitrary track stops as editable independent tracks. |
| 8.1–8.6 | Transpose notes and scale velocity across selected Studio clip sources. Select recorded passages across tracks and change their gain or fades in one undo. Piano roll, sample trim/reverse and warp controls remain available. | Extend selection editing beyond supported gain envelopes and instrument note operations to arbitrary clip/device properties. |
| 8.7–8.14 | Audition takes, loop a phrase, change sampler boundaries and replace a source. Export a Timeline waveform selection as a lossless source WAV. | Dedicated per-clip scrub and freely reversible offline sample processing. |
| 9.1–9.3 | Stepped tempo maps, warp markers, pitch-preserving Timeline stretching and track-level renders; Studio sampler can repitch by rate. | Add independently selected transient, tonal and complex-material algorithms; blind-test artifacts against source recordings. |
| 10.1–10.8 | Draw, select, move, resize, inspect and edit notes, velocity, per-note probability, seeded velocity ranges and expression lanes. Fold the grid to the pitches in use, show a chosen scale with its out-of-scale notes, and write results back to a Studio clip. | Simultaneous graphic editing on a shared multicolour note grid and labeled kit-piece lanes. Batch note transforms are available for selected instrument clip sources. |
| 11.1–11.3 | Author branching MIDI devices from note, key range, velocity, rhythm and sequence processors. Preview the output, apply it as an undoable phrase edit and carry devices in a project or separate file. | Cross-clip selection, arbitrary user-defined processors and third-party MIDI tool formats. |
| 12.1–12.6 | Play per-note bend, pressure and slide from an MPE controller or the touch fingerboard. Edit points, reopen the project, and exchange expression using MIDI files. Route a track to an exclusive lower-zone MIDI port. | Physical upper/lower-zone controller and receiving-synth interoperability, additional edit gestures and device-specific expression response. |
| 13.1–13.5 | Transcribe a clean monophonic melody. Slice a short imported or recorded sample at detected transients, adjust the boundaries, play individual pads and record a one-bar kit pattern. | Polyphonic harmony conversion, drum classification and measured transcription accuracy across music styles. |
| 14.1–14.3 | Extract timing and accents from a MIDI phrase or a percussive WAV. Set the recording BPM and downbeat, preview the groove and apply it as one undoable edit. Seeded randomness can vary individual note starts independently of groove timing or velocity. | Persistent live groove assignments across clips and measured extraction from dense mixes. |
| 15.1–15.4 | Load a Scala scale with octave or non-octave repeats, set its reference note and frequency, import a Scala keyboard map (.kbm) to remap or mute keys, and store it with a live or Studio patch. | MPE pitch output and microtuning exchange with a receiving hardware instrument. |
| 16.1–16.7 | Trigger a scene, queue clips on a boundary and play programmed scene repeats. | Per-clip gate/toggle/retrigger modes, selectable launch grids, legato launch offsets, conditional and probabilistic follow actions. |

## Recording, routing and audio production

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 17.1–17.5 | Select browser inputs, play a controller, send virtual keys and pads to a named MIDI output and channel, record instrument output, monitor Studio and Timeline together, route discrete channels of one supported interface to armed Timeline tracks, and schedule a Studio synth track to a named external MIDI port and channel. | Combine independent hardware devices on one clock and provide calibrated, latency-compensated hardware returns. |
| 18.1–18.4 | Track level, pan, mute/solo, meters, channel processing, eight group buses, two post-fader send effects, group-to-group sidechain compression, master level and limiting. | User-defined return graphs, device reordering, nested groups and recall of automated insert parameters. |
| 18.5–18.9 | Assign tracks to side A, side B or always on and mix between them with an equal-power performance crossfader. Track solo and virtual faders remain available. | Independent headphone cue bus, calibrated track delay, compensation and per-track performance reporting. |
| 19.1–19.5 | Arm mono channels and stereo pairs of one multichannel device, record all parts at a common frame, recover interrupted group recordings and undo their placement together. Mic/line, synth and MIDI phrase recording remain available. | Measure input-to-monitor latency and long-take dropout behavior on physical hardware, and capture multiple independent MIDI and audio ports. |
| 19.6–19.10 | Metronome, count-in, local take storage, 16-/24-bit PCM and 32-bit float master recording, plus retrospective MIDI capture. | Remote MIDI arm and independent punch ranges per input, per-input recording format selection and round-trip latency calibration. |
| 20.1–20.3 | Render a song or beat range with aligned starts and tails, print a group with its sidechain, or freeze an eligible direct Studio track to a portable stereo float cache. The source is retained and unfreezing restores live synthesis. | Freeze longer tracks and complex send, crossfader, group and hardware routing with measured delay compensation. |
| 21.1–21.7 | Pair simultaneous and imported audio takes across linked tracks, audition them and choose the same passage across microphones. Shared edits preserve source phase under matched warp maps. | MIDI take comping and phase management across independently warped sources. |
| 22.1–22.2 | Export stems from tracks with known sources. | Separate a *single already-mixed recording* into usable vocal, bass, drums and other stems, then evaluate bleed and artifacts. |
| 23.1–23.3, 24.1–24.4 | Print native instruments and serial effects, play a local instrument, or monitor up to four internal Studio tracks through independent instances of one selected effect chain. Each channel has its own controls and bypass. Parallel Studio and backing paths align to the streaming lead and longest reported latency. Record the live master or use portable printed inserts for offline masters and stems. | Different simultaneous live chain identities, arbitrary Timeline/group/send inserts, native sidechain pin routing, native song automation, unreported-delay handling and physical round-trip calibration. |
| 25.1–25.8 | Four named assignable macros, virtual faders, a percussion kit, instruments and sample tracks. | Nested instrument/effect/MIDI racks, parallel chains, velocity/key/selector zones and separable drum chains. |
| 26.1–26.9 | Record and edit supported performance controls and synth automation in phrases, and reopen automation with the project. | Track gain/pan, master level and A/B crossfader can follow hold/linear arrangement lanes. Return and insert automation, write/latch controls, curves and numerically editable gesture recording remain open. |
| 27.1–27.5 | Phrase automation and supported MIDI controller values travel with the clip. Timeline recordings have independent gain envelopes that follow their original audio through warp, trim and whole-song edits. | Independent looping modulation envelopes, audio-clip pan and device parameter envelopes, and relative modulation across arbitrary parameters. |
| 28.1–28.4 | The Studio stage follows the audible mix. Timeline can score a local reference video, scrub by frame and relink on another computer. The desktop movie tool copies the encoded picture and replaces its soundtrack with the exported score. | Multiple picture clips, in-app movie assembly and export, variable-frame-rate frame indexing and professional picture-sync calibration. |

## Instruments, extensions, hardware and validation

| Live 12 reference | CHROMAFORGE workflow | Remaining acceptance target |
| --- | --- | --- |
| 29–31 | Synthesis, sampling, playable percussion, MIDI processing and audio effects. | Test each native device family and preset interchange individually. See the device inventory. |
| 32, 33 | Create original MIDI processors in the project workshop, connect nodes in series or parallel, audition the result, save the device and exchange its versioned definition. Play supported graphs from the controller. | General-purpose audio/instrument DSP authoring, third-party Max device compatibility, scripting APIs and live device dependency management. |
| 34.1–34.2 | MIDI Learn with pickup and ranges, named input/output ports, channel selection and panic. Virtual keys and pads send performance gestures over MIDI. A dedicated return-path diagnostic measures round-trip MIDI timing through selected ports. The command menu exposes playing and editing actions. | Computer performing-key assignments can be remapped. Hardware LED/motor feedback and scripted bidirectional control surfaces. |
| 35, 36 | Standard MIDI keyboards, pads and mapped controllers use Web MIDI. | Test touch strips, sequencing, drum and melodic layouts, displays, encoders and bidirectional state with physical Push devices. |
| 37.1–37.3 | Output 24 pulses per quarter note from the Studio arrangement clock, including position and transport messages. Inspect incoming clock rate and jitter and enable supported hardware transport commands. | Network Link, continuous external tempo-slave following and drift/jitter benchmarks on physical devices. |
| 38.1–38.3 | Up to 32 Studio tracks and 64 audio Timeline tracks, bounded voice counts and visible-track paging, reduced visuals, workers for expensive import/render operations, chunked audio storage and resource limits. | Calibrated multi-hour, multi-device stress tests, underrun monitoring, CPU/disk profiling and project recovery after forced interruption on hardware. |
| 39, 40 | Eight-pair float summing, same-rate PCM transfer, Timeline pan and recorded MIDI timing have numerical checks and downloadable evidence. | Controlled comparisons for resampling, spectral artifacts, gain neutrality, device delay and actual MIDI-to-speaker latency across systems. |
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
2. **Construct and revise a song on one timeline.** Extend whole-scene performance capture to per-slot launches and mixer gestures. Extend the reusable per-song clipboard to cross-project exchange. Support destructive-to-copies edits and consolidation of external returns with measured latency.
3. **Exchange a complex mix.** Extend the four-channel live monitor and portable per-track prints to different simultaneous chain identities, arbitrary return routes and calibrated hardware inserts. Reopen a project on a second installation and compare each track and the master.
4. **Expand the sound library by capabilities.** Session Steel supplies a chromatic recorded guitar with three velocity layers and alternate string positions. String Workshop supplies plucked and hammered waveguide programs. The sample instrument editor adds custom note and velocity zones, alternating takes, trim, levels, sustain looping and SFZ interchange for supported mappings. Remaining work includes simultaneous stacked layers, independent per-pad sound design, granular synthesis, bowed strings and resonant bodies. A larger preset count alone does not close these rows.
5. **Validate ease of use.** Observe first-time musicians making and retrieving a WAV, and experienced producers moving a finished arrangement into another DAW. Publish completion times, user errors and controller/driver details alongside listening results.
