# CHROMAFORGE

CHROMAFORGE is a browser synthesizer, clip launcher and multitrack audio workstation. Play its 16-voice synth from a MIDI keyboard, touch screen or computer keyboard. Turn an idea into a phrase, edit its notes and automation, arrange Studio scenes, or record longer performances onto the audio Timeline. Choose the best passage from each take, align its timing and export a mix or stems. Synthesis, scheduling, sample playback and recording run on your device.

[Open CHROMAFORGE in the owner’s workspace](https://chromaforge-instrument.cyberbasslord-666.chatgpt.site) · [Download a release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest) · [Musician’s handbook](docs/HANDBOOK.md)

## Get playing

1. Open a standalone desktop Chrome or Edge tab. Select **Start audio**. Hold **A + D + G** to play a C-major chord with the default computer-key mapping. Release the keys and listen to the tail.
2. Connect a USB MIDI keyboard or interface, choose **Connect MIDI**, grant permission, and select its OS input name. Start with all channels. Play a note and watch the input indicator. Korg keyboards use the same standard MIDI path.
3. Open the preset browser and audition a sound. Choose its name to load it. Move through the XY field or turn **Heat**, **Motion**, **Space** and **Edge** while playing. Each macro displays its sound destination.
4. Choose a tempo and loop length, select **Record** in **Phrase looper**, and play. Stop or let the take wrap into playback. Overdub another part or open **Phrase editor** to draw notes and automation.
5. Choose **Record WAV**, perform or play the phrase, then select **Finish WAV**. Press play in the recording window to hear the file. Choose **Download WAV** to save it or **Share WAV** when your device offers sharing. **Project → Last WAV** reopens the latest WAV in this browser when local storage is available. Open **Project** to save the editable session locally or back it up as JSON.

To record a complete audio take, open **Timeline**. Choose a recording source and select **Enable input**, then use **Record take** and **Finish take**. **Instrument output** records CHROMAFORGE directly. **Microphone / line input** uses a browser-authorized input.

Open **Commands** or press **Ctrl+K** (**⌘K** on Mac) to find a workspace or action. For guided practice, open **Learn** at any time. Its 21 lessons include recording a take, comping, warping and exporting audio. The lessons can be skipped, resumed or replayed. The searchable in-app handbook also works offline in the packaged build. [First-song walkthrough](docs/HANDBOOK.md#make-a-first-song) · [Timeline recording guide](docs/HANDBOOK.md#record-a-take-on-the-audio-timeline) · [Learning controls](docs/learning.md)

## Find the right workspace

| Musical task | Where to work |
| --- | --- |
| Find a bass, lead, pluck or pad | Browse 520 factory programs by pack, category or search. Use headphone audition, Similar sounds, Favorites and My presets. |
| Design a sound | **Sound design** offers subtractive and two-operator FM oscillators, custom Scala tuning, sub and noise, envelopes, filtering, modulation and effects. Presets include sound, effects, macro mappings and visual configuration. |
| Perform without hardware | **Keys** and eight **Pads** support velocity, bend, modulation, pressure and sustain. Number keys 1–8 play pads. Use the fader bank or XY surface to shape the sound. |
| Recover an improvised phrase | **Capture last take** recalls 1, 2, 4 or 8 bars of recent live input, including expression. |
| Compose notes | **Arpeggiator** plays held keys as a pattern. **Pattern maker & MIDI import** generates a phrase, imports an excerpt or transcribes a clean single-note melody from audio. **Phrase editor** supports drawing, dragging, resizing, quantizing, transposing and editing controller points. |
| Build a song | **Studio → Session** holds synth, drum and sample clips. Launch a scene, import or record a short sample, order and repeat scenes in **Arrange**, then balance tracks in **Mixer**. **Load demo** supplies a playable session called Circuit Bloom. |
| Record and edit longer audio | **Timeline** holds audio tracks, takes, comp sections, warp markers and a tempo map. Record several performances onto one track, select the best range from each and export the result. |
| Move between applications | Export a phrase as Standard MIDI or record the live stereo WAV. Studio arrangement export provides a stereo mix, aligned track stems or arrangement MIDI. Export a project bundle for an editable backup with its audio takes. |

## Connect a Korg or another controller

Connect USB MIDI or route MIDI OUT into the interface’s MIDI IN. The device selector shows ports provided by the browser. Notes, velocity-zero note-offs, sustain, modulation, pitch bend, channel pressure and polyphonic pressure are supported. Open **MIDI Learn**, select a software control, then move an absolute CC knob or fader. Set the range, inversion and pickup. Assignments belong to the OS port ID and channel. Proprietary DAW modes and relative encoders require separate controller-specific support.

For hardware input, use the standalone HTTPS app or the local launcher. Permission denial, a missing device, disconnection, and a connected idle input have distinct status messages. When an embedded preview blocks MIDI, open the standalone page. Hosts that embed the app must allow the origin through Permissions-Policy and include MIDI delegation on the iframe. Onscreen and computer-key playing use the local audio engine independently. **Resume audio** recovers an interrupted context. **Panic** clears sounding notes, sustain and effects tails. [Connection guide](docs/HANDBOOK.md#connect-a-keyboard-or-korg-controller) · [Web MIDI access](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [MIDI permissions policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi)

## Live 12 Suite benchmark

The [workflow comparison](docs/SUITE-WORKFLOWS.md) covers all 43 chapters of the version 12 manual. The [device inventory](docs/SUITE-DEVICES.md) covers instruments, effects, racks and content. Each separates working CHROMAFORGE controls from remaining engineering or hardware validation.

## Bring a MIDI song into Studio

Open **Studio → Import MIDI song**. Choose your own MIDI file, or select **Try example song** for the original 24-bar *Midnight Switchboard*. For a shorter session, choose *Glass Voltage* in the example selector. Its four parts move from 4/4 to 7/8 to 5/4, with a lead note held across a scene change. Review the parts, listen to a factory sound, choose up to eight tracks and import. **Play arrangement** plays the entire sequence. **Session** opens its clips for editing, **Mixer** adjusts track levels and **Export song** renders the result. In **Arrange**, edit tempo and meter in **Conductor**, or use the section’s play button. In **Mixer**, expand **Channel devices** for a three-band equalizer, stereo width and compressor. **Undo Studio edit** restores the previous arrangement and its tempo after an import.

## Install or serve the app

Download **CHROMAFORGE-1.5.0.zip** from GitHub Releases and extract it. With Node.js 22.12 or later, run the following in the extracted directory.

```sh
node scripts/play.mjs
```

Open [the local instrument](http://127.0.0.1:4173). The package includes the built application, source, documentation and tests. Its launcher uses Node’s standard library. Keep the same localhost port across upgrades to retain access to the same local saves.

For a source checkout, install the locked dependencies and build first.

```sh
npm ci
npm run build
npm start
```

Use `npm run dev` during development. For static hosting, serve the contents of `dist/` over HTTPS with the asset directory structure intact. Audio starts from an explicit user gesture. Keep the app in the foreground for performance because browsers may suspend background audio.

## Storage, timing and interoperability

Project files retain the patch, effects, colors, mappings, virtual controller, arpeggiator, phrase, Studio and audio Timeline. Files that use the conductor, cross-scene ties, channel inserts, FM controls or custom tuning use version 6. Earlier projects open with defaults for newer features. **Save project** stores a named session in this browser. **Project** also offers recovery of an interrupted edit. For a portable copy, use **Export project bundle** and keep the resulting `.chromaforge` file. **Export JSON** includes the audio when the full project fits the 16 MiB file limit. Use a bundle for larger sessions. Local sessions and recovery drafts belong to the current browser profile and origin.

An AudioWorklet generates sound. The live note path sends input immediately. Phrase and Studio playback schedule against the audio clock. Canvas 2D renders color from audible voice envelopes and the measured output. A separate capture worklet records the final stereo signal. Fonts and worklets ship with the application.

For a desktop DAW handoff, use MIDI for editable note and controller data, track stems for further mixing, or the stereo WAV for the finished sound. The audio Timeline exports recorded takes and comps as audio. For native plug-ins or an Ableton project, import the rendered audio and editable MIDI into your DAW. [Export formats and MIDI CC routing](docs/HANDBOOK.md#choose-an-export-and-back-up-the-session) · [Verification and repeatable tests](VERIFICATION.md) · [GitHub Actions](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) · [Third-party notices](public/licenses)
