# CHROMAFORGE

A browser-native polyphonic instrument for MIDI keyboards, controllers, touch, and computer keys. Two oscillators, per-voice envelopes, four effects, an XY color field, a phrase looper, and a post-effects stereo recorder run on your device. No account or remote audio service is required to run the local app.

## Start playing

1. Open the hosted instrument in a standalone desktop Chrome or Edge tab, or run it locally using the instructions below.
2. Click **Start audio**. With **Prism Current** selected, hold **A + D + G** for a C-major chord. Release the keys and listen to the tail. Pointer velocity increases toward the bottom of each key.
3. For hardware, attach the Korg by USB MIDI, or connect its MIDI OUT to an interface’s MIDI IN. Power on the device, choose **Connect MIDI**, grant access, and select the actual OS input name. Leave the channel on **All** initially. The activity indicator responds to incoming messages.
4. Drag the spectral field or a macro. Pitch class sets hue, velocity affects energy, octave changes position, and the actual voice envelope drives brightness. The field settings let you remap both axes, change pitch colors, reduce detail, and enable reduced motion.
5. Choose the loop length before recording. Press **Record** in **Phrase looper**, play a phrase, then use **Overdub** for another layer and **Undo** to remove it. **Record WAV** captures the stereo output, including live notes, loop playback, and effects. Press **Finish WAV** after the last tail has faded.
6. Open **Project**, give the session a name, and choose **Save project**. **Export JSON** keeps an independent backup of the patch, macro assignments, visuals, phrase and device mappings. WAV audio is downloaded separately. The local shelf is specific to the browser profile and origin.

## Run locally

Use Node.js 22.12 or later. From a source checkout:

```sh
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:4173** on that computer. A release archive that includes `dist/` can be launched directly with `node scripts/play.mjs`, without installing packages. `npm run dev` starts Vite for development. For static hosting, publish the **contents** of `dist/` over HTTPS with their directory structure intact. Bare file URLs and plain HTTP LAN IP addresses are unsuitable for AudioWorklet and MIDI permissions.

## MIDI and expressive control

- Select an input and channel in **MIDI connections**. **No device**, a disconnected selected device, permission errors, and an open device awaiting its first message have separate feedback. Unplugging an input clears its held notes. Reconnecting the same OS port reopens it.
- Select a software destination in **MIDI Learn**, arm learning, and move an absolute physical CC knob/fader. Set limits, inversion, or pickup. With pickup enabled, cross the displayed software value before the control takes over. Assignments follow the OS port ID and message channel. Changing USB ports or drivers can change that ID.
- Note-on velocity, velocity-zero note-offs, pitch bend, CC1 modulation, CC64 sustain, channel pressure and polyphonic pressure are supported. CC64 stays reserved for sustain. Relative encoders, SysEx, DAW transport protocols and model-specific Korg banks are outside the current MIDI implementation.
- Denied access can be reset in the browser’s site permissions. If an embedded preview blocks MIDI, open the standalone HTTPS origin. For an integration you control, delegate the MIDI feature to the child origin in the parent’s Permissions-Policy and grant it on the iframe using `allow="midi"`. A restrictive parent policy takes precedence. Keyboard and touch remain available in a secure context when MIDI is denied.
- **Panic** clears voices, pedal state, scheduled phrase playback, and effect tails. **Escape** performs Panic in the normal workspace. Within a dialog or fullscreen layout it dismisses that view first. **Resume audio** recovers a suspended audio context.

## Sound design and capture

The eight factory sounds cover motion pads, mono bass, crystalline plucks, lead, warm keys, evolving pads, sequence bass, and airy choir. Factory sounds can be used as starting points for named user presets. Knob dragging supports Shift for finer movement. Arrow keys adjust a focused knob, and double-click or Home resets it to the selected preset value.

The voice renderer supports 16 simultaneous voices, last-note-priority mono/legato, glide, saw/square/triangle/sine oscillators, independent tuning, detune, sub and noise, amplitude/filter ADSRs, a resonant multimode filter, and a free or tempo-synced LFO. Drive, chorus, a beat-synced delay, and reverb feed a protective compressor and final soft ceiling. Presets, mappings and color settings are editable under **Sound design**.

The phrase looper uses 4/4 at 30–300 BPM and offers 1, 2, 4 or 8 bars. A four-beat count-in and monitoring click are optional. Quantization moves note starts while retaining played durations. Pedal, bend, modulation, pressure and learned automation are recorded. Releases can extend into the following cycle. Each phrase supports up to 24 layers and 32,000 events.

WAV export encodes actual interleaved 16-bit stereo PCM at the audio device’s sample rate. The metronome is monitor-only. Each take is bounded by eight minutes or 112 MiB of PCM, whichever comes first. Finalized audio can be downloaded again through **Project → Last WAV** until the page closes or another take replaces it. Keep the instrument tab foregrounded while performing. Browsers can suspend background audio or delay the scheduler.

## Implementation and verification

React and TypeScript own the controls. A sample-timed AudioWorklet renders voices and effects, a second worklet captures the final output, and Web MIDI feeds live events directly to the engine. Loop playback uses an audio-clock scheduler with short look-ahead. Canvas 2D draws the field from audible-time envelope snapshots and analyser data. Visual frame rate is independent of the sample clock. Fonts, worklets and program assets ship locally.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite serves the built application over loopback and checks real Web Audio and the contents of an exported WAV. MIDI transport tests inject standard messages through a simulated Web MIDI port. The CI matrix targets branded Chrome and Edge. See [verification results](VERIFICATION.md) for release checks and hardware coverage.

API references: [Web Audio](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices), [requestMIDIAccess](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess), [MIDI permissions policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi), [MIDI 1.0 messages](https://midi.org/summary-of-midi-1-0-messages). Bundled third-party notices are in [public/licenses](public/licenses).
