# Timeline audio transfer at unity

CHROMAFORGE 1.7’s same-rate stereo Timeline render preserved **all 87,670 interior sample frames in both channels** of a 44.1 kHz PCM16 test signal. With silence in the outer fade windows, both downloaded outputs cancelled against the source across all **88,200 frames**. A source with audio at its endpoints had a measurable residual confined to the two edge fades. **Download original WAV** returned the complete imported file byte-for-byte in all five test cases, including those with active endpoints.

## Reference and scope

Ableton documents cancellation of unprocessed, unstretched playback at the matching sample rate and undithered renders at the same or greater bit depth. Its manual also identifies clip fades as signal changes and describes its own pan convention. Those published conditions supplied the reference target. The measurements below are from CHROMAFORGE’s production interface in Google Chrome for Testing 158 and Microsoft Edge 131 on Linux. The test used file-domain renders, without an audio device, and did not run Ableton Live. [Ableton Live 12 Audio Fact Sheet, §§39.2.1–2 and 39.3.8–9](https://www.ableton.com/en/live-manual/12/audio-fact-sheet/)

## Setup and method

The fixture generated two seconds of original, deterministic signed PCM16. The stereo channels contain different swept tones, stationary tones and pseudorandom samples. Each channel has an interior digital-silence window while the other sounds. The first and last sample frames have nonzero values to expose declicking. A second stereo case uses the same signal with those outer windows set to zero. The mono case was tested at center, hard left and hard right.

Each file went through **Timeline → Import audio**, with the take starting at beat zero, track gain 1, the original tempo of 120 BPM and session length four beats. The two warp anchors maintained natural speed. The test downloaded the original file, the selected-track stereo float32 WAV and the stereo mix PCM16 WAV through their normal UI controls. The stimulus remains below the master’s 0.9 soft-knee threshold throughout.

SciPy independently decoded each RIFF and checked the returned frame count, bit depth and sample rate. FFT cross-correlation found a lag of **zero samples** on every channel carrying audio. The comparator then subtracted samples at their original indices, without fitting a gain or shifting either file. The rendered channel held at digital silence during hard mono panning has no defined correlation peak.

## Measured differences

Peak and RMS are dBFS of the samplewise difference, with full scale 1. Each cell lists left / right. The reference here applies the stated pan law and the destination’s sample precision, and retains the **unfaded** source. An exact zero residual is shown as −∞.

| Source and pan | Export | Whole-file residual peak (L / R) | Whole-file residual RMS (L / R) |
| --- | --- | --- | --- |
| Stereo, center | Float32 stem | −4.46656 / −2.64850 | −36.00427 / −35.07265 |
| Stereo, center | PCM16 mix | −4.46654 / −2.64850 | −36.00424 / −35.07268 |
| Mono, center | Float32 stem | −7.36582 / −7.36582 | −38.93164 / −38.93164 |
| Mono, center | PCM16 mix | −7.36599 / −7.36599 | −38.93165 / −38.93165 |
| Mono, hard left | Float32 stem | −4.35552 / −∞ | −35.92134 / −∞ |
| Mono, hard right | Float32 stem | −∞ / −4.35552 | −∞ / −35.92134 |
| Mono, hard left | PCM16 mix | −4.35554 / −∞ | −35.92134 / −∞ |
| Mono, hard right | PCM16 mix | −∞ / −4.35554 | −∞ / −35.92134 |
| Stereo with silent edges, center | Both | −∞ / −∞ | −∞ / −∞ |

All ten rendered outputs had **zero interior residual samples** against that pan-and-precision reference. Applying the documented edge envelope to the reference gave **zero residual samples across every complete output**. For the active-boundary stereo stem, 530 samples per channel differed from the dry source. Rounding to PCM16 reduced those nonzero differences to 529 left and 528 right in the mix.

The Timeline uses 265-frame raised-cosine fades at each edge of this isolated region, approximately 6.01 ms per side. Frame zero is silent. At distance `d` frames from the nearer endpoint, the envelope is `0.5 − 0.5 × cos(π × min(d / 265, 1))`. These fades explain the active-endpoint whole-file differences. The stereo center routes each input at unity to its corresponding output. Mono center uses a gain of `1/√2`, or −3.01030 dB, on each output. Comparing the center-mono stem interior directly to the unattenuated source therefore gives a real −19.92553 dBFS residual RMS on each channel for this stimulus. Hard pan routes mono at unity to one channel and keeps the other silent.

## Defects identified by the test

The initial stereo stem had 2,413 left-channel interior differences with a peak residual of −327.00033 dBFS. Evaluating the exact center-pan crossfeed coefficient as `cos(π/2)` allowed a minute signal into digital silence. The corrected mixer uses an exact zero at that endpoint. The initial PCM16 stereo mix also had 7,586 left and 7,801 right interior differences, peaking at one PCM16 code (−90.309 dBFS). The encoder used different positive and negative scales. It now rounds to the signed PCM16 step of 1/32768 and clamps the encoded endpoints. The measured fade times and mono panning law were preserved.

## Reproduce

From the repository root, use Node 24, Playwright and Python with NumPy and SciPy. The recorded independent comparison used NumPy 2.3.5 and SciPy 1.17.0. The Playwright test creates the source files and downloads. The Python script reads the resulting files without importing CHROMAFORGE’s DSP code.

```sh
npm ci
npm run build
npx playwright install chromium
npx playwright test e2e/timeline-neutrality.spec.ts --output=test-results/timeline-null
python scripts/timeline-null.py test-results/timeline-null --check
```

The JSON report includes each source SHA-256, both channel lags, dry-source differences, pan-adjusted differences and residuals against the complete edge-fade model. The active-edge stereo source SHA-256 for this run was `ccf253e5bb9880efff0220dfb8ccf378b3640cb911db8c91e76344fe634e10f5`. The silent-edge stereo source was `a5d8f2754a3e990a218a19979514cf35dcba412cb8ed32e2348a52bcc7c7624a`. Resampling, stretching, multiple-track summing and signals entering the output knee require separate measurements.


## PCM16 writer checks at 48 kHz

A separate endpoint test fed **every one of the 65,536 signed PCM16 codes** into the final recorder and file writers. Each code entered as an exactly representable float32 value `code / 32768`. Stereo channels traversed the codes in opposite directions so channel duplication, swaps and temporal misalignment would be visible. Nine trailing guard frames exercised positive and negative full scale, ±1.25 headroom, half-code rounding and zero. Each complete reference channel contains 65,545 frames.

| Endpoint | Channels | Incorrect original codes per channel, before → after | Incorrect guard values per channel, before → after |
| --- | ---: | ---: | ---: |
| Live master capture AudioWorklet, PCM16 | 2 | 16,383 → 0 | 2 → 0 |
| Studio offline bounce AudioWorklet, PCM16 mix | 2 | 16,383 → 0 | 2 → 0 |
| Timeline appended take, finalized original WAV | 2 | 16,383 → 0 | 2 → 0 |
| Studio short microphone-sample WAV writer | 1 | 16,383 → 0 | 2 → 0 |
| Studio offline bounce AudioWorklet, float32 stem | 2 | 0 → 0 | 0 → 0 |

SciPy independently decoded all five emitted WAVs. Before correction, codes +16,385 through +32,767 lost exactly one code in each PCM16 writer. The signed mean difference over the complete code sweep was −0.24998474 LSB per channel. After correction, the rule is `clamp(round(x × 32768), −32768, 32767)`. Exact half-code ties round toward positive infinity. Positive and negative overload saturate at their respective integer endpoints. Float stems retained the exact input, including +1.25 and −1.25, before and after the change. The WAVs had identical frame counts, channel ordering and sample rates across both runs.

A separate production-browser test loaded the shipped recorder and bounce modules after starting the instrument and exporting its demo. It fed the code sweep directly to the recorder on a running 48 kHz AudioContext and to the bounce module on an OfflineAudioContext. After locating the first source frame in the real-time capture, it compared the full emitted sample payload against an independently constructed reference using SHA-256. Chrome 158 and Edge 131 both returned `faca12445fb7cf500707ad38d970df9c02ef772788f36010bdf8b22be72dfe96` for the live PCM16 sweep and offline PCM16 mix. The float32 stem hash was `30b8ebd8a0c0f20748948c2ea68feae14c47d6a46f481f722994403a6de97030`.

The persistent-take check used the real asynchronous writer and WAV finalizer with an in-memory IndexedDB implementation and 8,177-frame append blocks. The Studio sample check supplied PCM directly to its mono WAV writer. The sources defined the values at each encoder input. These measurements exclude upstream synth voices, effects, summing, microphone hardware, drivers and physical loopback. Previously stored recordings retain their original bytes.

Run these commands from the same checkout after the build above. The script compares every decoded value to the independent integer sequence.

```sh
CHROMAFORGE_PCM_EVIDENCE=test-results/pcm16-writers node --import tsx --test tests/pcm16-writers.test.ts
python scripts/pcm16-null.py test-results/pcm16-writers --check
npx playwright test e2e/pcm16-worklets.spec.ts
```
