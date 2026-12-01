# CHROMAFORGE

**New in 1.18.1** — Optional editors and connection panels load when opened, reducing initial JavaScript by 5.99% (5.54% with gzip), including the new focus-trap adapter. Keyboard focus stays in loading, failed and nested dialogs; local panel errors keep surrounding controls available. MIDI interoperability checks now use an independent open-source codec with strict export guards. The engineering guide, dependency decisions and reproducible measurements document the approach. [Loading and interoperability](docs/releases/1.18.1.md)

**New in 1.18.0** — Build parallel effect racks with eight macros and named variations. Automate device parameters, process individual drum pads and recorded tracks, share grooves across clips, and perform held repeats or scene follow actions. Design four-operator FM sounds and preserve stereo recordings in sampled instruments. The desktop companion can retain independent native chains, programs and parameter movements. Twenty-four new workshops accompany the production tools. [Production tools, tutorials and compatibility](docs/releases/1.18.0.md)

**In 1.17.0** — Perform with gate, toggle, legato and seeded follow actions on individual clips, capture mixer gestures and build ordered track effects. [Performance and mixing](docs/releases/1.17.0.md)

**In 1.16.0** — Move a chorus between projects with its recordings, recover editable drum hits, layer sampled instruments, import supported Live MIDI and process a take while keeping its original. The optional desktop stem separator estimates four aligned parts from a mixed recording. [Workflows and downloads](docs/releases/1.16.0.md)

**Songs and acoustic instruments** — Open two full-length instrumental sessions, play their recorded acoustic instruments, and download the mapped piano, double bass and drum packs. [Songs, samples and WAV downloads](docs/releases/1.15.0.md)

**In 1.14.0** — Preview a finished recording before downloading it, or save a selected passage from a Timeline take as a WAV at its original sample rate and precision. [Recording and sample export guide](docs/releases/1.14.0.md)

CHROMAFORGE is a browser synthesizer, clip launcher and multitrack audio workstation. Play its 16-voice synth from a MIDI keyboard, touch screen or computer keyboard. Turn an idea into a phrase, edit its notes and automation, arrange Studio scenes, or record longer performances onto the audio Timeline. Choose the best passage from each take, align its timing and export a mix or stems. Synthesis, scheduling, sample playback and recording run on your device.

[Open CHROMAFORGE in the owner’s workspace](https://chromaforge-instrument.cyberbasslord-666.chatgpt.site) · [Download a release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest) · [Musician’s handbook](docs/HANDBOOK.md)

## Native track monitoring

Select **Studio → Mixer → Live track effects** in the desktop companion. Assign up to four instrument or drum tracks to separately authorized effect chains. Adjust and bypass each track separately. **Record WAV** captures what you hear. Save supported vendor programs and beat-based parameter movements with the project, or use **Use live channel settings** when printing a portable insert for offline exports. Open the [native processing guide](docs/NATIVE-PLUGINS.md) for setup, channel measurements and recovery, and the [native session tutorial](docs/NATIVE-SESSION-TUTORIAL.md) for the expanded controls. [Original version 1.13 release notes](docs/releases/1.13.0.md)

## In version 1.12

- **Move a verse or chorus.** Select the passage in **Studio → Arrange → Song time**, choose **Cut time**, move the edit cursor, then **Paste time at cursor**. MIDI, recorded audio and tempo changes move together. Practice with the replayable **Reuse a passage anywhere** lesson.
- **Speed up or slow down a passage.** In the Studio conductor or Timeline tempo map, add the ending marker, then edit the opening marker’s **Ramp end BPM**. Play, export a stereo WAV, or export the arrangement MIDI with its tempo changes.
- **Make editable audio prints.** Under Song time, select tracks to consolidate. Each print is a separate stereo clip placed at the range start. Preview, download and undo the complete group. [Range consolidation](docs/CONSOLIDATE-RANGE.md)
- **Process an instrument track with a desktop effect.** The local companion can print a track through its native insert. Compare the source with the latency-aligned return, edit another track independently, and reopen the portable mix on a computer without that plug-in. [Native processing](docs/NATIVE-PLUGINS.md)
- **Edit several clips together.** Transpose or change velocity across selected instrument clips, or set levels and fades across recorded passages. Join eligible MIDI passages into one editable phrase per selected instrument.
- **Check a controller.** In MIDI settings select the actual input, then use **Controller check** to exercise your keys, pedal and expression controls and save a local report. [Platform and device checks](docs/PLATFORM-CHECKS.md)

[Version 1.12 release notes](docs/releases/1.12.0.md)

## In version 1.11

- **Make room for a chorus.** In **Studio → Arrange → Song time**, select a span and insert silence, duplicate it or remove it across MIDI and audio. One Undo restores both workspaces. Try the replayable **Make room for a chorus** lesson.
- **Fade a recorded passage.** In the Timeline, select a comp section and add points to its **Clip volume envelope**. The fade follows the source through a move or a warp and is audible in the exported WAV.
- **Prepare a set.** In **Browse presets** or **Demos**, use the tag beside an item to add it to a named collection. Filter by that name and back up your collections for another browser.
- **See the notes you need.** In the phrase editor, fold the piano roll to used pitches or choose a scale. Existing out-of-scale notes stay visible and editable.
- **Try a different groove.** Use **Groove timing randomness** and **Groove variation seed** in the groove pool. Audition a variation before committing it to your phrase.

[Version 1.11 release notes](docs/releases/1.11.0.md)

## In version 1.10

- **Bend one note in a chord.** Open **MIDI → Per-note expression (MPE)**. Try the fingerboard with touch or a computer keyboard, or connect an expressive controller. Edit pitch, pressure and slide in the phrase editor. [MPE guide](docs/MPE.md)
- **Build a note processor.** Open **MIDI device workshop** below the phrase editor. Start with Lantern Pulse, preview its generated notes and apply them to a phrase. Save your own devices with your project. [Workshop guide](docs/MIDI-DEVICE-WORKSHOP.md)
- **Remix Tidal Thread.** Open the five-track demo to hear one voice bend against a held chord. On a Studio drum track, open **Sample drum rack** to play and sequence your own recorded hits. [Drum rack walkthrough](docs/SAMPLE-DRUM-RACK.md)
- **Replace one passage.** Set a punch range in the Timeline recorder. The new take fills the chosen passage while the original remains available. [Punch walkthrough](docs/HANDBOOK.md#replace-one-passage-with-punch-recording)
- **Arrange larger sessions.** Work with up to 32 Studio tracks and 64 Timeline audio tracks. Find a track by name or move between pages from your phone, tablet or desktop.
- **Monitor through a desktop plug-in.** The companion supports a live native instrument or effect and a compensated backing path. [Companion setup](docs/NATIVE-PLUGINS.md)

[Version 1.10 release notes](docs/releases/1.10.0.md)

## In version 1.9

- **Compose on one ruler.** Open **Studio → Arrange → Song clip editor** to place a MIDI region beside a recorded take, edit a variation, add a locator and export the mixed song.
- **Build a playable sample instrument.** In **Sound design**, create zones from your WAVs and map soft, hard and alternate strikes. Open **Kiln Bells** to try a finished example. The working patch, personal preset and exported instrument can carry their recordings.
- **Use desktop plug-ins.** Open **Timeline → Native plug-in print** for setup. Render a MIDI instrument or process a WAV with locally installed plug-ins. Add the printed audio to the project or download it. [Desktop plug-in guide](docs/NATIVE-PLUGINS.md)
- **Work from recordings and picture.** Extract timing from a drum WAV in **Phrase editor → Groove pool**, or score a muted film under **Timeline → Reference video**. Save frequently used preset and recording searches.

## Get playing

1. Open a standalone desktop Chrome or Edge tab. Select **Start audio**. Hold **A + D + G** to play a C-major chord with the default computer-key mapping. Release the keys and listen to the tail.
2. Connect a USB MIDI keyboard or interface, choose **Connect MIDI**, grant permission, and select its OS input name. Start with all channels. Play a note and watch the input indicator. Korg keyboards use the same standard MIDI path.
3. Open the preset browser and audition a sound. Choose its name to load it. Move through the XY field or turn **Heat**, **Motion**, **Space** and **Edge** while playing. Each macro displays its sound destination.
4. Choose a tempo and loop length, select **Record** in **Phrase looper**, and play. Stop or let the take wrap into playback. Overdub another part or open **Phrase editor** to draw notes and automation.
5. Choose **Record WAV**, perform or play the phrase, then select **Finish WAV**. Press play in the recording window to hear the file. Choose **Download WAV** to save it or **Share WAV** when your device offers sharing. **Project → Recordings** lists earlier takes and exports saved in this browser. Search by filename, project or source, then open a take to play it or download the same audio again. **Last WAV** opens the newest one directly. Open **Project** to save the editable session locally or back it up as JSON.

To record a complete audio take, open **Timeline**. Choose a recording source and select **Enable input**, then use **Record take** and **Finish take**. **Instrument output** records CHROMAFORGE directly. **Microphone / line input** uses a browser-authorized input. With a supported multichannel interface, arm individual mono channels or stereo pairs. The resulting equal-length WAVs become editable tracks together.

Open **Commands** or press **Ctrl+K** (**⌘K** on Mac) to find a workspace or action. For guided practice, open **Learn** at any time. Its 67 lessons, 205 activity-checked steps and eight guided courses include rack macros, device automation, stereo sample instruments, four-operator FM, per-pad processing, shared grooves, scene performance, native chains, recording, comping and export. Search the handbook for “no sound”, “download my WAV” or the name of a control. The lessons can be skipped, resumed or replayed. Existing progress remains attached to the same lesson IDs. The searchable in-app handbook also works offline in the packaged build. [First-song walkthrough](docs/HANDBOOK.md#make-a-first-song) · [Timeline recording guide](docs/HANDBOOK.md#record-a-take-on-the-audio-timeline) · [Learning controls](docs/learning.md)

## Find the right workspace

| Musical task | Where to work |
| --- | --- |
| Find a bass, lead, pluck or pad | Browse 3,092 factory programs by pack, family, playing role, category or search. Use headphone audition, Similar sounds, Favorites and My presets. |
| Design a sound | **Session Steel** plays recorded acoustic guitar picks at three dynamics, with alternate string positions on six sampled pitches. **Sound design** also offers subtractive, two- and four-operator FM, scanning wavetable and physical string oscillators, mono/stereo sample instruments, periodic WAV import, custom Scala tuning and keyboard maps, sub and noise, envelopes, filtering, modulation and effects. Presets include sound, effects, macro mappings and visual configuration. |
| Perform without hardware | **Keys** and eight **Pads** support velocity, bend, modulation, pressure and sustain. Number keys 1–8 play pads. Use the fader bank or XY surface to shape the sound. |
| Recover an improvised phrase | **Capture last take** recalls 1, 2, 4 or 8 bars of recent live input, including expression. |
| Compose notes | **Arpeggiator** plays held keys as a pattern. **Pattern maker & MIDI import** generates a phrase, imports an excerpt or transcribes a clean single-note melody from audio. **Phrase editor** supports drawing, dragging, resizing, quantizing, transposing and editing controller points. |
| Build a song | **Studio → Session** holds synth, drum and sample clips. Launch a scene, import or record a short sample, order and repeat scenes in **Arrange**, then balance tracks in **Mixer**. **Demos** opens 19 original arrangements, including 12 multitrack MIDI examples and seven editable Studio sessions. Start with **Last Train Through Lehi** or **The Long Way Back** for a full song. |
| Record and edit longer audio | **Timeline** holds audio tracks, takes, comp sections, warp markers and a tempo map. Record several performances onto one track, select the best range from each and export the result. |
| Move between applications | Export a phrase as Standard MIDI or record the live stereo WAV. Studio arrangement export provides a stereo mix, aligned track stems or arrangement MIDI. Export a project bundle for an editable backup with its audio takes. |

## Listen, edit and download a demo

1. Select **Demos**, search for **Borrowed Daylight** and choose **Listen** for a 20-second preview. Choose **Open in Studio** on its card to edit the recorded guitars, drums and other parts. For a MIDI demo, choose **Open tracks**, inspect the parts and choose **Import selected tracks**. **Undo Studio edit** restores your previous arrangement.
2. Press **Play arrangement**. In **Mixer**, put two tracks on opposite crossfader sides under **Routing and sends**, or use **Groups and effect returns** to mix them through a common room or echo.
3. Open **Export song**. Keep **Stereo mix · WAV** for a playable audio file. Choose **Entire song** or **Selected beats**, set an effects tail and press **Render WAV**. Listen to the result in the recording window and choose **Download WAV** to save another copy. The receipt displays the actual sample rate, bit depth and duration. Choose **Analyze recording levels** to measure loudness and peaks in the finished file. In a private browsing session, download the WAV before closing the private windows.
4. Use **All track stems · ZIP** when you need separate audio for each instrument. **Arrangement notes · MIDI** keeps the performance editable in another sequencer.

For a first recording, keep the default 16-bit WAV. For a mix going into another editor, choose 24-bit PCM or 32-bit float. Live recording precision is under **Project → Live WAV recording settings**. Studio and Timeline offer precision beside their mix export. Timeline’s float mix preserves signals above full scale for later gain adjustment. Live and Studio masters include the output protection you hear while performing.

The mobile Performance navigation jumps to the transport, color field, keys or looper. On the field, switch between moving ribbons, a labeled pitch map, an oscilloscope, a stereo spectrum and a chromatic tuner. The last three show the real master output.

## Produce a finished arrangement

- **Bring the drums through a pad.** In **Studio → Mixer**, create groups named Kick and Pads. Assign each track to its group. Expand **Sidechain compression** under Pads and choose Kick as its key. Lower Threshold until the pad dips with the kick, then adjust Release to bring the pad back in time. Under **Export song**, choose **Mixer group · WAV** to print the pad bass-ducked by the kick. The key signal stays out of that isolated file.
- **Write a mixer move.** In **Studio → Arrange**, open mixer automation. Select a track's gain or pan, or choose the master or crossfader. Add a start and end point and use linear interpolation for a fade. Play from a later section to hear the value reached there.
- **Perform a fader ride.** Start the arrangement and open **Record mixer gestures**. Choose **Latch**, start capture and move the mixer. Finish and apply the take to keep editable points, or discard it to restore the original mix. A Session take can append its clip launches and mixer movement together.
- **Shape a whole track.** In **Mixer → Channel devices → Track effects**, add filtering, movement, saturation, stereo delay, chorus, room, compression or gating. Split a rack into parallel chains, map its eight macros and store named variations. The same channel tools serve Timeline tracks, individual sample drum pads, groups and shared returns. Compare bypass and render the result in a master or stem.
- **Write a device movement.** Choose a device parameter or rack macro in mixer automation. Its lane follows the device's stable identity through reordering. An explicit device lane takes priority over a macro mapping for that parameter. [Effects workshops](docs/lessons/) · [Recorded track processing](docs/TIMELINE-PROCESSING.md)
- **Keep a shared feel.** Assign a melodic or drum clip to a groove, then adjust its timing, velocity or amount without rewriting the original notes. Commit a clip when you want editable performed positions. [Persistent grooves](docs/PERSISTENT-GROOVE-WORKSHOP.md)
- **Comp microphones together.** Link the relevant Timeline tracks and pair imported takes, or use the passes created by simultaneous recording. Select the beat range and choose the performance. One undo restores every affected channel.
- **Send a part to hardware.** Choose a synth track's **Hardware MIDI output**, select the OS port and MIDI channel, then arm the track. To include an external synth's sound in a WAV, record its audio return onto Timeline.

[Musician’s handbook](docs/HANDBOOK.md) · [Repeatable measurements and comparison limits](docs/BENCHMARKS.md)

## Connect a Korg or another controller

Connect USB MIDI or route MIDI OUT into the interface’s MIDI IN. The device selector shows ports provided by the browser. Notes, velocity-zero note-offs, sustain, modulation, pitch bend, channel pressure and polyphonic pressure are supported. Open **MIDI Learn**, select a software control, then move an absolute CC knob or fader. Set the range, inversion and pickup. Assignments belong to the OS port ID and channel. Proprietary DAW modes and relative encoders require separate controller-specific support.

For hardware input, use the standalone HTTPS app or the local launcher. Permission denial, a missing device, disconnection, and a connected idle input have distinct status messages. When an embedded preview blocks MIDI, open the standalone page. Hosts that embed the app must allow the origin through Permissions-Policy and include MIDI delegation on the iframe. Onscreen and computer-key playing use the local audio engine independently. **Resume audio** recovers an interrupted context. **Panic** clears sounding notes, sustain and effects tails. [Connection guide](docs/HANDBOOK.md#connect-a-keyboard-or-korg-controller) · [Web MIDI access](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [MIDI permissions policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi)

## Live 12 Suite benchmark

The [workflow comparison](docs/SUITE-WORKFLOWS.md) covers all 43 chapters of the version 12 manual. The [device inventory](docs/SUITE-DEVICES.md) covers instruments, effects, racks and content. Each separates working CHROMAFORGE controls from remaining engineering or hardware validation.

## Bring a MIDI song into Studio

Open **Demos** or **Studio → Import MIDI song**. Choose *Cathedral Relay* for a progressive electronic-rock arrangement with saw bass, strings and choir, or search the 12 examples by style. **Listen** plays the original arrangement without changing the project. **Open tracks** lets you choose the parts to edit. In Studio, **Demo session** also offers *Wire & Weather*, a six-part 143 BPM D Dorian arrangement for modeled strings and drums. Choose *Borrowed Daylight* for a 40-bar electronic-rock session built around three recorded guitar parts. Choose your own MIDI file, or select **Try example song** for the original 24-bar *Midnight Switchboard*. For a shorter session, choose *Glass Voltage* in the example selector. Its four parts move from 4/4 to 7/8 to 5/4, with a lead note held across a scene change. Review the parts, listen to a factory sound, choose up to 32 tracks and import. **Play arrangement** plays the entire sequence. **Session** opens its clips for editing, **Mixer** adjusts track levels and **Export song** renders the result. In **Arrange**, edit tempo and meter in **Conductor**, or use the section’s play button. In **Mixer**, expand **Channel devices** for its equalizers, stereo width, compressor and ordered track effects. **Undo Studio edit** restores the previous arrangement and its tempo after an import.

## Install or serve the app

Download the CHROMAFORGE ZIP asset from [the latest GitHub release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest) and extract it. With Node.js 22.12 or later installed, double-click **Open CHROMAFORGE.cmd** on Windows or **Open CHROMAFORGE.command** on macOS. Keep the launcher window open while playing. You can also run the following in the extracted directory on Windows, macOS or Linux.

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

### Contributing and continuing development

Follow [the engineering guide](docs/ENGINEERING.md) and [repository instructions](AGENTS.md): prefer established libraries, SDKs and standard protocols; measure the affected behavior; implement and refactor in bounded iterations; update tests, documentation and relevant tutorials together. [Dependency decisions](docs/DEPENDENCY-DECISIONS.md) distinguish adopted packages from candidates that still require qualification. The [developer workshop](docs/lessons/engineering-iteration.md) explains the optional-panel refactor, modal keyboard lifecycle, strict independent MIDI checks, startup measurements and retention of WAV/cache evidence for audio regressions. `npm run measure:startup` reports the production build's static JavaScript/CSS payload using Vite's manifest.

## Storage, timing and interoperability

The new production features use project format 18: nested racks and macros, extended effects and device automation, pad/group/return/Timeline processors, persistent clip grooves, Repeat/Jump/scene follow, four-operator FM, stereo sampled instruments and native programs or parameter movement. Stereo instruments use instrument format 3 and preset-bank format 4. Existing projects remain readable; saves using only earlier features retain their compatible format. The [1.18 release notes](docs/releases/1.18.0.md) explain the migration and processing-clock changes. The [1.17 notes](docs/releases/1.17.0.md) retain the earlier freeze channel-layout details.

Project files retain the patch, effects, colors, mappings, virtual controller, arpeggiator, phrase, Studio and audio Timeline. Version 11 adds portable sampled instruments, independent song regions and locators, native print settings, frozen-track caches and reference video metadata. Version 10 stores a factory recorded instrument’s identifier in the patch so a project can reopen with the same guitar without copying its audio bank into each save. Version 9 preserves a center-unity Timeline balance choice. Version 8 stores physical strings, seeded note variation, linked microphone comps, mixer automation, sidechain keys and external MIDI track destinations. Version 7 retains routing, sliced instruments, captured scenes, grooves, wavetable and field settings. Files that use only the earlier conductor, cross-scene ties, channel inserts, FM controls or custom tuning use version 6. Earlier projects open with defaults for newer features. **Save project** stores a named session in this browser. **Project** also offers recovery of an interrupted edit. For a portable copy, use **Export project bundle** and keep the resulting `.chromaforge` file. **Export JSON** includes editable sample instruments and can hold up to 64 MiB when their recordings exceed the 16 MiB project metadata allowance. Timeline recordings share a 16 MiB JSON transfer limit. Use a project bundle for longer takes. Local sessions and recovery drafts belong to the current browser profile and origin.

An AudioWorklet generates sound. The live note path sends input immediately. Phrase and Studio playback schedule against the audio clock. Canvas 2D renders color from audible voice envelopes and the measured output. A separate capture worklet records the final stereo signal. Fonts and worklets ship with the application.

For a desktop DAW handoff, use MIDI for editable note and controller data, track stems for further mixing, or the stereo WAV for the finished sound. The audio Timeline exports recorded takes and comps as audio. The optional desktop companion prints installed native plug-ins. To continue in Ableton Live, import the rendered audio and editable MIDI into a Live Set. [Export formats and MIDI CC routing](docs/HANDBOOK.md#choose-an-export-and-back-up-the-session) · [Verification and repeatable tests](VERIFICATION.md) · [Native release checks](docs/PLATFORM-CHECKS.md) · [GitHub Actions](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) · [Third-party notices](public/licenses)
