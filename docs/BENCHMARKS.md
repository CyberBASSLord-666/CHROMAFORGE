# What the release measurements establish

These results cover CHROMAFORGE’s local instrument, packaged application and downloadable audio. Release jobs contain the actual runner, browser and outcome for each platform. The active product scope is [play, capture and export](PRODUCT-SCOPE.md). Earlier DAW comparisons and their measurements remain historical references. Ableton Live 12 Suite's native executable, a physical MIDI keyboard, an audio interface with a loopback cable, and human listening participants were unavailable in the earlier local evaluation.

## Startup accounting for the focused workspace

Version 1.19 introduces a default focused instrument and an explicitly selected
legacy workspace. The measurement script's schema 2 follows each required boot
path, including its selected dynamic workspace import. Top-level `javascript`
and `css` totals represent the **complete default instrument graph**; `bootstrap`
alone excludes the interface that the musician needs and is not a comparable
startup result. Separate `workspaces.instrument` and `workspaces.legacy` graphs
count their required restoration/session modules and static dependencies once.

Run `npm run build` followed by `npm run measure:startup` against the same source
candidate. The report retains asset and manifest hashes, runtime and application
versions, required roots, and deferred entries. The package version is read from
source, so a version label alone does not establish that an existing `dist/` was
rebuilt. Preserve the final candidate's report with its verification record.
[Method and limits](ENGINEERING.md#local-checks-and-startup-measurement) ·
[Measurement script](../scripts/measure-startup.mjs)

The method change is not a measured speedup. No 1.19 payload, startup-time,
interaction, memory or physical audio-latency result is asserted by the historical
tables below. Final candidate evidence belongs in [VERIFICATION.md](../VERIFICATION.md).
Comparisons must include the required dynamic workspace bytes on both sides and
retain any differences in measurement scope. Fonts, audio assets and optional
panels remain outside these payload totals.

### Measured 1.19.0 candidate payload

| Selected boot graph | JavaScript bytes | Per-file gzip bytes | CSS bytes | CSS gzip bytes |
| --- | ---: | ---: | ---: | ---: |
| Default instrument | 892,630 | 296,734 | 76,035 | 18,847 |
| Legacy workspace | 1,100,418 | 366,963 | 66,032 | 17,172 |

The [1.19.0 report](evidence/startup-1.19.0.json) includes the dynamically selected
interface and restoration graph, not just the bootstrap. Compared with 1.18.1's
then-default static graph, default JavaScript falls by 197,407 raw bytes (18.11%)
and 61,672 gzip bytes (17.21%). Both totals include the interface needed at boot;
the 1.19 report resolves Vite's source-less emitted workspace aliases using only
unambiguous direct boot imports. No speed, memory, installed-size or latency claim
is inferred from the byte comparison. The legacy workspace remains distributed.

## Playing latency

### Initial JavaScript payload in 1.18.1

**Historical release measurement.** These numbers retain the 1.18.1 source and
static-entry method; they are not a measurement of the focused default route.

The optional-panel refactor uses the existing React/Vite stack. It defers the Phrase editor body, MIDI connections, Project desk and native-rack controls. The production entry plus its recursively imported static JavaScript totals **1,090,037 bytes**, down from **1,159,459** in 1.18.0. Per-file gzip totals fall from **379,411 to 358,406 bytes**. The reduction is **69,422 raw bytes (5.99%)**, or **21,005 gzip bytes (5.54%)**. The independently cacheable React and factory-voice chunks are unchanged.

These final totals include the modal accessibility correction. Its focus-trap/tabbable adapter and layout lifecycle add **21,418 raw bytes / 7,270 per-file gzip bytes** relative to the rejected first candidate. The final reduction above is the net result after that cost, not the earlier candidate's larger but incomplete improvement. The [rejected candidate record](evidence/1.18.1-rejected-candidate.json) identifies that source; its committed startup report remains available in that commit.

The baseline was measured from the 1.18.0 HTML entry and its two static module imports. The after measurement traverses Vite's standard manifest, counting each static asset once. Both use Node 24.22.3 and default `zlib.gzipSync` options. Reproduce with `npm run build` followed by `npm run measure:startup`. [Baseline asset hashes](evidence/startup-1.18.0.json) · [After measurement and deferred entries](evidence/startup-1.18.1.json) · [Method walkthrough](lessons/engineering-iteration.md)

This is a payload comparison, not a new startup-time or audio-latency benchmark. Dynamic panel downloads, fonts and audio assets are excluded; the complete application is not 5.99% smaller. First-open latency, real network compression, mobile CPU and total memory need separate measurements. The playing-latency observations below retain their original version and environment scope.

### Existing event-to-audio observations

A browser automation driver pressed and released A 24 times through a fresh profile. Each keyboard event captured the active audio clock. An independent AudioWorklet monitored the post-master analyser and timestamped the first sample over 0.006 of full scale following at least 65 ms of quiet. The instrument used a 2 ms sine attack and its standard master dynamics. The observer ran on a silent parallel output. FFprobe independently decoded the resulting stereo 16-bit capture. The local server and virtual audio backend ran on Linux at 44.1 kHz.

| Browser | Trials | Event to first output sample, median | 95th percentile | Maximum | First render of Start audio | Audio activation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Google Chrome for Testing 158.0.8127.88 | 24 | 6.33 ms | 17.94 ms | 17.94 ms | 202 ms | 182 ms |
| Microsoft Edge 131.0.2903.147 | 24 | 6.33 ms | 17.94 ms | 17.94 ms | 214 ms | 199 ms |

One cold navigation and activation were timed per browser. Startup varies with cache, processor and network. The 48 attacks quantify the internal event-to-audio path. End-to-end timing through a USB keyboard, audio driver, DAC and speaker requires a physical reference. The host exposed no hardware audio or USB device nodes, and both brand builds returned NotAllowedError when asked for a native MIDI port. Simulated MIDI ports are used separately for protocol testing.

[Chrome observations](evidence/1.7-chrome-linux.json) · [Edge observations](evidence/1.7-edge-linux.json) · [Measurement program](../scripts/measure-release.ts)

## External MIDI timing

Each brand ran 40 attacks per port mode at 125 ms intervals. The simulation retained each requested Web MIDI timestamp and its observed browser-driven delivery time. The falling-back port implements cancellation using a foreground timer. After an initial test exposed jumps in the browser’s wall-clock estimate, playback was changed to anchor once and correct drift gradually.

| Browser | Scheduled interval error p95, timestamped port | Scheduled interval error p95, fallback | Simulated delivery jitter p95, timestamped / fallback |
| --- | ---: | ---: | ---: |
| Chrome 158 | 0.01 ms | 0.81 ms | 6.50 / 6.88 ms |
| Edge 131 | 0.75 ms | 0.84 ms | 5.47 / 8.52 ms |

The UI tests also exercised disconnection, re-arming, sustain, pressure, repeated notes, seeks, Panic and feedback prevention. Ableton publishes physical interface tests at two sample rates, several buffer sizes and approximately 50% CPU load. Their results cannot be ranked against a simulated port under a different clock and load. [CHROMAFORGE MIDI route tests](../e2e/studio-hardware-midi.spec.ts) · [Ableton Live 12 MIDI Fact Sheet, chapter 40](https://www.ableton.com/en/live-manual/12/midi-fact-sheet/)

## Audio files and alignment

- **Same-rate stereo transfer.** Ten Timeline WAV exports per browser were decoded independently with SciPy. Every interior sample of both channels matched the source in the unity transfer, and the complete 88,200-frame file matched with silent boundaries. Audible content at the ends receives the documented click-prevention fades. This test found and led to corrections for one-code PCM16 rounding and pan leakage into digital silence. [Inputs, residuals, hashes and method](NEUTRALITY.md) · [Ableton Live 12 Audio Fact Sheet, chapter 39](https://www.ableton.com/en/live-manual/12/audio-fact-sheet/)
- **Linked microphone comp.** FFmpeg decoded two 32-bit float, 44.1 kHz stereo stems of 88,200 frames each. The near microphone switched 550 → 220 → 550 Hz and the room microphone switched 770 → 330 → 770 Hz. All 20 reference impulses aligned to the same sample. Reopening the portable project in a fresh profile yielded identical master PCM. Sources were generated test signals. [Linked-comp fixture](../e2e/timeline-linked-comp.spec.ts)
- **Sidechain.** A 125 Hz key attenuated a sustained 600 Hz group by 15.46 dB in the steady portion. The isolated program contained less than 0.000001 of full scale at the key frequency. Tests also measured the return to the original level after the key stopped, the complete live recorded master and the isolated track and group exports. [Sidechain fixture](../e2e/group-sidechain.spec.ts)
- **Musical export.** A separate clean browser opened the owner-private hosted app, imported the six parts of Cathedral Relay and downloaded its master with a two-second effects tail. FFprobe reported stereo signed PCM16 at 44.1 kHz for 45.230272 seconds. FFmpeg’s EBU R128 scan measured −21.2 LUFS integrated, 4.1 LU loudness range and −6.4 dBTP true peak. SHA-256 was `2e88b5431ce6c08cb9f6b93479e8b84eb67b5507d48db300daf945539d8424d5`. This is the tested v1.6 arrangement export. It is a headroom-preserving mix for further work.

## First-use observation

One AI evaluator was given four tasks and access only to the visible v1.6 desktop instrument. It received no instructions identifying the controls or routes. It completed the tasks without consulting Help. Times include reading and remote UI actions. This is an unmoderated machine walkthrough with one evaluator. It provides no population-level usability or human listening scores.

| Task | Time | Observable outcome |
| --- | ---: | --- |
| Play a sound | 8 s | Started audio and played C3. Voice count and output meter responded. |
| Create and download audio | 20 s | Played C3, E3 and G3. A six-second, 1.1 MiB take opened in the receipt, preview changed to Pause and the browser received a download. |
| Hear an original arrangement | 24 s | Found Midnight Switchboard, inspected its five parts, imported and started the arrangement. “Preview” had implied that the first click would play audio. |
| Recover the last file | 5 s | Reopened the identical filename and size in Project → Last WAV, following the instruction on the receipt. |

The observed demo friction prompted v1.7's one-click Listen operation. A follow-up on the candidate reached the playing preview in 9.6 seconds via two clicks from Performance, including the time to observe the playing state. The evaluator also found that closing the browser returned to Studio. A subsequent UI-only check launched and closed a playing demo from Performance and Timeline. Both workspaces were restored, with keyboard focus on Browse demo songs. Its monitor bus sits outside the active project and recorded master. A separate production test checks audible pitched and drum content and sample-for-sample silence in the concurrently recorded master.

## Reproduce the timing and platform checks

Build the corresponding tag and serve it locally with `npm ci`, `npm run build` and `npm start`. With Chrome or Edge installed, point `CHROMAFORGE_BROWSER` at the executable. Run `node --import tsx scripts/measure-release.ts ./measurement-output` in a second terminal. The command writes raw event/frame observations and the actual WAV. Install FFmpeg to enable the independent FFprobe pass. A different server may be selected with `CHROMAFORGE_URL`.

Seven layout fixtures span 320×568 through 2560×1080, including 640×320 short landscape. They exercise control reachability, touch hit locations, actual record/download and later project access in Chrome and Edge. Ableton publishes minimum desktop display sizes of 1366×768 on Windows and 1280×800 on macOS. These are separate operating envelopes. CSS emulation, a native OS browser and a physical device with an attached keyboard are different tests. The platform workflow launches the same unpacked ZIP on additional operating systems and records which checks completed. [Layout fixture](../e2e/device-acceptance.spec.ts) · [Native platform checks](PLATFORM-CHECKS.md) · [Ableton computer specifications](https://help.ableton.com/hc/en-us/articles/209775305-Computer-specifications-for-running-Ableton-Live)

The feature comparison identifies the remaining gaps by workflow and device. Third-party plug-in and Max hosting, native project compatibility, physical controller behavior, and human preference remain outside the evidence collected here. [Workflow comparison](SUITE-WORKFLOWS.md) · [Device comparison](SUITE-DEVICES.md)
