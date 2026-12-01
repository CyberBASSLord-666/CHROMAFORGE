# Keep processed tracks in time

Studio automatically aligns the fixed processing delay of its stock track, drum-pad, group and return inserts. There is no compensation switch to configure. Musical echo intervals, reverb tails and an EQ's tonal phase remain part of the sound.

## 1. Compare a dry and processed attack

1. Put the same short kick or click on two tracks at the same arrangement beat. Keep both tracks centered while you compare them, or pan one left and the other right to inspect their attacks independently.
2. Open one track's channel strip. Enable its compressor, choose a unity ratio for the timing comparison, and leave makeup gain at zero. Play the arrangement again.
3. Add saturation if you want a deliberately different sound. Processing can change the waveform and transient shape; the app compensates the processor's fixed delay rather than making two different sounds identical.
4. Route one track through a mixer group and enable that group's channel strip. The direct path and group path remain on the same compensated timeline.
5. Stop before changing processing that adds or removes fixed delay. If a permitted live edit changes that delay, Studio finishes at the current audible beat and shows a notice asking you to restart with the new timing.

Expected result: enabling a processor does not introduce an extra track or group timing offset. A muted track or unused configured pad retains its place in the timing plan, so a mute gesture or a later pad hit does not move the rest of the song.

## 2. Process one drum pad and keep its tails

1. Open a drum track's **Sample drum rack**. Choose **Drum pad MIDI key**, then **Load pad sample** or select an existing sound.
2. Open the selected pad's **Pad effects**. Add an echo or room effect and play the pad several times. Hits on this pad enter one shared effects strip, so their tails overlap naturally.
3. Give two pads the same choke group and play the second after the first. Choke stops the first source hit. An echo or room tail already produced by that pad can continue.
4. Play a factory pad or another custom pad with no enabled processing. Its source is aligned with the processed pads. Even a configured pad that has not yet been struck contributes to this alignment.
5. Use **Stop pad sound** to stop the current audition. Audition owns separate voices from the transport; stopping an audition does not cancel a scheduled drum pattern.

Pad processing happens before the track strip, fader, sends and group processing. Edit pad effects while Studio is stopped. The rack shows its remaining effect capacity, including devices stored inside nested racks. Actual pad playback records the `drum-pad-effects-played` learning activity.

## 3. Freeze once and keep the mixer editable

1. Place the processed drum clip in Arrange and play it. Before freezing, set **Output** to **Studio master**, both Echo and Room sends to zero, **Crossfader assignment** to **Always on**, and external MIDI to **No external output**. If you used a mixer group in the previous exercise, return this track to Studio master first.
2. Stop, then choose **Freeze track**. The source freeze includes the drum-pad processing and its tails, with its fixed processing delay trimmed once.
3. Play Arrange again. The frozen source bypasses the live pad effects because those effects are already in the audio. The track's own mixer strip remains after the cache.
4. Change the track fader or track effects and replay. These mixer edits do not require the source freeze to be baked again. Changing a pad's source processing makes the old source cache stale.
5. Choose **Unfreeze track** to return to editable source playback. Use Studio Undo when you want to restore a previous project edit.

A normal source freeze requires the direct-route settings above. Adding a group, send, crossfader side or external MIDI output makes that cache ineligible, and playback uses the editable source. The complete arrangement can contain at most 108 seconds before the fixed 12-second effects tail; all frozen tracks share a 96 MiB cache budget. Longer parts can be bounced to Timeline.

If you launch an editable Session clip while Arrange is playing a frozen source, its source timing can change. Studio then finishes the previous transport and starts the requested Session launch on a fresh clock. It shows a source-timing notice, retains any finished capture for review, and clears old queued launches and held repeats. The requested launch runs once. This avoids changing a delay line underneath a sustained sound.

## 4. Export a range or aligned stems

1. Choose **Export song** and select **Stereo mix · WAV**, **One track stem · WAV**, or **Mixer group · WAV**.
2. Set the same range and tail when comparing several files. Use a short range starting between beats if you want to verify that automation and sustained notes are chased correctly.
3. Render the complete song and the selected range. The range uses the same compensated audio timeline as that part of the full render; processing does not add extra leading silence or change the requested file length.
4. Import the stems into another project with their starts aligned. Track and group processing are included where the export controls specify them. A musical echo remains an echo after compensation.
5. Save the project to retain its effects, pad settings and arrangement. Compensation is derived from those settings and the audio context's sample rate when playback or rendering is prepared.

Native plug-in monitoring retains its separate common software lead. Pad processing reaches a native track insert first; native control changes follow that pad-delayed input without adding the common lead twice. Hardware round-trip delay and the companion's real plug-in path still need checking on the equipment used for a performance. The export panel explains whether a native effect is available as a printed insert for a rendered WAV.

## Verification reference

The focused tests in `tests/studio-latency.test.ts` cover the shared track/bus plan, parameter-only edits, capture preservation at one audible stop beat, and the frozen-source transition to exactly one held Session launch. `tests/latency-pad.test.ts` covers bounded alignment buffers, zero-delay direct routing, release of unused capacity, and recovery when a replacement allocation fails. Native graph tests preserve the existing common-lead timing and release its delay reservation on teardown.

The browser fixture at `tests/browser/studio-latency.html` renders real Web Audio impulses, processed sidechain signals, return echo timing, and actual Studio WAV output across fractional tempo changes and a selected range. Its combined native test simulates a correctly delayed native return; it does not replace a desktop companion or hardware round-trip test. `tests/browser/drum-pad-effects.html` separately exercises shared pad processing, an unstruck pad's contribution to alignment, choke tails, and freeze/replay. A test page is evidence only after its checks have run and reported success.

The browser's legacy compressor has a stateful startup envelope even at a unity ratio. The diagnostic `tests/browser/native-compressor-probe.html` measures raw browser nodes independently of the channel strip. Alignment tests therefore compare against independently wired raw compressor and delay references, retaining exact impulse-position and PCM checks. A unity ratio is useful for hearing timing, but it is not a promise that the native compressor's initial samples equal the dry source.

### Observed browser verification — 1 December 2026

The managed browser completed all six Studio alignment checks successfully. These measurements describe that browser run; the app measures native effect latency again for each audio sample rate instead of assuming these frame counts on another system.

| Check | Observed result |
| --- | --- |
| Zero-latency parallel paths, 48 kHz | Both impulses at frame 2,000; independent-reference PCM error zero. |
| One stock legacy compressor, 48 kHz | Both impulses at frame 2,288; measured insert delay 288 frames; reference PCM error zero. |
| Pad + track + group processing with simulated native lead, 48 kHz | Each stock stage contributed 288 frames and the simulated native lead contributed 273 frames. Both impulses arrived at frame 3,137; reference PCM error zero. |
| Echo return insert | Direct and return processing were aligned while the musical echo retained its 6,000-frame interval. |
| Processed sidechain detector | Production PCM equaled the independently wired processed-key/program-delay reference exactly. |
| Fractional tempo, automation and WAV range, 44.1 kHz | Complete render: 78,292 frames. Selected range: 54,394 frames, exactly the expected length and PCM crop. Complete render versus independent native/control-clock reference: maximum absolute error 2.24 × 10⁻⁸. |

Every tested production graph released all of its tracked delay storage on disposal. The separate Timeline suite completed eight checks, including a measured 264-frame legacy compressor delay at 44.1 kHz, cross-rate 48 kHz worker/chunk parity, and preserved output length. The pad suite independently passed all four checks, including shared processing, unstruck-pad alignment, continued choke tails and freeze/replay with processing trimmed once. These browser tests validate the stock graph and the simulated native timing contract; real companion plug-ins and interface latency remain equipment-specific checks.
