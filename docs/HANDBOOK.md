# CHROMAFORGE musician’s handbook

## Make a first song

1. Open CHROMAFORGE in its own desktop Chrome or Edge tab. Select **Start audio**. Hold **A + D + G** to play a C-major chord on the default virtual keyboard. Release the keys and listen to the patch decay.
2. Open the preset browser. Search for **Glass Orchard**, audition it, then select its name to load the crystalline pluck. Drag through the spectral field while holding a chord. Its two axis labels tell you which parameters you are changing.
3. Set **Tempo** to 143 BPM. Expand **Pattern maker & MIDI import**. Choose **Build a pattern**, **Rising arpeggio**, **Natural minor**, and **2 bars**. Select **Prepare pattern**, then **Load into looper**. **Play phrase** plays the saved notes with the current patch.
4. Stop the phrase. Open **Phrase editor**, select a note, change **Pitch · MIDI** or **Velocity · MIDI**, and choose **Apply note**. Play the phrase again. To keep an earlier version, save it as a separate project before continuing.
5. Open **Studio → Session**. Add a **Synth** track, select its scene slot, and choose **Copy instrument phrase + sound**. Add a **Drums** track in that scene. Place kicks on steps 1, 5, 9 and 13, and claps on steps 5 and 13. Launch the scene to hear both parts. Stop the separate phrase transport if you hear the melody twice.
6. Choose **Add to arrangement**. In **Arrange**, set the repeat count to two. Use **Mixer** to lower the drum level until the pluck remains clear. To capture this performance, select **Record WAV**, then **Play arrangement**. After the last reverb tail, select **Finish WAV**.
7. Open **Project**, name your session, then choose **Save project** and **Export JSON**. The JSON is your editable backup. The WAV plays in a media player.

For guided practice, open **Learn** in the top bar. Choose **Start first lesson** to begin, or **Skip all tutorials** to play immediately. Reopen Learn later to resume or replay a lesson. The coach can take you to the control a step uses. **Skip step** advances without marking that skill as practiced. The 15 lessons contain 32 activity-checked steps covering playing, creating phrases, Studio, MIDI, and sharing. Learning progress belongs to this browser profile.

## Connect a keyboard or Korg controller

Connect USB MIDI, or connect the controller’s MIDI OUT to the MIDI IN on your computer’s interface. Power on the controller, start audio, select **Connect MIDI**, and allow access. Choose the actual OS input name and start with **All** channels. Play a key. The incoming-message indicator distinguishes an idle connected port from one that has received data.

Open **MIDI Learn**, select a software destination, arm learning, and move an absolute CC knob or fader. Set its minimum, maximum and inversion. With pickup enabled, cross the current software value to take control. A mapping follows the device’s OS port ID and MIDI channel. A new driver or USB port can produce a different ID. CC64 is reserved for sustain.

| What you see | What to try |
| --- | --- |
| Permission denied | Allow MIDI for this site in the browser’s permissions, then reconnect. |
| Embedded preview blocks MIDI | Open the standalone HTTPS instrument. Hosts that embed it must delegate MIDI permission to the frame. |
| No device detected | Check power, USB data cable, interface direction and the OS device list. Reopen the input selector. |
| Connected, no input yet | Play a key and check the transmitting channel. Incoming activity tells you whether messages reach the app. |
| Audio interrupted or a note hangs | Select **Resume audio** after interruption. **Panic** clears sounding notes, pedal state and effect tails. |

Standard note, bend, modulation, sustain and pressure messages work across manufacturers. Relative encoders and proprietary Korg DAW modes require controller-specific handling. Use the keyboard and pads while diagnosing a connection. [Web MIDI permissions](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [Embedding policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi)

## Perform with keys, pads and color

**Keys** supports pointer glissando and computer-key chords. **Pads** maps number keys 1–8 to seven scale-degree seventh chords and a tonic add-nine. Select the root and major or minor voicing. A focused onscreen key or pad responds to Space or Enter. Octave controls move the virtual playing range.

The 1–127 **Velocity** value sets computer-key attacks. **Fixed** also gives each pointer strike that value. **Expressive** uses contact pressure or strike position up to that ceiling. **Pitch bend** springs back to center. **Modulation** changes LFO depth. **Aftertouch** opens the filter. Click **Sustain** to latch or release it. Hold the backquote key for a momentary pedal.

Pitch class chooses hue, octave changes position, velocity sets attack energy, and the sounding voice envelope drives brightness. Drag the XY surface to change both assigned parameters. Open the field settings to change axes, pitch colors, quality or reduced motion. Fullscreen performance keeps essential playing controls close.

**Heat**, **Motion**, **Space** and **Edge** display their destination. Drag vertically, hold Shift for precision, or use arrow keys. Double-click or Home restores the selected preset’s macro value. Expand **Virtual faders** and use **Edit assignments** to customize eight faders across 18 destinations. Double-click or Alt+Home resets a fader.

## Find a sound and shape it

Browse by pack, sound category, name, description or tag. A headphone audition previews a sound independently of the active phrase and recording. Select the sound’s name to load it. The star marks a favorite. **My presets** holds your saved sounds.

The 520 factory programs include eight original patches and eight expansion packs with 64 programs each. Each expansion pack contains eight sound families with eight articulations per family.

| Browse filter | Choices |
| --- | --- |
| Pack | Mainstage, Afterhours, Pulse Machines, Live Voltage, Key Cabinet, Percussion Lab, Scoring Stage, Deep Atmosphere |
| Sound role | Bass, Lead, Keys, Pluck, Pad, Sequence, Percussion, Texture |

Packs group sounds by musical character. Roles describe what a sound plays. For a warm chord bed, filter by Pad or Keys. To cut through a dense beat, try a Lead or Pluck and shorten its release.

**Sound design** exposes two oscillators, tuning, detune, sub, noise, independent amplitude and filter envelopes, resonance, and an assignable LFO with tempo sync. In mono/legato mode, hold one key and strike the next to hear glide without restarting the envelope. Drive, chorus, beat-synced delay and reverb feed the master dynamics stage. Save the edited preset to retain the patch, macro assignments and visual configuration.

## Record a phrase or recover the last take

Choose 1, 2, 4 or 8 bars and a tempo from 30–300 BPM. Choose the length before recording the first layer. **Click** sounds the monitor metronome. **Count-in** gives four beats before capture. **Grid** quantizes note starts while retaining played durations.

Select **Record**, play, and release. One full pass switches to playback automatically. **Overdub** adds a layer at the next loop start during playback. **Undo last overdub** removes that layer. The looper retains velocities, sustain, bend, modulation, aftertouch and supported parameter automation. A note or pedal can carry across the wrap by up to one additional loop. A phrase holds up to 24 layers and 32,000 events.

Already played an idea? Select **Capture last take**, choose 1, 2, 4 or 8 bars, and review its sound, tempo and note count. **Open captured take** recalls that performance into the working instrument and looper. Choose **Save copy and open take** to keep the current working session as well. This history follows live playing with a bounded 8,192-event segment. Changing patch or tempo starts a new segment. A key held at the left edge is sounded again on beat one. Project saves and Studio tracks survive recall.

## Draw notes and automation

Expand **Phrase editor** beneath the looper. Select the layer and source. For a blank phrase, start with **New layer**. If the transport is running, **Stop to edit** finishes the pass and clears scheduled phrase voices.

In **Notes**, click an empty grid cell or select **Add note**. Drag the note body to move its time and pitch. Drag its right edge to change duration. **Previous note** and **Next note** select events without a pointer. Enter exact pitch, start, length and velocity, then select **Apply note**. Beat positions start at zero. C4 is MIDI note 60. **Release tail** exposes the following loop span for long releases.

**Duplicate note** creates an independently paired note. Set **Transform** to the selected note or all notes from the current source, then quantize to the chosen grid or transpose by a semitone. **Undo phrase edit** and **Redo phrase edit** operate on editing history. The editor retains up to 32 edits. Very dense phrases use a shorter history. Undoing a recorded overdub uses the transport’s undo control.

In **Automation**, choose a sound destination, macro, bend, modulation, channel pressure, key pressure or sustain. Select the source whose notes should respond. Key pressure also takes a MIDI pitch. Moving a note preserves neighboring controller events. Inspect its original key-pressure lane if you want those pressure points to follow a transposition. Click the graph to add a point, drag an existing point, or enter exact time and value. Bend ranges from −1 to +1. Other lanes use 0–1. Sustain uses 1 for down and 0 for up. A final release keeps the pedal from hanging. Notes and automation save with the ordinary project and MIDI export.

## Generate, import or arpeggiate notes

**Pattern maker & MIDI import** builds editable phrases locally. Choose a key, one of four scales, a progression, 1, 2, 4 or 8 bars, note gate, swing and optional seventh chords. Styles include sustained chords, rising/falling/up-down arpeggios, syncopated bass and offbeat stabs. **Prepare pattern** shows the bar count, BPM and number of notes. **Replace current phrase** explicitly replaces a populated looper.

For a MIDI file, choose **Import MIDI**, pick the starting bar and 1, 2, 4 or 8 bars, then **Prepare MIDI clip**. The reader accepts beat-timed Standard MIDI Files type 0 or 1, up to 4 MiB, 256 input tracks and 200,000 input events. The selected excerpt must fit the phrase limits. It uses the tempo at the start of the excerpt and a fixed 4/4 grid. It reconstructs held notes at the beginning and closes notes and pedals at the excerpt boundary. Load a CHROMAFORGE sound for playback.

The live **Arpeggiator** turns keys held now into a rhythmic line. Enable it and choose Ascending, Descending, Up / down or Played order, 1/8 or 1/16, one to three octaves, and a 10–95% gate. A shorter gate leaves space between notes. **Audition** previews two bars over Cmaj7. Hold your own chord and record the generated notes into the phrase. The pedal holds the pattern. Projects restore arpeggiator settings with the switch off.

## Build a Studio arrangement

**Session** is a grid of tracks and scenes. Choose **Load demo** for Circuit Bloom and launch **Pulse**. The demo replaces the current Studio after confirmation. A synth track uses one patch across its clips. A drum track holds a 16-step kick, snare, hi-hat and clap pattern. A sample track holds imported audio. While Studio is running, a newly launched clip or scene enters at the next bar.

To edit a synth clip, select its slot, choose **Edit in piano roll**, and make the changes in the working phrase. Choose **Save notes back to Studio** to update the original slot, or **Return without writing**. Choosing **Copy instrument phrase + sound** transfers the current phrase into a selected slot and applies its sound to the track.

**Arrange** strings scenes together. Add a scene, choose its repeat count, move sections up or down, then select **Play arrangement**. Studio supports eight tracks, eight scenes, 64 arrangement sections and 1–16 repeats per section. Each independent Studio synth track supports eight voices. **Mixer** changes track gain, pan, mute, solo and the Studio master during playback. Track peak meters show which channels are contributing signal.

Import mono or stereo samples the current browser can decode. Each asset is limited to 2 MiB and 15 seconds. A project may hold 24 assets with an aggregate 4 MiB base64-text budget. Short samples retrigger when their scene loops. Longer samples end at the clip boundary. To reuse an asset, choose it from **Sample pool**. **Record microphone** requests microphone access and records a dry mono take of up to 15 seconds. Monitoring stays off during capture. **Stop + use take** places it in the slot. **Cancel mic take** discards it. In the sample editor, trim the start and end, adjust clip gain, transpose by up to 24 semitones in either direction or reverse the sound. Each clip keeps its own settings while sharing the original asset. Transpose changes playback speed and duration. The drum voices are synthesized locally.

## Choose an export and back up the session

| Deliverable | When to choose it |
| --- | --- |
| **Record WAV / Finish WAV** | Record the live stereo master, including effects. Let the last delay or reverb finish before ending the take. Output is 16-bit PCM at the active device rate, bounded at eight minutes or 112 MiB of captured PCM. The metronome and preset preview stay in the monitor. |
| **Export MIDI** | Move the instrument phrase into a DAW. The file holds one pass, notes, expression, automation and releases beyond the loop marker. Assign instruments in the receiving application. |
| **Project / Export JSON** | Preserve the editable instrument, phrase, visuals, mappings, virtual controls, arpeggiator settings and Studio arrangement with embedded sample assets. The project file limit is 16 MiB. Browser storage quotas may be lower. |

### Render Studio audio for a DAW

In Studio’s **Export song** panel, choose **Stereo mix · WAV** for the complete master, **All track stems · ZIP** for a set of aligned stems, or **One track stem · WAV** for a single part. The master is stereo 16-bit PCM at 44.1 kHz and follows the mixer. Stems are stereo 32-bit float at the same rate, follow their track’s gain and pan, and bypass mute/solo and master limiting so they can be remixed. Import all stems at the same starting time in your DAW.

Choose 0, 2, 4, 8 or 12 seconds of effects tail. The audio render limit is four minutes including the tail. A complete stem ZIP has a 96 MiB expanded-audio budget. Export tracks individually for a larger set. Rendering uses a separate offline audio context and supports cancellation. **Arrangement notes · MIDI** writes the scene order and repeats, section markers, per-track pan and level, synth gestures, automation, and drum hits on GM channel 10. Muted or excluded solo tracks follow the mix. Sample clips appear as named cue markers in a file with MIDI instruments. Choose WAV or stems for an all-audio song. Long MIDI exports are bounded at 250,000 expanded events and 16 MiB.

**Save project** writes to this browser profile and origin. Export JSON before clearing site data, moving from localhost to HTTPS, or changing machines. Versions 1 and 2 import into version 3 with defaults for newer features. WAV files, transient playing state and learning progress are separate from project JSON.

MIDI export uses SMF 1 at 960 ticks per quarter. Its conductor track marks the nominal loop start and end. Notes, bend range, CC1 modulation, CC64 sustain and channel/polyphonic pressure use independent channels per layer and source. Overlapping unisons can need extra channels. The exporter allocates 14 melodic channels per port, leaving channel 10 available for percussion and channel 16 for automation. Multi-port files need a DAW that respects port metadata or manual routing.

Global automation is on channel 16, port 0. Map the following CC numbers to the corresponding destinations in the receiving instrument.

| Destination | CC |
| --- | --- |
| Heat, Motion, Space, Edge | 16, 17, 18, 19 |
| Cutoff, resonance, detune, oscillator mix | 74, 71, 85, 20 |
| Drive, chorus, delay, reverb | 21, 93, 94, 91 |
| LFO depth, volume, sub, noise, filter envelope amount, glide | 77, 7, 22, 23, 24, 5 |

## Working alongside a desktop DAW

CHROMAFORGE covers synthesis, phrase editing, scene launching, short-sample and drum clips, arrangement, mixing and file exchange in the browser. For long multitrack microphone takes, comping, tempo-map editing, elastic audio warping, external plug-in hosting, Max for Live devices or native Ableton project interchange, hand off a WAV or MIDI file to your DAW. [Ableton Live manual](https://www.ableton.com/en/manual/welcome-to-live/)
