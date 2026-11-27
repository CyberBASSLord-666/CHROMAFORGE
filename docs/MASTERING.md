# Choose the right WAV for your song

For a recording you can play or share immediately, keep the 16-bit default. Choose 24-bit PCM when you plan to mix the file with other tracks. Choose 32-bit float for more processing in an audio editor that supports floating-point WAVs.

| What you want | In CHROMAFORGE | What the file contains |
| --- | --- | --- |
| Record the music you play | Under **Project → Live WAV recording settings**, choose **Recording precision**. Close Project, press **Record WAV**, play and press **Finish WAV**. | Stereo at the audio device’s active rate, including effects and master protection. The settings give the maximum take length for the selected precision. |
| Render an arranged song | Open **Studio → Export song**, choose **Stereo mix · WAV**, set **WAV precision**, range and effects tail, then **Render WAV**. | Stereo at 44.1 kHz. Mixer decisions, automation, sidechains, effects and master protection are printed in every precision. |
| Render a Timeline mix for mastering | Open **Timeline → Export timeline audio**, select the mix and its precision, then render. | 16- and 24-bit mixes use a protective knee near full scale. The 32-bit float master retains the raw sum above full scale. Turn the file down in your mastering application before converting to an integer format. |
| Retrieve the file later | Use **Download WAV** in the receipt. For an earlier take, open **Project → Recordings**, search by name, project or source, and open its row. **Project → Last WAV** opens the newest take. | The file receipt reports the channel count, sample rate, precision and duration read from the WAV header. |

## Listen and measure before sharing

Open the WAV receipt and press Play. Choose **Analyze recording levels** to scan the actual file on your device. Integrated loudness (LUFS) describes how loud the whole piece sounds over time. Sample peak (dBFS) shows its largest stored sample. Estimated true peak (dBTP) also checks between samples, where reconstructed audio can peak higher. A true peak near 0 dBTP leaves little headroom. For more room, lower the master output and render again. Analysis leaves the audio file untouched. Short takes below 400 ms or audio below the loudness gate can still have a measurable peak.

The meter uses K-weighting and gated overlapping blocks for integrated loudness, with four-times interpolation for true peak. Two full musical exports, *Wire & Weather* and *Cathedral Relay*, measured −19.5 LUFS / −3.5 dBTP and −21.2 LUFS / −6.4 dBTP respectively, matching an independent FFmpeg scan to one decimal place. These are measurements of those performances. [ITU-R BS.1770](https://www.itu.int/rec/R-REC-BS.1770/en)

If the browser reports that local storage is full, download your open take immediately. Keep an external copy of important WAVs. Entries belong to the browser profile and website that saved them. Renaming a saved recording changes its next download name.

## What the measurements show

FFmpeg independently decoded the same Studio arrangement in all three precisions. Each produced 132,300 stereo frames and a first transient at frame 7,981. A ringing effects tail remained in all three. The 24-bit master preserved 105,825 channel samples with detail finer than 16-bit. Live capture in Chrome and Edge also produced audible 24-bit and float WAVs that survived reopening a saved download.

The Timeline mixer accumulates a track sum in 64-bit precision before producing each float32 output sample. Eight same-phase 24-bit sine tracks reached 5.84 times full scale in a raw float control. Inverting half of sixteen tracks yielded exact digital silence in the downloaded float file. Independent decoders checked both sine and seeded white noise, with alternating sources and with all eight originals followed by all eight inverses. Across the four arrangements, all 705,600 channel samples equaled zero. The eight-original control files matched eight times the source sample for sample.

The positive and negative controls also checked the resolution near silence. A single-code change in a 24-bit source produced the expected signed value at the intended sample. The optional **Constant-power balance** setting kept each input at unity in the center. Nine measured exports across mono, identical stereo and independently pitched stereo inputs showed an approximately +3.0103 dB gain on the hard-panned side and exact silence on the opposite side. **Stereo pan** keeps the original CHROMAFORGE behavior, including stereo crossfeed at the extremes.

For an editing check, the browser split an unwarped stereo take at a nonzero sample. A second test split two linked takes after adding warp markers that left their playback speed unchanged. The entire downloaded 32-bit WAV before and after each edit matched byte for byte in Chrome and Edge. Both cases had 88,200 stereo frames and a measured zero-sample lag. These checks use continuously playing takes. Per-clip loop-on behavior was outside this test. [UI split and warp test](../e2e/timeline-split-neutrality.spec.ts)

The experiment follows Ableton’s published single-summing-point procedure using newly generated inputs. A licensed copy of Live was not run side by side. No conclusion about all DAWs, all signal paths or listener preference follows from this test. [Live 12 Audio Fact Sheet, sections 39.2.4, 39.2.10 and 39.3.9](https://www.ableton.com/en/live-manual/12/audio-fact-sheet/)

## Run the regressions

Run `npm ci`, `npm run build` and `npm test`. With Playwright Chromium installed, run the three UI suites with `npx playwright test e2e/live-recording-precision.spec.ts e2e/studio-export-precision.spec.ts e2e/timeline-master-precision.spec.ts`. The tests use the production bundle and parse the downloaded files.
