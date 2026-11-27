# Release verification · CHROMAFORGE 1.0.0

The production build runs as a static HTTPS or localhost application. Tests use the real synth worklet, clock, limiter, stereo capture and WAV encoder. Hardware messages are injected at the Web MIDI port boundary.

| Coverage | Release result |
| --- | --- |
| TypeScript and Vite production build | Passed. The two worklets and fonts are emitted as local assets. |
| 29 automated model, MIDI, clock and DSP checks | Passed. Includes 44.1/48 kHz rendering, bounded polyphony, repeated note IDs, pedal release, protected output, macro normalization, preset-level calibration, serialization and invalid input. |
| Browser workflow | Nine scenarios cover real audio capture, phrase recording and replay, overdub and undo, MIDI Learn, pickup, persistence, unplug/reconnect, retry after denied access, preset management, project transfer, startup/suspension recovery, and a narrow phone viewport. |
| Captured sound | Captured a played chord, verified RIFF/WAVE headers, PCM format, channel count, sample rate, data length, nonzero peak and distinct stereo channels. A separate worklet check confirmed an audible effects tail and excluded monitor clicks. |
| Browser engines | The workflow ran in version 158 of the Google Chrome for Testing headless shell and Microsoft Edge 131 in legacy headless mode. Desktop Chrome also started the engine at 44.1 kHz in the interactive preview. Current retail Edge 158 could not launch in the test sandbox because its desktop singleton socket was unavailable. |
| Physical performance | The 16-note MIDI chord, pedal, controller assignments and reconnection tests used a simulated input. No physical Korg, USB driver, DAC, loudspeaker, Bluetooth latency measurement or extended live set was available for verification. |

## Repeat the checks

Run the commands in the README. The default browser suite opens Chromium through Playwright and starts the included local HTTP server. Set `CHROMAFORGE_BROWSER` to an installed Chrome or Edge executable for a brand-specific run. Set `CHROMAFORGE_URL` to exercise an existing deployment instead of starting the local server.

For a hardware check, connect your controller in its normal OS MIDI mode, hold a chord with the pedal down, release the keys, then lift the pedal. Teach one absolute CC to Heat, reload the page and cross the saved value. Unplug while a note is down and check that voices return to zero. Record a short phrase and a WAV using your usual output device to evaluate latency and playback level.
