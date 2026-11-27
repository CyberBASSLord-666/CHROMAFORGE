# CHROMAFORGE

CHROMAFORGE is a 16-voice browser synthesizer for MIDI controllers, touch, and computer keys. Play a chord, drag through its color field, and record the result as a phrase or a stereo WAV. Sound generation, recording, and project storage run on your device.

[Play CHROMAFORGE in the owner’s private workspace](https://chromaforge-instrument.cyberbasslord-666.chatgpt.site) · [Download a release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest)

## Play and capture a first phrase

1. Open the app in a standalone desktop Chrome or Edge tab. Click **Start audio** and choose **Prism Current**. Hold **A + D + G** for a C-major chord. Release the keys to hear the envelope and reverb tail.
2. To play a Korg, connect it over USB MIDI, or connect its MIDI OUT to your interface’s MIDI IN. Power it on, click **Connect MIDI**, allow access, and choose the input name reported by your OS. Start with **All** channels. Press a key and watch the MIDI activity indicator.
3. Drag the spectral field to change both assigned parameters. Pitch class selects each note’s hue, octave moves it through the field, velocity sets the initial energy, and its amplitude envelope drives its brightness. Open the field settings to change both destinations, individual pitch colors, visual quality, or reduced motion.
4. Choose a tempo and loop length. Click **Record** in **Phrase looper**, play, then click **Stop** or let the recording reach the wrap. Play it back and use **Overdub** for another layer. **Undo** removes the last overdub.
5. Choose **Export MIDI** to edit the phrase in a DAW. For the exact sound, click **Record WAV**, play the phrase or perform live, and click **Finish WAV** after the tail fades. Open **Project** and save the session to resume sound design later.

## Virtual controller

The virtual keyboard and pads share one expression channel. A physical MIDI input keeps its own channel state. Labels, note names, pedal status, and parameter readouts make each control usable without relying on color.

| Control | Playing behavior |
| --- | --- |
| **Keys** | Use the printed computer keycaps or touch the piano. Drag across keys to glissando. The octave buttons transpose the virtual keyboard and pads by up to three octaves either way. A focused onscreen key or pad also responds to Space or Enter. |
| **Pads** | Play the eight pads with touch or number keys **1–8**. Select a root and major or minor voicing bank. Pads 1–7 play seventh chords on their scale degrees. Pad 8 plays a tonic add-nine chord. |
| **Velocity** | The 1–127 setting sets computer-key velocity. **Fixed** applies that value to pointer strikes too. **Expressive** scales strikes up to the displayed ceiling using contact pressure when the device supplies it, or the vertical strike position. |
| **Pitch bend** | Pull the wheel in either direction. The readout shows semitones using the patch’s bend range. Release the control to return to center. |
| **Modulation / Aftertouch** | Modulation adds depth to the patch’s LFO destination. Channel aftertouch opens the filter on all virtual notes. Supported pressure-sensitive contacts can also shape an individual note after its attack. |
| **Sustain** | Click to latch the pedal and click again to release it. Hold the physical backquote key for momentary sustain. Switching layouts or leaving the performance window releases virtual gestures and pedal state. |
| **Heat, Motion, Space, Edge** | Each macro shows its current sound destination. Set the destination and range in **Sound design**. Drag vertically, hold Shift for finer changes, or use arrow keys. Double-click or Home resets a macro to the selected preset. |
| **Virtual faders** | Expand the bank and choose **Edit assignments** to assign any of 18 destinations to each of eight faders. Readouts show the target’s units. Double-click or use **Alt+Home** to reset a fader to the selected preset. Movements during phrase recording become automation. |

## MIDI connection and learning

**Connect MIDI** distinguishes permission denial, unsupported Web MIDI, no detected devices, a disconnected selection, and a connected port awaiting its first message. Check USB power, the selected input, and the transmitting channel if activity stays dark. A returning OS port reopens automatically. Use **Resume audio** if the audio device was interrupted.

To teach a knob, open **MIDI Learn**, select its software destination, arm learning, and move an absolute physical CC knob or fader. Adjust the range or inversion if needed. With pickup enabled, move across the current software value to take control. Assignments follow the OS port ID and MIDI channel. Changing USB ports or drivers can produce a different ID.

Hardware input supports note velocity, velocity-zero note-offs, pitch bend, CC1 modulation, CC64 sustain, and channel or polyphonic pressure. CC64 is reserved for the pedal. Korg support uses standard MIDI messages and learnable absolute CCs. Relative encoder dialects, SysEx, and proprietary DAW transport modes require different handling.

If MIDI was denied, adjust this origin’s browser permissions and reconnect. If AI Studio or another embedded preview blocks MIDI, open the standalone HTTPS page. An embedding application must delegate MIDI in its Permissions-Policy and grant it to the iframe with `allow="midi"`. Touch and computer keys work independently of MIDI permission. **Panic** stops phrase playback and clears voices, pedal state, and effect tails.

## Sound, loops, and exports

The eight factory sounds cover basses, leads, plucks, warm keys, and pads. Each patch has two tuned oscillators, sub and noise, amplitude and filter ADSRs, a resonant multimode filter, and an assignable free-running or tempo-synced LFO. Drive, chorus, beat-synced delay, and reverb feed a compressor and a final soft ceiling. In mono/legato mode, holding one key while striking another keeps the envelope open and applies the glide setting. Save, rename, duplicate, and delete user presets in the preset browser.

The looper records 1, 2, 4, or 8 bars in 4/4 at 30–300 BPM. It offers a four-beat count-in, optional click, and optional onset quantization that retains note durations. Notes, velocities, pedal, bend, pressure, and modulation are recorded. Faders, macros, XY gestures, learned CCs, and edits to assignable parameters in Sound design can all write phrase automation. A release can cross the wrap into the following cycle. A project supports 24 layers and 32,000 phrase events.

| Output | Contents and destination |
| --- | --- |
| **Export MIDI** | One pass of the recorded phrase, including note lengths, velocities, expression, and parameter automation. Import the `.mid` into a DAW and assign an instrument. Loop markers identify the bar boundary even when a held note or pedal ends later. |
| **Record WAV → Finish WAV** | The actual post-effects stereo output, in 16-bit PCM at the active device’s sample rate. The metronome is routed only to the monitor. A take ends after eight minutes or 112 MiB of PCM, whichever comes first. **Project → Last WAV** downloads the latest finalized take again during the current session. |
| **Project → Save project / Export JSON** | Local save or portable backup of the sound, effects, macro assignments, visual configuration, phrase, device mappings, and virtual controller setup. Keep the downloaded WAV separately. |

### Routing MIDI in a DAW

The Standard MIDI File uses format 1 at 960 ticks per quarter note. A conductor track contains tempo, 4/4 time, and loop markers. Individual expression tracks carry CC1, CC64, 14-bit pitch bend with the patch’s bend-range RPN where needed, and channel or polyphonic pressure. The count-in and monitor click are excluded.

Each layer and source gets independent routing. Overlapping notes of the same pitch, including pedal-held unisons, can use additional channels so their releases remain independent. The exporter allocates channels 1–9 and 11–15 per MIDI port. A file using more than 14 expression tracks needs a DAW that honors port metadata, or manual routing to separate instrument instances.

The global automation track uses **channel 16 on port 0**. Map its CCs to your DAW instrument. It includes this legend as file metadata. Expanded exports are bounded at 16 MiB and 128 ports.

| Parameters | MIDI CC numbers, in the same order |
| --- | --- |
| Heat, Motion, Space, Edge | 16, 17, 18, 19 |
| Cutoff, resonance, detune, oscillator mix | 74, 71, 85, 20 |
| Drive, chorus, delay, reverb | 21, 93, 94, 91 |
| LFO depth, volume, sub, noise, filter envelope amount, glide | 77, 7, 22, 23, 24, 5 |

### Local sessions and upgrades

Local saves belong to one browser profile and origin. Keep the same localhost URL and port across upgrades, or export JSON before moving to another origin or clearing browser data. Version 1 projects open with their original patch, phrase, and MIDI mappings. CHROMAFORGE supplies the default virtual controller and writes version 2 on the next save or JSON export.

Version 2 saves the key/pad layout, octave, pad root and scale, velocity settings, and fader assignments. Held notes, bend, modulation, pressure, and pedal state start released when opening a project. Opening, importing, or starting a project offers to save unsaved changes before replacing the active session. If the last local entry is damaged, startup can recover a different readable save.

## Run locally or host the build

For the packaged app, download **CHROMAFORGE-1.1.0.zip** from GitHub Releases and extract it. Open a terminal in the extracted directory and run the following with Node.js 22.12 or later.

```sh
node scripts/play.mjs
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The built archive includes `dist/` and the launcher uses only Node’s standard library. From a source checkout, install the locked dependencies and build first.

```sh
npm ci
npm run build
npm start
```

`npm run dev` starts the Vite development server. For static hosting, publish the contents of `dist/` over HTTPS, preserving their directory structure. A bare file URL or plain HTTP LAN address cannot provide the secure context this app needs. Keep the instrument tab foregrounded while playing or recording because browsers can suspend background audio.

## Verification and references

The audio worklet schedules synthesis against the audio clock, Web MIDI sends live input directly to it, and a separate worklet captures the final stereo bus. Canvas 2D draws the field from audible-time voice envelopes and audio analysis. Fonts, worklets, and application assets are bundled.

[Release verification and repeatable checks](VERIFICATION.md) · [GitHub Actions](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) · [Bundled notices](public/licenses)

[Web Audio](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices) · [Web MIDI access](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [MIDI permissions policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi) · [MIDI 1.0 messages](https://midi.org/summary-of-midi-1-0-messages)
