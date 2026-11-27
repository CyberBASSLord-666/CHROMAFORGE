# CHROMAFORGE 1.2.0 verification

## Checks on the 1.2 code

| Area | Observed result |
| --- | --- |
| Integrated Node checks | 93 tests passed on Node 24.22.3. The integrated checkout also passed TypeScript validation. |
| Integrated browser suite | The release workflow runs 40 end-to-end scenarios independently in Chrome and Edge. They exercise the built instrument from first sound and lessons through multitrack editing, capture, project recovery, and WAV, MIDI and stem downloads. The Instrument checks link below opens the browser jobs and their full results. |
| Piano roll in Chrome and Edge | Both desktop and narrow-screen touch editor workflows passed in Google Chrome for Testing 158.0.8127.88 and the Microsoft Edge 131.0.2903.147 headless shell. The built UI created a note, quantized and transposed it, then moved and resized it through actual pointer gestures. It duplicated/deleted the note, undid/redid edits, added a macro point, sounded the new pitch and exported the exact revised values in project JSON. A second scenario tapped a cell to create a note and entered an exact bipolar automation value on a 390-pixel touch viewport. |
| Learning | Five model tests and four production-browser workflows passed. They cover progress persistence, replay, skipped versus practiced actions, mobile keyboard focus, routing into a preset dialog, Studio practice and a downloaded arrangement MIDI file. |
| Retrospective capture and live arp | Three production Chromium scenarios recovered an earlier patch/phrase, preserved the working sound after cancellation, checked exported arpeggiated attacks/gates against 1/16 and 1/8 timing, and verified virtual pedal/pressure reset with the arpeggiator enabled. Six capture and six arp tests passed, including a reproducible scheduler stall that checks pitch phase, gate length, and corresponding audio and recorded timestamps. |
| Phrase editing and clock | Twenty-one focused Node checks passed across `editor.test.ts`, `loop.test.ts` and `smf.test.ts`. They verify paired note movement through release tails, untouched source/pressure data, pedal closure, edit undo/redo, playback from edited layers, count-in, sustain, overdub, tempo changes and MIDI bytes. |
| Factory sounds | The instrument DSP rendered all 520 factory programs using role-specific 1.75-second reference phrases at 24 kHz. Strongest 50 ms stereo RMS ranged from −29.64 to −22.16 dBFS, with a median of −24.00 dBFS. The maximum pre-limiter sample peak was 0.3152. These are controlled reference measurements. User chords, effects and macro settings change output. |
| Studio audio workflows | Four production Chromium scenarios passed. They measured a three-track WAV’s pitch, pan and solo, proved audible preset auditions stayed out of the recorder, checked a reversed/transposed float stem with a precise two-second silent intro, and cancelled a 120-second bounce before successfully rendering again. Two scheduler checks exercised bar-quantized clip replacement, section repeats, natural end and Panic. |
| Offline rendering | In Chromium, the four-second demo arrangement plus a half-second release tail rendered exactly 198,450 stereo frames at 44.1 kHz. The 16-bit master peak was 26,250. The corresponding float stem was nonzero and aligned. A separate preset audition produced digital silence in the performance recorder. |
| Microphone sampler | A browser-generated 330 Hz tone supplied the input stream. The browser check exercises explicit acquisition, denial, cancellation while permission is pending, recording, WAV encoding and project export. Each acquired test track reaches the ended state after cancellation, completion or leaving capture. The separate worklet test checks the exact 15-second limit, stereo-to-mono downmix and silent monitoring. |
| Physical equipment | Automated MIDI tests simulate OS input ports and messages. The particular Korg model, USB path, driver, actual output latency, pressure support, physical microphone input quality and feel of the controller require a hardware run. |

## Repeatable release checks

Use Node.js 22.12 or later. Use the same release tag and browser version when comparing results.

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite serves the built application and uses real browser audio worklets. MIDI tests inject messages at the Web MIDI input boundary. File tests inspect downloaded WAV PCM, MIDI events and project data. Channel and device simulations let reconnect behavior be tested reproducibly.

The repository workflow configures separate branded Google Chrome and Microsoft Edge Linux jobs on Node 24. The local Chromium measurements above cover the executable used for those runs. Check the release commit’s Actions jobs to identify the browsers exercised in CI. [Instrument checks](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) · [Release tags](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases)

For browser-specific local verification, point Playwright at the installed executable.

```sh
npx playwright install --with-deps chrome msedge
CHROMAFORGE_BROWSER=/opt/google/chrome/chrome npm run test:e2e
CHROMAFORGE_BROWSER=/opt/microsoft/msedge/msedge npm run test:e2e
```

Set `CHROMAFORGE_URL` to exercise an existing deployment. Reproduce the factory-level measurements with `node --import tsx scripts/calibrate-bank.ts`. To check the portable build, extract `dist/CHROMAFORGE-1.2.0.zip` into an empty directory and run `node scripts/play.mjs` from the extracted root.

## Hands-on acceptance

1. In a standalone Chrome or Edge tab, start audio, choose the physical input name and channel, and play a chord. Hold the pedal, release all keys, then lift the pedal. Confirm all voices decay and that Panic cuts held sound and effect tails.
2. Repeat one note rapidly and disconnect while a note is held. Reconnect, send a new note, and confirm one response per strike. Teach a physical CC to Heat, adjust its range, save a project and reopen it. Cross the pickup position before turning the control through its range.
3. Capture four bars with a controller or virtual keys. Overdub a fader sweep, undo the overdub, and repeat it. Drag a note in the editor and verify its revised pitch, time and duration. Export MIDI and inspect the conductor loop marker and expression events in your DAW.
4. Load a short Studio sample, build an arrangement with a synth and drums, and adjust pan and solo. Compare the offline stereo mix to live playback, then place aligned stems at the same starting time in a DAW. Verify the intended level and separation on your normal output device.
5. Export the project JSON and import it into a different browser profile. Confirm the patch, active phrase, device mappings, virtual controls, rearranged scenes and sample playback. Test a long set at the intended visual quality, polyphony and audio output. Browser timing, USB hardware and Bluetooth buffering can change the result.
