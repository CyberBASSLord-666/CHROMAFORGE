# Device verification boundaries

The focused device tests cover graph validation, legacy serialization, native parameter descriptors, exact hold and splice edges, accumulated oscillator phase, shared dynamics state, macro ownership and variations, bus routing, pad budgets and source-freeze identity.

The actual-browser fixtures use the production Web Audio graphs. `effect-graphs.html` checks parallel nulls, measured native latency, delay time, room decay, chorus repeatability, stereo-linked worklet dynamics, automation windows and macro PCM. Its source-relative scheduling cases compare motion after native latency against an analytical phase reference and verify a rack output hold at the delayed source timestamp. `drum-pad-effects.html` checks shared overlapping-hit processing, configured-pad alignment, source choke with persistent tails, and freeze capture/replay.

## Timing compatibility

Old flat settings and native DSP transfer functions remain unchanged. Source-relative delay compensation intentionally corrects downstream automation and LFO timing after intrinsic latency, including saturation and the original channel compressor. Those previously uncompensated chains are not promised to reproduce their old output sample for sample. Unprocessed or bypassed legacy paths are checked for exact preservation; this does not imply exact equivalence for every processed old project.

A tempo-map seconds/beat round trip may land one floating-point unit below a control knot. The exact native-time scheduler must evaluate both sides from the supplied knot: the right side takes the knot value; the left side takes the preceding held value or incoming ramp value. The regression uses beat 1.123 in a 100→160 BPM ramp and does not relax the PCM timing tolerance.

These fixtures use generated signals and the browser's production audio implementation. They do not qualify physical audio interfaces, speakers, vendor plug-ins, or end-to-end external hardware latency. Observed browser results are recorded separately in the evidence checkpoint file by the coordinating agent.

### Native compressor reference

The original channel compressor is a native `DynamicsCompressorNode`. A ratio of 1 is not an audio bypass. The independent browser probe at 48 kHz sent a 0.1 impulse at frame 2000: raw native nodes with knee 0 and knee 10, and the production channel strip, each produced the same single-sample impulse of 0.06415152549743652 at frame 2288. Three native compressors and three production strips also matched, with their peak at frame 2864. These observations establish integer arrival latency and native gain behavior separately; they do not establish transparent unity gain. Compensation fixtures therefore compare against independently constructed native compressor references while retaining strict sample timing and PCM assertions.

The [Web Audio processing specification](https://www.w3.org/TR/webaudio/#DynamicsCompressorNode) initializes the detector average to 0 and compressor gain to 1, and retains the detector and envelope state across processing blocks. Its makeup stage depends on the static compression curve. The [archived Blink implementation](https://chromium.googlesource.com/chromium/blink/+/refs/heads/main/Source/platform/audio/DynamicsCompressorKernel.cpp) corroborates the initial states and applies the envelope gain to an integer delay-buffer read, with no unity-ratio bypass. Startup envelope behavior is a plausible explanation for the measured gain; the archived source is not treated as the exact current browser implementation. No production DSP or legacy knee setting is changed to make the reference comparison pass.

## Delay storage admission

Native insert, pad, alignment, return and monitor-padding delays share a 256 MiB budget per audio context. Reservations use the declared maximum delay, round it up to a 128-frame boundary, add two guard quanta, and multiply by the maximum incoming channel count and Float32 width. This is a conservative capacity accounting policy, not a measurement of total browser process memory. Audio assets, convolution buffers and instrument DSP have separate lifetimes and limits.

Reservations precede native allocation and release on failure or actual graph disposal. Old and retiring paths retain their reservations throughout a replacement. Serial, nested-rack and pad replacements are tested for rollback: failure preserves old connections and input identities, leaves the supplied document untouched, and permits retry with the same proposed settings object. Alignment paths allocate only their required bounded capacity and use the direct path at zero delay. Every real-browser effect and pad render now asserts zero outstanding delay bytes after graph disposal.
