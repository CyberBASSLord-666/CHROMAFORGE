# Stereo sample instruments

The sample instrument editor preserves the left and right channels of an imported stereo WAV. A single instrument can combine mono and stereo recordings, velocity zones, round-robin alternates and up to eight simultaneous mapping layers. Stereo recordings keep their original sample rate and use the same trim, loop and note envelope on both channels.

Existing mono instruments keep their source IDs, bank identity and playback path. Loading an older instrument does not manufacture a right channel or change its sound.

## Build a stereo instrument

1. Open **Sound design** and choose **Build a sample instrument**. For an existing sampled preset, choose **Edit sample instrument**.
2. Leave **Preserve stereo WAV channels on import** selected. Choose **Add WAVs as zones**, then select a short stereo WAV. A filename such as `Room_C4.wav` identifies MIDI note 60 as the original pitch. Check **Root key** if the recording uses another pitch.
3. The recording list identifies the take as **Stereo**. Set the lowest and highest keys and its velocity range. The waveform includes peaks from both channels, so a recording with sound only on the right remains visible.
4. Choose **Listen to mapped note**. Test several notes and playing velocities. Both source channels pass through independent filter state; pitch, filter movement and the amplitude envelope apply together.
5. Choose **Use instrument** and close the editor. Play the instrument normally, then **Save project**. The saved project retains its stereo source audio and the complete mapping.

The guided **Build an instrument from stereo recordings** lesson observes a successful stereo import, an audition that includes a stereo source, applying the instrument and saving the project. An audition whose round-robin alternatives mix mono and stereo does not claim that every strike was stereo; an all-stereo selected layer provides the unambiguous lesson check.

## Combine stereo room sound with a mono attack

Import the stereo room recording as layer 1. Choose **Add WAVs as new layer** and import a mono close recording at the same root pitch. Both layers play when their key and velocity ranges match the note. Reduce **Level** for either zone to balance their contributions.

Stereo recordings use independent, center-unity left and right levels. They retain their captured image instead of receiving the synthesizer's subtle mono-note pan spread. A mono recording in the same instrument keeps that established mono balance. Use the zone levels and downstream mixer controls to set the desired combined level and stereo balance.

Use **Add alternate takes** when several recordings should cycle on repeated notes. Each zone has its own round-robin position. Both mono and stereo alternatives are supported, but their different captured images may make the stereo position change between strikes. A held mono/legato voice retains its currently selected take, matching the existing sampler behavior.

## Shape the note without editing its recording

Set **Trim start** and **Trim end** to the playable portion of the source. Both channels read from one playback position, including interpolation during transposition. Trim and loop edits leave the stored source PCM intact.

Enable **Loop while held**, then set **Loop start** and **Loop end** within the playable trim. The first pass plays the attack before entering the interior loop. The loop crossfade uses identical positions in both channels.

Under **After key or pedal release**, choose one of these behaviors:

| Choice | Result |
| --- | --- |
| **Play the recorded tail** | Note release, or pedal release after a held note, completes any active loop splice and continues into the recording's tail. The amplitude release envelope still applies. |
| **Keep looping during release** | The source continues its loop while the amplitude release envelope fades the note. |

Per-note pitch expression and pitch bend move both source channels together. A source that reaches its end without looping becomes silent; raising or lowering the sustain pedal does not revive an exhausted recording.

## Choose mono deliberately

Clear **Preserve stereo WAV channels on import** before adding or replacing a WAV when you want a mono mix. This explicitly averages its left and right channels before PCM16 conversion. Existing recordings keep their current layout. Opening a native instrument file or an SFZ mapping preserves the layout stored in its recordings.

A stereo source whose channels cancel when averaged can become silent when mixed to mono. Keeping stereo preserves those individual signals. The browser fixture uses exactly opposite left/right recordings to verify that preservation.

## Portable files and unchanged limits

The importer accepts mono or stereo WAV at 8–192 kHz: integer PCM at 8, 16, 24 or 32 bits, or 32-bit float. It stores signed PCM16 at the source sample rate. A stereo frame contains one left and one right PCM16 value; both values count toward the audio budget.

| Limit | What it counts |
| --- | --- |
| 32 recordings | Distinct source recordings in one instrument. A stereo source counts as one recording. |
| 64 zones | Mapping entries. Existing independent layers and round-robin rules still apply. |
| 2 MiB per recording | Decoded PCM16 bytes across all channels: 1,048,576 mono frames or 524,288 stereo frames. |
| 4 MiB per instrument | The sum of decoded PCM16 bytes in its source recordings, regardless of how many zones reference them. |
| 8 MiB native instrument file | The complete `.chromainstrument.json` file, including base64 source audio and mapping metadata. |
| 16 MiB preset bank | The complete preset-bank file. Shared sample instruments are stored once. |
| 16 MiB project metadata | Project information outside the sampled-audio payload retains the existing metadata limit. |
| 64 MiB sampled project JSON | The complete encoded project document when using the larger sampled-project allowance, including base64 recordings and metadata. This is not a 64 MiB decoded-PCM allowance. |

At 48 kHz the per-recording frame allowance is about 21.85 seconds for mono or 10.92 seconds for stereo. Higher sample rates reach that byte limit sooner. The importer reports an over-budget recording instead of truncating it. Shorten the source or deliberately import a mono mix. Adding layers, replacing a take and importing SFZ all count both channels against the same limits.

Portable formats advance only when the saved content needs them:

| File | Content | Writer version |
| --- | --- | --- |
| Native sample instrument | Basic mono mapping | 1 |
| Native sample instrument | Mono with extended layers or loop settings | 2 |
| Native sample instrument | Any stereo recording | 3 |
| Preset bank | No embedded sample instrument | 1 |
| Preset bank | Basic mono sample instruments | 2 |
| Preset bank | Extended mono sample mappings | 3 |
| Preset bank | Any stereo sample instrument | 4 |
| CHROMAFORGE project | Stereo in the main patch, any Studio track, or both | 18 |

Projects using only earlier features retain the appropriate earlier project format. The current reader still opens the supported older native instrument and preset-bank versions. Older application versions that do not understand the new format should use exported audio instead of attempting to discard the right channel.

**Download instrument** writes the source audio and mapping together. Preset-bank and project export share one immutable instrument payload when several patches or tracks reference the same bank. Live and offline contexts receive their own transferable PCM copies, with one copy per distinct take in each bank. Preparing the same bank again in one context reuses the installed bank, and transferring it to another context does not detach the reusable source data.

## Exchange an SFZ map

SFZ export keeps the established mapping syntax and ZIP structure. A mono recording is still written as a mono PCM16 WAV. A stereo recording is written as a stereo PCM16 WAV with its interleaved left/right codes unchanged. Key and velocity ranges, root pitch, gain, simultaneous layers, alternate takes, trims and supported loop settings follow the existing SFZ exchange rules.

Import the `.sfz` and its accompanying WAVs together. CHROMAFORGE preserves the source channel count and reports unsupported map operations. SFZ carries the sampler map and source recordings; CHROMAFORGE sound-design effects and visual mappings belong to its native project or preset formats.

## Verification and practical scope

`tests/stereo-sampler.test.ts` contains 11 focused checks. The two legacy mono fixtures use bank identities and rendered stereo PCM hashes captured before the stereo implementation. Both remain exact. Other checks cover stereo and explicit-mono WAV conversion, strict channel/length validation, unchanged budgets, opposite channels, one-sided input isolation, mixed-layer summation, loop and pedal release, MPE pitch, block-boundary parity, portable formats, SFZ PCM, context transfer ownership and bundled mono PCM decoding.

The affected model, sampler, recorded-instrument, SFZ, collection, native-program and FM4 suites passed **67 of 67 tests**. The native rack adapter check additionally verifies that controls for tracks with different upstream pad delays reach the correct native input frame, with independent stop/restoration behavior.

A separate compatibility audit loaded the original 1.17 SFZ writer from the repository revision and compared its complete ZIP output with the new writer. A basic mono instrument produced the same 4,648 bytes, and an instrument with independent layers, alternate takes and interior loops produced the same 5,122 bytes. Both archives were byte-for-byte identical. Stereo export is covered separately by exact source-PCM, channel-header and loop-geometry roundtrip tests.

Run these local checks from the repository root:

```sh
node --import tsx --test tests/stereo-sampler.test.ts tests/native-program-automation.test.ts tests/recorded-instrument.test.ts tests/user-instrument.test.ts tests/sfz.test.ts tests/sample-collection.test.ts tests/model.test.ts tests/fm4.test.ts
npx tsc --noEmit
```

The development page `tests/browser/stereo-sampler.html` operates the actual editor, invokes the actual audition engine and compares production AudioWorklet output with `InstrumentDSP`. **All nine checks passed in the managed Chrome preview.** They cover stereo import, mixed layers, trim/loop controls, learning actions, native and preset-bank transfer, format-18 project reopen, retained editor settings, opposite-channel output and repeated independent-context rendering.

Each rendered phrase contained 48,000 frames at 48 kHz:

| Browser render | Maximum live/offline PCM error | RMS | Peak | Last 512 frames | Reusable source PCM |
| --- | ---: | ---: | ---: | --- | --- |
| Opposite stereo channels | 0 | 0.006270255931132402 | 0.01633656769990921 | Silent | 16,384 bytes retained |
| Mono/stereo layers, first context | 0 | 0.011423682994820014 | 0.04736112058162689 | Silent | 24,576 bytes retained |
| Mono/stereo layers, second context | 0 | 0.011423682994820014 | 0.04736112058162689 | Silent | 24,576 bytes retained |

The opposite-channel render also had exactly zero error in `left + right`, confirming that the source channels were retained rather than averaged. Repeated preparation in each context and transfer into a second context left the original decoded source buffers intact.

The first browser attempt passed its seven UI/format checks and produced exact PCM, but failed the independent RMS floor: the fixture had applied a 1,900 Hz band-pass filter to a 193 Hz source, followed by the intended −9 dB zone level. Its RMS was 0.0006070211996243871. An independent source/DSP probe reproduced that value. The fixture now uses an 8,000 Hz low-pass filter with no filter-envelope sweep so its source lies in the passband. The source, −9 dB zone level, event schedule and 0.001 RMS acceptance floor were retained. This correction changed the verification setup, not the production sampler.

These checks establish browser behavior and software audio, not physical interface or speaker qualification.

This remains a bounded sampled instrument: source PCM is held in memory and interpolation follows the existing sampler. Stereo support does not add disk streaming, microphone-position mixing beyond the existing layers, external-library relocation, new SFZ opcodes or a different resampling quality mode.
