# CHROMAFORGE musician’s handbook

## Make a first song

1. Open CHROMAFORGE in its own desktop Chrome or Edge tab. Select **Start audio**. Hold **A + D + G** to play a C-major chord on the default virtual keyboard. Release the keys and listen to the patch decay.
2. Open the preset browser. Search for **Glass Orchard**, audition it, then select its name to load the crystalline pluck. Choose **Done** to return to the instrument. Drag through the spectral field while holding a chord. Its two axis labels tell you which parameters you are changing.
3. Set **Tempo** to 143 BPM. Expand **Pattern maker & MIDI import**. Choose **Build a pattern**, **Rising arpeggio**, **Natural minor**, and **2 bars**. Select **Prepare pattern**, then **Load into looper**. **Play phrase** plays the saved notes with the current patch.
4. Stop the phrase. Open **Phrase editor**, select a note, change **Pitch · MIDI** or **Velocity · MIDI**, and choose **Apply note**. Play the phrase again. To keep an earlier version, save it as a separate project before continuing.
5. Open **Studio → Session**. Add a **Synth** track, select its scene slot, and choose **Copy instrument phrase + sound**. Add a **Drums** track in that scene. Place kicks on steps 1, 5, 9 and 13, and claps on steps 5 and 13. Stop any separate phrase playback, then launch the scene to hear both tracks together. Use the Studio **Stop** button before recording the arrangement.
6. Choose **Add to arrangement**. In **Arrange**, set the repeat count to two. Use **Mixer** to lower the drum level until the pluck remains clear. Return to **Arrange**, select **Record WAV** in the top bar, then choose **Play arrangement**. After the last reverb tail, select **Finish WAV**. In **Your WAV recording**, press Play to hear the take or **Download WAV** to save another copy. Choose **Close dialog** to return to the instrument.
7. Open **Project**, name your session, then choose **Save project** and **Export JSON**. The JSON is your editable backup. The WAV plays in a media player.

The first-run invitation offers **Start first lesson** and **Skip all tutorials**. To choose a lesson later, open **Learn** in the top bar and select **Play your first note** or another lesson. Reopen Learn to resume or replay it. The coach can take you to the control a step uses. **Skip step** advances without marking that skill as practiced. The 21 lessons contain 45 activity-checked steps covering playing, phrase editing, Studio, the audio Timeline, MIDI and sharing. Learning progress belongs to this browser profile.

**Commands** opens a searchable list of workspaces and actions. Press **Ctrl+K** or **⌘K**, enter words such as “record” or “comping”, then use Up, Down and Enter. Choose **Record and edit long takes** for Timeline. **Ctrl+S** or **⌘S** saves the current project.

## Connect a keyboard or Korg controller

Connect USB MIDI, or connect the controller’s MIDI OUT to the MIDI IN on your computer’s interface. Power on the controller, start audio, select **Connect MIDI**, and allow access. In **MIDI connections**, choose the actual OS port under **Input device** and select **All channels** under **Listen on**. Play a key. The incoming-message indicator distinguishes an idle connected port from one that has received data.

In the same window, find **MIDI Learn**. Choose a **Sound control**, press **Learn**, and move an absolute CC knob or fader. Use **Min %**, **Max %** and **Invert** to set its range and direction. With **Pickup** enabled, cross the current software value to take control. A mapping follows the device’s OS port ID and MIDI channel. A new driver or USB port can produce a different ID. CC64 is reserved for sustain.

| What you see | What to try |
| --- | --- |
| Permission denied | Allow MIDI for this site in the browser’s permissions, then reconnect. |
| Embedded preview blocks MIDI | Open the standalone HTTPS instrument. Hosts that embed it must delegate MIDI permission to the frame. |
| No device detected | Check power, USB data cable, interface direction and the OS device list. Reopen the input selector. |
| Connected, no input yet | Play a key and check the transmitting channel. Incoming activity tells you whether messages reach the app. |
| Audio interrupted or a note hangs | Select **Resume audio** after interruption. **Panic** clears sounding notes, pedal state and effect tails. |

Standard note, bend, modulation, sustain and pressure messages work across manufacturers. Relative encoders and proprietary Korg DAW modes require controller-specific handling. Use the keyboard and pads while diagnosing a connection. [Web MIDI permissions](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [Embedding policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi)

### Play an external instrument from the local keys

Connect the synth or MIDI interface, choose **Start audio**, then **Connect MIDI**. Expand **External MIDI output**, choose the instrument’s operating-system port under **Send local keys to**, and match **Output channel** to the receiver. Computer keys, onscreen keys and chord pads send their original notes. The local sustain, pitch bend, modulation and pressure controls send standard MIDI messages on that channel. Set the sound and bend range on the receiving instrument.

Input from hardware, arpeggiator steps, phrase playback and Studio arrangements stay inside CHROMAFORGE. **Panic** releases the selected output channel. Select **Off** to stop sending. After a disconnect, page reload or project restore, explicitly select the port again. A browser without physical MIDI access can still play the onscreen synth.

## Perform with keys, pads and color

**Keys** supports pointer glissando and computer-key chords. **Pads** maps number keys 1–8 to seven scale-degree seventh chords and a tonic add-nine. Select the root and major or minor voicing. A focused onscreen key or pad responds to Space or Enter. Octave controls move the virtual playing range.

The 1–127 **Velocity** value sets computer-key attacks. **Fixed** also gives each pointer strike that value. **Expressive** uses contact pressure or strike position up to that ceiling. **Pitch bend** springs back to center. **Modulation** changes LFO depth. **Aftertouch** opens the filter. Click **Sustain** to latch or release it. Hold the backquote key for a momentary pedal.

Pitch class chooses hue, octave changes position, velocity sets attack energy, and the sounding voice envelope drives brightness. Drag the XY surface to change both assigned parameters. Open the field settings to change axes, pitch colors, quality or reduced motion. Fullscreen performance keeps essential playing controls close.

**Heat**, **Motion**, **Space** and **Edge** display their destination. Drag vertically, hold Shift for precision, or use arrow keys. Double-click or Home restores the selected preset’s macro value. Expand **Virtual faders** and use **Edit assignments** to customize eight faders across the available sound destinations. Double-click or Alt+Home resets a fader.

## Find a sound and shape it

Browse by pack, sound category, name, description or tag. A headphone audition previews a sound independently of the active phrase and recording. Select the sound’s name to load it. The star marks a favorite. **My presets** holds your saved sounds.

In the preset browser, **Similar sounds** ranks the current shelf and filters against the loaded patch’s oscillator mix, filter, envelopes, modulation and effects. Audition neighboring sounds without changing the instrument. Toggle **Similar sounds** again to restore library order. After loading another patch, **Compare with** uses it as the new reference.

The 520 factory programs include eight original patches and eight expansion packs with 64 programs each. Each expansion pack contains eight sound families with eight articulations per family.

| Browse filter | Choices |
| --- | --- |
| Pack | Mainstage, Afterhours, Pulse Machines, Live Voltage, Key Cabinet, Percussion Lab, Scoring Stage, Deep Atmosphere |
| Sound role | Bass, Lead, Keys, Pluck, Pad, Sequence, Percussion, Texture |

Packs group sounds by musical character. Roles describe what a sound plays. For a warm chord bed, filter by Pad or Keys. To cut through a dense beat, try a Lead or Pluck and shorten its release.

**Sound design** exposes two oscillators, tuning, detune, sub, noise, independent amplitude and filter envelopes, resonance, and an assignable LFO with tempo sync. In mono/legato mode, hold one key and strike the next to hear glide without restarting the envelope. Drive, chorus, beat-synced delay and reverb feed the master dynamics stage. Save the edited preset to retain the patch, macro assignments and visual configuration.

In **Sound design → Oscillators**, either oscillator can use **Two-operator FM**. Start with **Tine keys**, **Porcelain bell** or **Reed lead**. The frequency ratio sets how fast the modulator runs against the note. Raise the FM index for a more complex tone. Set index decay above zero for a bright attack that settles, or zero for sustained modulation. Save your own version from the preset browser.

## Tune the keyboard with Scala

Open **Sound design → Tuning**. **Import Scala scale** reads a local `.scl` file. Each successive MIDI key steps through the file in order. The reference key plays unison, and the last listed interval is the repeat. For a two-degree file containing 3/2 and 3/1, a reference at MIDI note 48 and 240 Hz makes keys 48, 49 and 50 sound at 240, 360 and 720 Hz.

Choose **Reference MIDI note** (0–127) and **Reference frequency (Hz)** (1–20,000), then **Apply reference**. These controls also let you change concert pitch in equal temperament. **Reset to 12-TET** restores twelve equal divisions of the octave and MIDI note 69 at 440 Hz.

A file can contain 1–256 degrees and up to 64 KiB. Use signed decimal cents such as `-12.5`, positive integer ratios such as `15/16`, or a bare positive integer such as `3` for 3/1. Each degree can span up to eight octaves above or below unison. A blank description uses the file name. The pitch of the reference remains fixed as you import another scale. [Scala scale file format](https://www.huygens-fokker.org/scala/scl_format.html)

Save a user preset or project to keep the scale and its reference. **Copy instrument phrase + sound** transfers them to a Studio synth track. Both live playback and rendered WAV use that track’s tuning. MIDI files and external note messages carry their original MIDI key numbers. Set the scale in the destination instrument when exchanging MIDI. Custom `.kbm` mappings and MIDI Tuning Standard output are outside this release.

## Record a phrase or recover the last take

Choose 1, 2, 4 or 8 bars and a tempo from 30–300 BPM. Choose the length before recording the first layer. **Click** sounds the monitor metronome. **Count-in** gives four beats before capture. **Grid** quantizes note starts while retaining played durations.

Select **Record**, play, and release. One full pass switches to playback automatically. **Overdub** adds a layer at the next loop start during playback. **Undo last overdub** removes that layer. The looper retains velocities, sustain, bend, modulation, aftertouch and supported parameter automation. A note or pedal can carry across the wrap by up to one additional loop. A phrase holds up to 24 layers and 32,000 events.

Already played an idea? Select **Capture last take**, choose 1, 2, 4 or 8 bars, and review its sound, tempo and note count. **Open captured take** recalls that performance into the working instrument and looper. Choose **Save copy and open take** to keep the current working session as well. This history follows live playing with a bounded 8,192-event segment. Changing patch or tempo starts a new segment. A key held at the left edge is sounded again on beat one. Project saves and Studio tracks survive recall.

## Draw notes and automation

Expand **Phrase editor** beneath the looper. Select the layer and source. For a blank phrase, start with **New layer**. If the transport is running, **Stop to edit** finishes the pass and clears scheduled phrase voices.

In **Notes**, click an empty grid cell or select **Add note**. Drag the note body to move its time and pitch. Drag its right edge to change duration. **Previous note** and **Next note** select events without a pointer. Enter exact pitch, start, length and velocity, then select **Apply note**. Beat positions start at zero. C4 is MIDI note 60. **Release tail** exposes the following loop span for long releases.

**Duplicate note** creates an independently paired note. Set **Transform** to the selected note or all notes from the current source, then quantize to the chosen grid or transpose by a semitone. **Undo phrase edit** and **Redo phrase edit** operate on editing history. The editor retains up to 32 edits. Very dense phrases use a shorter history. Undoing a recorded overdub uses the transport’s undo control.

In **Automation**, choose a sound destination, macro, bend, modulation, channel pressure, key pressure or sustain. Select the source whose notes should respond. Key pressure also takes a MIDI pitch. Moving a note preserves neighboring controller events. Inspect its original key-pressure lane if you want those pressure points to follow a transposition. Click the graph to add a point, drag an existing point, or enter exact time and value. Bend ranges from −1 to +1. Other lanes use 0–1. Sustain uses 1 for down and 0 for up. A final release keeps the pedal from hanging. Notes and automation save with the ordinary project and MIDI export.

In the **Phrase editor**, open **Note tools** to work on several notes at once. Shift-click notes, mark focused notes using the buttons, or select a beat range. The end beat is excluded. Snap pitches to a scale, draw a velocity ramp across the selected notes, stretch their timing from the selection start, or swing the eighth notes. For triplet swing, use 66.67%. Preview the result before applying it. One Undo restores all of the changed notes. The automation lanes keep their existing timing and pitch assignments.

## Generate, import or arpeggiate notes

**Pattern maker & MIDI import** builds editable phrases locally. Choose a key, one of four scales, a progression, 1, 2, 4 or 8 bars, note gate, swing and optional seventh chords. Styles include sustained chords, rising/falling/up-down arpeggios, syncopated bass and offbeat stabs. **Prepare pattern** shows the bar count, BPM and number of notes. **Replace current phrase** explicitly replaces a populated looper.

For a short excerpt in the phrase looper, choose **Import MIDI**, pick the starting bar and 1, 2, 4 or 8 bars, then **Prepare MIDI clip**. The reader accepts beat-timed Standard MIDI Files type 0 or 1, up to 4 MiB, 256 input tracks and 200,000 input events. The selected excerpt must fit the phrase limits. It uses the tempo at the start of the excerpt and a fixed 4/4 grid. It reconstructs held notes at the beginning and closes notes and pedals at the excerpt boundary. Load a CHROMAFORGE sound for playback.

For a sung or played melody, open **Audio to MIDI** in **Pattern maker & MIDI import**. Choose a local mono or stereo PCM WAV (up to 512 MiB) or an existing Timeline asset. Set **Excerpt start (seconds)**, choose one, two, four or eight bars under **Transcription length**, then choose **Transcribe melody**. Use a clean single-note line in the C2–A6 range with little backing sound. Very short attacks can be missed. Audition the extracted notes, then choose **Load into looper**. **Replace current phrase** asks before replacing a populated phrase. In the piano roll, correct pitches and durations by ear.

The live **Arpeggiator** turns keys held now into a rhythmic line. Enable it and choose Ascending, Descending, Up / down or Played order, 1/8 or 1/16, one to three octaves, and a 10–95% gate. A shorter gate leaves space between notes. **Audition** previews two bars over Cmaj7. Hold your own chord and record the generated notes into the phrase. The pedal holds the pattern. Projects restore arpeggiator settings with the switch off.

## Import a multitrack MIDI song

Open **Studio** and choose **Import MIDI song**. Use **Choose MIDI file** for your own Standard MIDI File or select an **Example song** and choose **Try example song**. **Midnight Switchboard** is a 24-bar electronic arrangement at 116 BPM. In **Glass Voltage**, vibraphone, lead, bass and drums move from 4/4 at 112 BPM into 7/8 at 132 BPM and 5/4 at 90 BPM. Listen for the Arc Ribbon lead held across the last meter change and the Studio scene boundary. Open **Supported MIDI files and example** and choose **Download example MIDI** to save the same score for another sequencer.

**Midnight Switchboard** opens with a clipped saw hook and syncopated bass. The middle section adds a four-on-the-floor kick and choir responses. In the last section the drums drop to half time, then return for a short closing phrase. The five MIDI parts are **Pocket Saw**, **Nightline Strings**, **Afterhours Choir**, **Pavement Bass** and **Switchboard Drums**. The source file also contains section markers at bars 1, 9 and 17 named Dial tone, Crossed wires and Last call.

1. Preview the source parts. Keep the tracks you want and choose their Studio sounds. **Follow file tempo map** keeps the source tempo changes. **Fixed project tempo** uses the project BPM throughout the arrangement. Both choices preserve the source meter. The MIDI file carries performance instructions. The selected synth patches provide the sound.
2. Choose **Import selected tracks**. A populated Studio asks whether to **Replace Studio song**. Save the existing project first if you want to keep both versions.
3. In **Arrange**, choose **Play arrangement** and listen to the whole song. For a new version, stop playback, open **Session**, choose a melodic clip and select **Edit in piano roll**. Change a pitch or velocity, use **Apply note**, then **Save notes back to Studio**.
4. Under **Export song**, choose **Arrangement notes · MIDI** to take the editable notes to a DAW. Melodic tracks imported from MIDI keep their initial General MIDI program and optional bank selection when exported. **Stereo mix · WAV** renders the chosen CHROMAFORGE sounds, including any replacement patches you selected. **Save project** or a portable project bundle retains the editable Studio session. Conductor maps, held-note continuity and Studio channel effects use project format 6. Older compatible sessions continue to save as version 4 or 5. Open a newer-format project with this release or later.

Whole-song import supports beat-timed SMF 0/1, up to 4 MiB, 256 source tracks and 200,000 input events. Select up to eight playable parts with a combined maximum of 64,000 Studio events. The importer can place up to 1,024 quarter notes across 32 scenes. This covers 256 bars in 4/4 or a different bar count in another meter. Consecutive unedited imported clips in their original order carry held notes and pedal through the scene boundary. Independent scene launches, repeats, edits and reordered clips use their own starting note states. Check the preview for the opening meter, bar count and duration. The conductor accepts 10–1,000 BPM and up to 2,048 markers per map. If the file’s tempo map exceeds these limits, choose the fixed project tempo to keep its beat positions and meter. To try one passage in the instrument instead, use **Pattern maker & MIDI import** in Performance.

## Build a Studio arrangement

**Session** is a grid of tracks and scenes. Choose **Load demo** for Circuit Bloom and launch **Pulse**. The demo replaces the current Studio after confirmation. A synth track uses one patch across its clips. A drum track can hold a 16-step kick, snare, hi-hat and clap pattern or imported MIDI percussion. Select an imported drum clip and use **Timed percussion** to edit the beat, MIDI key, velocity or gate of each hit. The local kit plays General MIDI percussion keys 35–81 and uses a shared sound for additional keys. The MIDI export keeps each hit’s key, velocity and gate. A sample track holds imported audio. While Studio is running, a newly launched clip or scene enters at the next bar.

To edit a synth clip, select its slot, choose **Edit in piano roll**, and make the changes in the working phrase. Choose **Save notes back to Studio** to update the original slot, or **Return without writing**. Choosing **Copy instrument phrase + sound** transfers the current phrase into a selected slot and applies its sound to the track.

**Arrange** strings scenes together. Add a scene, choose its repeat count, move sections up or down, then select **Play arrangement**. Studio supports eight tracks, 32 scenes, 64 arrangement sections and 1–16 repeats per section. Each independent Studio synth track supports eight voices. **Mixer** changes track gain, pan, mute, solo and the Studio master during playback. Track peak meters show which channels are contributing signal.

Choose **Open Studio stage** to see the arrangement’s sounding synth notes and drum hits alongside the notes you play live. Start it using the transport button labeled **Play Studio arrangement**, or open the stage while it is already playing. The field shows sounding pitches and their voice count, and follows track mute and solo. Use **Open field settings → Reduce motion** for steadier visuals. **Exit Studio stage** returns to the mixer or arrangement while the song keeps playing.

In **Mixer**, expand **Channel devices** on a Studio track. Use the 160 Hz low shelf for bass weight, the sweepable mid band to shape the body of the sound, or the 4.8 kHz high shelf for brightness. **Stereo width** at 0% collapses the signal to mono, 100% preserves its width, and 200% expands it. Enable **Compressor** to set threshold, ratio, attack, release and makeup gain. **Bypass** lets you compare processed and unprocessed levels. **Reset devices** removes the track’s settings. The devices run before the track fader in playback, the stereo render and that track’s stem.

Import mono or stereo samples the current browser can decode. Each asset is limited to 2 MiB and 15 seconds. A project may hold 24 assets with an aggregate 4 MiB base64-text budget. Short samples retrigger when their scene loops. Longer samples end at the clip boundary. To reuse an asset, choose it from **Sample pool**. **Record microphone** requests microphone access and records a dry mono take of up to 15 seconds. Monitoring stays off during capture. **Stop + use take** places it in the slot. **Cancel mic take** discards it. In the sample editor, trim the start and end, adjust clip gain, transpose by up to 24 semitones in either direction or reverse the sound. Each clip keeps its own settings while sharing the original asset. Transpose changes playback speed and duration. The drum voices are synthesized locally.

## Conduct the tempo and meter

In **Studio → Arrange**, **Conductor** lists tempo and meter markers by their bar and beat. A tempo marker sets the BPM from its position onward. A meter marker starts a new bar and defines its beat count and unit. For example, 6/8 has six eighth-note beats per bar. A change in the middle of a bar starts a new numbered bar at that position. **Quarter-note position** always counts from zero at the beginning of the song.

1. Stop Studio. To slow the second bar of a 4/4 song, choose **New tempo marker**, enter position 4 and 96 BPM, then **Add tempo marker**.
2. To switch to 3/4 at that same point, choose **Meter markers → New meter marker**, enter position 4, choose 3 beats per bar and a 1/4 beat unit, then **Add meter marker**. Read the updated bar labels next to each arrangement section.
3. Select an existing marker to change its values, then choose **Apply tempo marker** or **Apply meter marker**. A marker at position zero establishes the opening value. **Remove tempo marker** and **Remove meter marker** remove individual changes. **Reset conductor → Confirm reset** restores the project BPM and 4/4. **Undo Studio edit** restores the previous state.
4. Play the arrangement from its beginning or use **Play from section** on a row to start there. Arrange and its audio and MIDI exports follow the conductor. Session launches and the phrase looper use the project BPM. Timeline audio follows its own tempo map.

## Record a take on the audio Timeline

Open **Timeline** for a long performance such as a vocal, guitar line or live synth part. **Performance** plays the current instrument, **Studio** arranges repeating clips, and **Timeline** places recorded audio along a beat ruler. Keep short one-shot or looping samples in Studio. Use a timeline take when you want to choose different performances for different sections of a song.

1. Select an existing audio track, or start in an empty timeline to create the first track with your recording. Place the cursor where the take should begin. Choose **Microphone / line input** under **Recording source**. Use **Enable input**, grant the browser permission and select the microphone or audio interface under **Audio input device**. Sing or play and check the meter before recording. The app keeps live input out of the speakers.
2. For a synth part, start audio, select **Instrument output** and choose **Enable input**. Play a few notes to set the patch and level. This source captures the synth with its effects while other timeline tracks can play as a backing take.
3. For a touchscreen synth take, open **Play along on the virtual keyboard**. Select **Record take**, perform, then choose **Finish take**. Choose **Audition take** to check the source. Record a second pass on the same track when you want performances to compare.
4. To bring in an existing recording, select the track and choose **Import audio**. Finishing a take releases the input. To disarm without recording, choose **Release input**. If a take was interrupted, choose **Recover interrupted takes**, review the entry, then use **Place at cursor**. Recovery can restore blocks already written before interruption. While another timeline part plays, **Input offset (ms)** moves a microphone take earlier by the measured interface delay, from 0 to 500 ms.

Long takes use browser audio storage. For existing WAVs, use mono or stereo 16-, 24- or 32-bit PCM, or 32-bit float at 8–192 kHz. Large files stream from WAV. Other browser-decodable audio formats may be imported up to two minutes and 20 MiB. A WAV source can be up to two hours or 512 MiB, whichever limit it reaches first. The timeline holds up to 16 tracks, 64 takes per track and 128 audio assets with a total budget of 1.75 GiB. Available browser storage can be smaller. Expand **Project audio & storage** on Timeline to inspect the app’s storage estimate and download a source with **Download original WAV**. Browsers that support it also offer **Request persistent storage**. Export a project bundle to keep an independent copy of the audio.

## Assemble a comp and align its timing

A take is a recorded performance. A comp is the sequence of take ranges heard on a track. To use the first verse from take one and the second verse from take two, select the first take lane, set the first verse’s start and end beats, then choose **Use take in range**. Repeat for the second verse with take two. Listen across the join. The original takes remain available for another choice. The renderer uses short fades at section boundaries or crossfades where both recordings have usable material.

**Split at cursor** divides a selected section. **Apply section** updates its settings. **Remove section** leaves the corresponding space in the comp. Drag a take lane to select a range against the chosen grid, or enter exact session beats in **Range start beat** and **Range end beat**. Beat zero is the start of bar one. **Session & track settings** lets you move a selected take with **Take start beat** and **Move take**. Use **Undo** to restore the earlier edit.

A warp marker pairs one instant in a source recording with a beat relative to that take. In **Warp markers**, enter the source time in seconds and the beat where its attack should land. Choose **Add warp marker**. Source seconds and take-relative beats must both increase from one marker to the next. To adjust a marker, select it, change its values and choose **Apply warp marker**. Listen to the attacks on either side of the anchor.

**Tempo map** changes the time between timeline beats. Choose **New tempo point**, enter **Tempo beat** and **Tempo BPM**, then choose **Add tempo point**. Use this when all Timeline tracks change tempo. Use a take’s warp markers when only a particular performance needs timing corrections. Warp changes use pitch-preserving time stretching. Listen closely at sustained vowels or fast transients after large changes.

## Choose an export and back up the session

| Deliverable | When to choose it |
| --- | --- |
| **Record WAV / Finish WAV** | Record the live stereo master, including effects. Let the last delay or reverb finish before ending the take. Output is 16-bit PCM at the active device rate, bounded at eight minutes or 112 MiB of captured PCM. The metronome and preset preview stay in the monitor. Press Play in the recording window to hear the file. Choose **Download WAV** to save a copy or **Share WAV** on a supported device. **Project → Last WAV** reopens the latest WAV produced in this browser when storage is available. |
| **Export MIDI** | Move the instrument phrase into a DAW. The file holds one pass, notes, expression, automation and releases beyond the loop marker. Assign instruments in the receiving application. |
| **Export timeline WAV** | Under **Export timeline audio**, choose **Stereo timeline mix**, or select a track and choose **Selected audio track** for its aligned stem. Repeat for the other tracks and place the WAVs at the same start in the receiving DAW. |
| **Project / Export project bundle** | Back up the editable session and all its audio in one portable `.chromaforge` file. **Export JSON** also carries audio within its 16 MiB file limit. |

Timeline WAVs are stereo at 44.1 kHz. The listening mix uses 16-bit PCM. An individual track stem uses 32-bit float and follows its track gain and pan. It includes the track even when muted or excluded by another solo. Exports cover the timeline length, including silence between sections. Set **Session length in beats** and choose **Set length** if you want the file to end shortly after the last section. You can cancel a render before downloading.

### Render Studio audio for a DAW

For a song with both Studio scenes and Timeline recordings, **Play arrangement** starts both at bar one. Studio scenes follow the arrangement conductor and the audio tracks follow their Timeline tempo map. **Export song** combines both, using the longer duration plus the selected effects tail. Choose Timeline’s own export for longer audio-only material.

In Studio’s **Export song** panel, choose **Stereo mix · WAV** for the complete master, **All track stems · ZIP** for a set of aligned stems, or **One track stem · WAV** for a single part. Choose **Render WAV** for a mix or single stem, or **Render stems** for the ZIP. The master is stereo 16-bit PCM at 44.1 kHz and follows the mixer. Stems are stereo 32-bit float at the same rate, follow their track’s gain and pan, and bypass mute/solo and master limiting so they can be remixed. Import all stems at the same starting time in your DAW.

Choose 0, 2, 4, 8 or 12 seconds of effects tail. Studio renders up to 20 minutes including the tail. A complete stem ZIP has a 1 GiB audio budget. Export tracks individually for a larger set. Leave the tab open during rendering. You can cancel without downloading a partial audio file. Choose **Arrangement notes · MIDI**, then **Export arrangement MIDI**, to write the tempo and meter changes, scene order and repeats, section markers, per-track pan and level, synth gestures, automation, and drum hits on GM channel 10. Muted or excluded solo tracks follow the mix. Sample clips appear as named cue markers in a file with MIDI instruments. Choose WAV or stems for an all-audio song. Long MIDI exports are bounded at 250,000 expanded events and 16 MiB.

**Save project** writes a named session to the current browser profile and origin. Edits also create a recovery draft after about one second idle or at intervals of about six seconds while editing continuously. An abrupt shutdown can lose changes since the last completed checkpoint. If IndexedDB is unavailable, a smaller backup of up to 1 MiB may fit in local storage. If work is interrupted, open **Project** and choose **Restore draft**. Save the project when you want those changes in the named session. Choose **Discard draft** to remove a recovery copy you no longer need.

To carry a session to another device, choose **Export project bundle**. Keep the resulting `.chromaforge` file, then choose **Import project bundle** in the destination browser. The bundle holds the editable project and its audio, up to 2 GiB per package. **Export JSON** also includes the audio for sessions under the 16 MiB file limit. Use the bundle for larger projects. Export a portable copy before clearing site data, changing the localhost port or switching browser profiles. Earlier project versions open with defaults for newer features. Live output WAV downloads and learning progress are separate from the session.

MIDI export uses SMF 1 at 960 ticks per quarter. Its conductor track marks the nominal loop start and end. Notes, bend range, CC1 modulation, CC64 sustain and channel/polyphonic pressure use independent channels per layer and source. Overlapping unisons can need extra channels. The exporter allocates 14 melodic channels per port, leaving channel 10 available for percussion and channel 16 for automation. Multi-port files need a DAW that respects port metadata or manual routing.

Global automation is on channel 16, port 0. Map the following CC numbers to the corresponding destinations in the receiving instrument.

| Destination | CC |
| --- | --- |
| Heat, Motion, Space, Edge | 16, 17, 18, 19 |
| Cutoff, resonance, detune, oscillator mix | 74, 71, 85, 20 |
| Drive, chorus, delay, reverb | 21, 93, 94, 91 |
| LFO depth, volume, sub, noise, filter envelope amount, glide | 77, 7, 22, 23, 24, 5 |

## Working alongside a desktop DAW

Use CHROMAFORGE for synthesis, phrase editing, clip launching, multitrack recording, comping, and warp or tempo-map edits. Move the stereo mix, aligned stems and MIDI into your desktop DAW to continue with native plug-ins, Max for Live devices or a native Ableton project. [Ableton Live manual](https://www.ableton.com/en/manual/welcome-to-live/)
