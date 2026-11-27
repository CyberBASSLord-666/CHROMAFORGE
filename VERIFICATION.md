# Release verification · CHROMAFORGE 1.1.0

## Scope and evidence

The audio checks exercise the actual synthesis and recording code. The browser suite plays the built application and inspects downloaded files. Hardware integration checks inject standard messages at the Web MIDI port boundary. These approaches cover different parts of the signal path.

| Area | Evidence |
| --- | --- |
| Node suite | All 49 automated checks passed on Node.js 24. These cover synthesis, expression, MIDI routing, file encoding, phrase scheduling, project migration, local saves, and controller state. |
| Browser suite | All 18 production scenarios passed in 41.6 seconds in Google Chrome for Testing 158.0.8127.88. They cover WAV and MIDI downloads, key/pad expression, fader and editor automation, phrase overdubs, MIDI Learn and reconnect, save/import safeguards, audio recovery, and responsive interaction. |
| Synth engine | Fifteen audio tests passed in Node. They cover pre-bent note attacks, independent pressure, held chords across mono/poly transitions, sustain and voice stealing, source cancellation, 44.1–96 kHz finite samples, all eight presets, silence after Panic, and recorder finalization during shutdown. |
| Browser audio | A Chromium 158 AudioWorklet run at 44.1 kHz held 4 chord voices under sustain and released all 4 on pedal-up. It reached 16 simultaneous voices, resumed after a suspended context, and cancelled a scheduled source. Its 90,368-frame WAV had two distinct PCM channels, a peak of 12,671 and a measurable effects tail. A click-only capture contained digital silence. These values describe one run. |
| MIDI file export | Five byte-level SMF tests passed. An independent Java 21 MIDI reader parsed a generated four-track Type 1 file at 960 PPQ. Two overlapping notes on the same pitch retained distinct bend and pressure streams. Its duration was 4,080 ticks and 1.700 seconds. A Chromium production test recorded through the app and checked the downloaded MIDI header, resolution, note-on/off bytes, filename, and completion feedback. |
| Phrase clock | Ten looper tests passed, including sustained release across the wrap, rapid repeats, multiple layers, overdub undo, and in-progress note lengths. |
| Packaged release | The cleanly extracted release ZIP launched through its included Node server. The local app loaded without any external network requests. |
| Device coverage | USB transport, physical Korg firmware, the OS driver, speakers, DAC quality, round-trip latency and an extended live set require hands-on verification. Browser automation supplies note, CC, pressure and hot-plug events through simulated ports. |

The GitHub workflow runs the Node suite, builds the production bundle, installs branded Google Chrome and Microsoft Edge in separate Linux jobs, and exercises the browser suite in each. To verify a downloaded copy, open the release tag, follow its commit, and match that SHA in the Actions run. Each job records the browser version and final test count. [Releases](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases) · [Release workflows](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions)

## Reproduce the checks

Check out the tag attached to the release. Use Node.js 22.12 or later. The hosted CI configuration uses Node 24. Record the local browser version and output device when comparing timing or audio measurements.

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite starts the included loopback server and loads the built files. For branded browsers, set `CHROMAFORGE_BROWSER` to the installed executable. On Linux with the CI installation paths, use the following commands.

```sh
npx playwright install --with-deps chrome msedge
CHROMAFORGE_BROWSER=/opt/google/chrome/chrome npm run test:e2e
CHROMAFORGE_BROWSER=/opt/microsoft/msedge/msedge npm run test:e2e
```

Set `CHROMAFORGE_URL` to exercise an existing accessible deployment. Check `package.json` for the version inside a source or release archive. The package built by `npm run build` includes the source, `dist/`, tests, and launcher under `dist/CHROMAFORGE-1.1.0.zip`.

## Hands-on acceptance

1. **Controller and pedal.** In desktop Chrome or Edge, select the OS name of the physical Korg. Play a chord, depress the pedal, release all keys, and then lift the pedal. Watch voices decay to zero. Test rapid repeated notes and disconnect while holding a key. Reconnect and play without refreshing.
2. **Expression and learning.** Move the wheel before striking a note. Sweep it through center and use pressure if the hardware supports it. Teach an absolute CC to Heat, enable pickup, reload the project, and cross the software value. Compare the learned range, inversion, and resulting sound.
3. **Virtual performance.** Switch between Keys and Pads. Play a seventh chord with a number key. Confirm the velocity ceiling, momentary backquote pedal, latch, spring-return bend, and aftertouch on a sustained note. Hold a chord while switching mono/poly in sound design. Watch the voice display and listen for unwanted retriggers or hanging notes.
4. **Loop and DAW handoff.** Capture a phrase, overdub a fader sweep, undo it, and restore it in another take. Sustain a note across the wrap. Import the MIDI file into your DAW and check the tempo, loop markers, note releases, and expression channels. Map the automation track’s CCs using the README legend.
5. **Session and output.** Save and reopen the project, then export and import its JSON in another browser profile. Verify the sound, phrase, mappings and virtual controller setup. Record a WAV with the metronome enabled and listen on your normal output device. External speakers, Bluetooth buffers, and drivers affect perceived latency.
