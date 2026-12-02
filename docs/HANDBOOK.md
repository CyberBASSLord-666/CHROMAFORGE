# CHROMAFORGE musician’s handbook

The default instrument follows **play → capture → export**. Start with the next
four chapters. Later chapters describe shared instrument controls or are marked
**Legacy workspace** for earlier Studio/Timeline projects. Their original titles
and links remain intact.

## Play, capture and export an idea

1. Choose **Start audio**. Touch a piano key, use its displayed computer key, or
   choose **Connect MIDI** and select a controller. Release the key and listen
   to the sound fade. Use **Resume audio** after an interruption and **Panic** to
   clear held notes and effect tails.
2. Open the sound browser, choose a sound and play it. Move a performance macro
   or drag the XY field while listening. The labels show which sound controls
   you are changing. **Edit sound** opens the existing detailed editor.
3. In **Phrase looper**, choose the tempo and 1, 2, 4 or 8 bars. Choose **Record**,
   play your idea and release the keys. Choose **Stop phrase**, then **Play phrase** to hear
   it. A full recorded pass can also enter playback automatically. Stop before
   opening a different sketch or exporting.
4. If you forgot to record, choose **Capture last take**. Review a recent
   performance and choose **Open captured take** when you want to use it. Read
   the replacement choices before changing an existing phrase.
5. Open **Sketches**, name the idea and choose **Save sketch**. This retains an
   editable copy in this browser. **Export sketch** creates a JSON backup you
   can keep outside browser storage.
6. In **Export**, choose **Render phrase WAV**. When the recording window is
   ready, play the file and choose **Download WAV**. Choose **Export MIDI** when
   you also want editable notes and controller data for another instrument.

Choose **Learn** for **Play your first note**, **Record a phrase**, and **Keep
and export your idea**. The three lessons have eight action-checked steps.
**Show** moves to the relevant controls. **Skip step**, **Exit lesson** and
**Replay lesson** let you practice at your own pace. Earlier lesson credit is
retained. The legacy workspace keeps its separate full lesson browsing view.

## Save and reopen a sketch

A sketch keeps the current sound, phrase and supported MIDI, virtual-controller
and arpeggiator settings. Open **Sketches**, give it a recognizable name and
choose **Save sketch**. Open an item from that shelf to return to the idea.
Export a sketch JSON before changing devices or clearing browser data.

Local sketches and recovery belong to the current browser profile and site
origin. A local save is not a cloud backup. If storage is unavailable, use an
exported file and read the reported error before closing the tab. Recovery can
only return data that was successfully stored; an interruption is not a promise
that every last live gesture was saved.

The focused shelf is separate from legacy sessions. Opening the instrument does
not load, replace or convert a Studio/Timeline song. A sketch uses the existing
validated project format with only the state supported by the instrument view.
The importer rejects unsupported legacy content instead of dropping it. Open
full song projects and `.chromaforge` bundles in **Legacy workspace**.

## Take an idea into another music app

| Choose | What to expect | How to continue |
| --- | --- | --- |
| **Render phrase WAV** | Audio from the current phrase and sound. | Listen in the recording window, download the WAV, and place it on an audio track in another application. |
| **Export MIDI** | Editable notes, timing and supported controller/expression events. | Import onto a MIDI instrument track and select a sound there. Keep the WAV as an audio reference. |
| **Export sketch** | Editable CHROMAFORGE sound and phrase settings in JSON. | Keep a backup and reopen it in the focused instrument. |

MIDI does not contain the instrument audio. The receiving instrument may handle
expression or controller messages differently. WAV preserves the rendered audio
for listening and arranging. A sketch preserves the CHROMAFORGE editing state.
Keep the files together under a useful idea name.

A finished render and a saved download are different steps. Play the recording
before choosing **Download WAV**, then check the browser’s downloads list. The
operating system chooses the final file location. Keep the app open until the
operation finishes; read an error or cancellation message before retrying.

The focused view exports an instrument phrase. Multitrack stems, full-song
exports, audio comping and native plug-in workflows belong to the retained
legacy workspace. Continue larger production work in your chosen DAW.

## Continue an existing Studio or Timeline project

Choose **Legacy workspace** to open the earlier application at
`?workspace=legacy`. Its **Project** desk, Studio, Timeline, recording shelf,
native companion controls and full lessons remain available. Open saved projects
there and use their existing playback, recovery and export controls.

The focused sketch shelf does not overwrite legacy saves, the last-opened legacy
session or legacy recovery records. If you choose a song in the sketch importer,
read the explanation and open it in the legacy workspace. No partial import is
needed. Keep a project bundle when the song includes longer recordings.

Later chapters marked **Legacy workspace** describe those retained controls.
Other chapters explain shared instrument behavior, but references to **Project**,
**Studio**, **Timeline** or full-song exports use the legacy workspace. The
focused view uses **Sketches** for its own ideas. See the
[product scope](PRODUCT-SCOPE.md) for the maintenance policy and
[verification record](../VERIFICATION.md) for tested behavior and limits.

## Make a first song

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

**Make a WAV with the keyboard or a screen reader.** Press **Ctrl+K** (**⌘K** on Mac), type **Record WAV**, and press Enter. This also starts audio if needed. Reopen the command menu and choose **Focus playable keys** to move directly to the first piano key or performance pad. Hold Enter or Space to play the focused key and release it to stop. Choose **Finish WAV** from the same menu. The recording window focuses **Download WAV**. A screen reader also announces the filename. Press Enter to save a copy, use the audio player to preview it, or press Escape to return to your keys. Choose **Open recordings** from the command menu to retrieve saved takes.

1. Open CHROMAFORGE in its own desktop Chrome or Edge tab. Select **Start audio**. Hold **A + D + G** to play a C-major chord on the default virtual keyboard. Release the keys and listen to the patch decay.
2. Open the preset browser. Search for **Glass Orchard**, audition it, then select its name to load the crystalline pluck. Choose **Done** to return to the instrument. Drag through the spectral field while holding a chord. Its two axis labels tell you which parameters you are changing.
3. Set **Tempo** to 143 BPM. Expand **Pattern maker & MIDI import**. Choose **Build a pattern**, **Rising arpeggio**, **Natural minor**, and **2 bars**. Select **Prepare pattern**, then **Load into looper**. **Play phrase** plays the saved notes with the current patch.
4. Stop the phrase. Open **Phrase editor**, select a note, change **Pitch · MIDI** or **Velocity · MIDI**, and choose **Apply note**. Play the phrase again. To keep an earlier version, save it as a separate project before continuing.
5. Open **Studio → Session**. Add a **Synth** track, select its scene slot, and choose **Copy instrument phrase + sound**. Add a **Drums** track in that scene. Place kicks on steps 1, 5, 9 and 13, and claps on steps 5 and 13. Stop any separate phrase playback, then launch the scene to hear both tracks together. Use the Studio **Stop** button before recording the arrangement.
6. Choose **Add to arrangement**. In **Arrange**, set the repeat count to two. Use **Mixer** to lower the drum level until the pluck remains clear. Return to **Arrange**, select **Record WAV** in the top bar, then choose **Play arrangement**. After the last reverb tail, select **Finish WAV**. In **Your WAV recording**, press Play to hear the take or **Download WAV** to save another copy. Choose **Close dialog** to return to the instrument.
7. Open **Project**, name your session, then choose **Save project** and **Export JSON**. The JSON is your editable backup. The WAV plays in a media player.

The first-run invitation offers **Start first lesson** and **Skip all tutorials**. To choose a lesson later, open **Learn** in the top bar and select **Play your first note** or another lesson. Reopen Learn to resume or replay it. The coach can take you to the control a step uses. **Skip step** advances without marking that skill as practiced. Learn shows your completed lessons, and each lesson shows which steps you have practiced. Use **Learning path** to follow a sequence for a first recording, controller performance, songwriting, sound design or audio comping. Search Learn by an instrument term or a musical task such as “mixdown”. Each completed lesson in a path offers the next one. Learning progress belongs to this browser profile.

**Commands** opens a searchable list of workspaces and actions. Press **Ctrl+K** or **⌘K**, enter words such as “record” or “comping”, then use Up, Down and Enter. Choose **Record and edit long takes** for Timeline. **Ctrl+S** or **⌘S** saves the current project.

## Fold the piano roll or write in a scale

1. Open **Phrase editor → Notes** and choose the layer and source. Under **Pitch rows**, choose **Fold to used notes**. A bass line using C2, G2 and C3 now has three rows. Tap one to add a note or drag an existing note between the rows. An empty source starts with a chromatic grid until you add its first note.
2. To compose in a key, choose **Scale rows**, then choose the root and scale. The grid includes written notes outside the scale. An asterisk beside the pitch and “outside scale” in **Add at pitch** identify them. Changing the view preserves every recorded pitch.
3. Choose **Lower rows** or **Higher rows** for another page of up to 16 pitches. For keyboard-only entry, select **Add at pitch**, choose the pitch, then activate **Add note**. Use the exact start, length and velocity fields to finish the edit. **Chromatic** returns to the ordinary piano roll.

## Transpose several melodic clips together

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Studio → Session → Edit notes across clips**. Search by track or scene and check the source clips you want to edit. All arrangement placements of each chosen source will use the change.
2. For example, select a lead and a harmony, enter **12** under **Transpose (semitones)** and **125** under **Note velocity (%)**. This raises both melodies one octave and makes attacks 25% stronger, up to the maximum velocity.
3. Open **Limit which notes change** to select a pitch range and a range of attack beats. Beats start at zero in each source. A range from 0 to 2 includes notes starting before beat 2.
4. Check the matching note count and choose **Apply to selected clips**. **Undo Studio edit** restores all the selected sources together. The Session mixer, drum parts and unselected clips keep their settings.

## Bend one voice in Tidal Thread

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

**Tidal Thread** is an original 12-bar song at 106 BPM. Its Bending reeds track plays two notes together. The lower reed holds its pitch while the upper reed sweeps into focus. Felt keys, a low bass, answering bells and a swung drum groove accompany them. Try the edit with a mouse, keyboard or touchscreen.

1. Open **Demos**, search **Tidal Thread** and choose **Listen**. Choose **Open in Studio** to load the five editable tracks. For the full performance, choose **Arrange → Play arrangement**. The six sections last about 27 seconds.
2. Stop playback and open **Session**. Select the **Bending reeds** clip in **First light**, then choose **Edit in piano roll**. Open **Phrase editor**. The first note is the steady lower reed. Choose **Next note** for the upper reed.
3. Expand **Per-note expression**, leave **Expression lane** on **Pitch bend** and select one of the points near the top of the curve. **Time from attack** is measured in beats from this note's start. Pitch uses semitones. A value of 2 raises this note by a whole tone. Pressure and slide use a range of 0 to 1.
4. To add a countermelody, choose **Previous note** to return to the lower reed. Under **Pitch bend**, select **New point**, enter **1.5** beats and **−2** semitones, select **Ramp from previous point** and choose **Add expression point**. Choose **Play phrase**. Listen for the lower reed to fall a whole tone as the upper reed rises. Stop playback to edit again. **Undo phrase edit** restores the previous curve.
5. Choose **Save notes back to Studio** to use the edit in the arrangement. Open **Project**, enter a session name and choose **Export JSON** for an editable copy. In **Studio → Arrange → Export song**, choose **24-bit PCM** under **WAV precision**, then **Render WAV**. Open **Download WAV** in the recording window for another copy.

For your own chord, choose any note in the phrase editor and add a pressure, slide or pitch point. **Update expression point** changes the selected point. **Delete expression point** removes it. The chart shows stepped data from a recorded controller. Adding a ramp inserts intermediate MIDI points between the previous point and your new value.

**MIDI files and external instruments.** MIDI exports with per-note curves declare a lower MPE zone and reserve a member channel for each sounding note. If 15 notes still sound when another begins, the file allocates a second MIDI port. For live Studio output choose **Hardware MIDI output → Track MIDI channel → MPE lower zone** and arm the track on a dedicated MPE-capable port. An ordinary single-channel device can use a conventional channel. File import recognizes declared lower and upper zones. For controller practice, open **Learn** and replay **Bend a single note in a chord**.

## Play recorded instruments

1. Select **Start audio**, open the preset browser and search for **Session Steel**. In **Sound details**, choose **Compare velocity layers** to hear the same pitch played three ways. Select the preset name and choose **Done**. Wait for the instrument status to show the recordings are ready.
2. Play the same key gently and firmly on a MIDI keyboard. On a computer or touchscreen, choose **Fixed** under the virtual keyboard’s **Velocity mode**. Move **Attack velocity** to 32 and press **A** or tap a piano key. Repeat at 75 and 112. Listen first for the change at the beginning of the note.
3. Open **Sound design → Sound source → Notes and velocity layers** to inspect the recorded pitch range and velocity bands. **Envelopes**, **Effects** and **Mappings** also shape the guitar. A short release damps a pluck when you lift a key. Holding a key lets its recorded string decay.
4. To use the sound in a song, choose it in a Studio synth track’s **Track sound** picker or use **Copy instrument phrase + sound**. **Save project** keeps the selected source and your edits. Use **Record WAV** and **Finish WAV** for a live take, or **Export song → Render WAV** for a Studio arrangement or stem.

Session Steel uses 48 recordings of ten pitches from E2 to C6. In between recordings and outside that range, playback shifts the nearest recorded pitch. D3, G3, B3, E4, A4 and D5 each have two alternate takes at each dynamic. Retrigger one of those notes at a fixed velocity to hear the string-position variation.

| Attack | MIDI velocity | Listen for |
| --- | --- | --- |
| Soft | 1–48 | A gentle onset |
| Medium | 49–96 | A more pronounced string attack |
| Hard | 97–127 | A bright initial strike |

If loading fails, keep the instrument selected and choose **Retry instrument** when the app files are accessible again. For a guided version, open **Learn** and search for **Play a recorded steel-string guitar**.



## Open and download an instrument sample pack

1. Choose **Start audio → Sound design → Build a sample instrument**. If you already use a custom instrument, the button reads **Edit sample instrument**. In **Sample packs**, pick a sound. Its recording source and license appear under its name.
2. Choose **Load sample pack**. The editor opens a draft with the original recordings already mapped to keys. Choose **Listen to mapped note** for a first listen. Use **Editing zone** to hear a different recording. **Undo edit** restores the previous draft.
3. Choose **Use instrument**, close the editor, then play your MIDI controller or the onscreen keys. With the acoustic drum kit, play MIDI 36 for kick, 38 for snare and 42 for closed hi-hat. Try alternating kick and snare while tapping even hi-hats. Choose **Save project** to keep the mapping and the recordings with the song.
4. Choose **Download sample pack ZIP** to keep a reusable copy. In CHROMAFORGE, choose **Open local pack ZIP** and select the saved ZIP directly. To use another sampler, extract the full ZIP, keep the SFZ file and its WAV folders together, and open the SFZ in an SFZ-compatible sampler. The recording credits and license travel with the pack. The [Recording Room reference](RECORDING-ROOM.md) in the release lists every drum key and recording source.
5. To use the packs away from the internet, extract the CHROMAFORGE release. With Node.js 22.12 or later installed, run **Open CHROMAFORGE.cmd** on Windows, **Open CHROMAFORGE.command** on macOS, or `npm start` from the extracted folder on Linux. The installed copy serves the bundled instruments locally. If you have unpacked several instruments into one folder, use **SFZ instrument exchange → Choose SFZ map** to select one map and its recordings.

## Convert a drum recording to an editable clip

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Studio → Session** and select the destination scene by its column heading or the **Session scene** menu on a narrow screen. Set the project tempo to the performance tempo if you want its attacks to line up with beat numbers. The scene length sets how much audio to analyse.
2. Expand **Convert a drum recording to a clip**, choose a drum-only WAV, and enter **Excerpt start (seconds)** if the groove begins later in the file. Listen using **Original recording**, then choose **Detect drum hits**.
3. Choose **Listen to drum clip** to hear the detected timing on Studio’s drum kit. Use **Next hit** to inspect the draft. Choose **Kick**, **Snare** or **Hi-hat** under **Drum classification**, adjust **Beat from start** or **Hit velocity**, then choose **Apply hit**. Add or remove hits to repair missed doubles or noise.
4. Choose **Add as new drum track** to place the corrected clip in the selected scene. Launch the scene, edit the timed hits again, or choose **Undo Studio edit** to remove the added track. Save the project to keep it.

The analyser follows transients without quantizing them and estimates velocity from attack strength. Use a clean drum stem with distinct hits. Simultaneous strikes, rapid rolls and pitched instruments can produce merged or misclassified hits. Open and pedal hats initially map to the closed-hat key. The committed editor supports other GM percussion keys.

## Play and remix a complete demo song

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

To hear a song first, open **Demos**, search its title and choose **Listen** for an excerpt of up to 20 seconds. **Stop preview** ends the excerpt. Choose **Open in Studio** when you want to play the full arrangement.

1. Save your current project. Open **Studio**, pick **Last Train Through Lehi** or **The Long Way Back** in **Demo session**, and choose **Load demo**. If Studio already contains a song, review the replacement prompt first.
2. Open **Arrange → Play arrangement** to hear the sections in order. In **Last Train Through Lehi**, listen to the **Platform guitar** pickup in **Platform lights**, then hear it an octave higher in **Brake lights**. In **The Long Way Back**, follow **Postcard piano** from **Postcard for one** into the bowed melody in **The long way back**.
3. In **Mixer**, choose **Solo** on the guitar or piano track. Listen once to the part alone, then turn **Solo** off to hear where the bass and drums fit. For a second comparison in **The Long Way Back**, mute **Window chords** during **All the windows**, then unmute it to hear the offbeat accents. Choose **Stop studio** when you are ready to edit.
4. In **Session**, select a populated clip on a melodic track, then choose **Edit in piano roll**. Move the last melody note up one step and choose **Save notes back to Studio**. Replay the section to hear how the new note changes the cadence.
5. To take home a WAV, choose **Arrange → Export song → Stereo mix · WAV → Render WAV**. In **Your WAV recording**, play the take and choose **Download WAV**. Choose **Project → Export JSON** to keep an editable version of your remix.

## Bring a Live Set or Clip into Studio

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Choose **Studio → Import MIDI song → Choose MIDI or Live file**. Select a Live 11/12 **.als** arrangement or saved MIDI **.alc**, review the tracks, choose your replacement sounds and import. [Supported timing, sounds and step-by-step examples](LIVE-IMPORT.md)

## Turn a sample into a granular texture

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. In **Studio → Session**, add a **Sample** track and choose **Import audio sample**. Try a piano note, a bowed chord or a few seconds of room tone. Open **Sample editor → Granular playback** and choose **Audition sample** to hear the source.
2. Turn on **Granular mode**. Set **Grain position** to 20% and **Grain spray** to 0% to hold one spot near the beginning. Choose **Audition sample** again. Move the position to 80% and audition the decay instead. With a slice kit, the same percentage applies inside each pad's boundaries.
3. Set **Grain size** to 30 ms and **Grain overlap** to two grains for a pulsing texture. Try 120 ms, four grains and 20% spray for a smoother cloud. Raise **Grain pitch** to +12 to move it an octave higher for the same playing time. Edits apply on the next trigger.
4. Open **Slice instrument → Equal slices** to build a playable kit. Click a slice pad, focus a pad and press 1–8, or choose **Arm MIDI slice pads** and play from MIDI note 36. Tap pattern steps to arrange the pads. The texture cycles for the original trim or slice duration, up to the clip boundary.
5. To compare with the source, turn **Granular mode** off and audition again. Your grain settings stay with the clip. Choose **Add to arrangement → Arrange → Export song → Render WAV** to print the texture. Studio freeze, track stems and the stereo mix use the same sound.

## Build a sample instrument

1. Record one short note per WAV. **Bell_C4.wav** sets the root to middle C. **Bell_C4_v1-63.wav** and **Bell_C4_v64-127.wav** set up two velocity layers for gentle and firm strikes. Each filename can include a sharp or flat. You can also enter the pitch and ranges manually.
2. Open **Sound design → Oscillators → Build a sample instrument**. For a first experiment, **Open Kiln Bells example** loads an original mallet instrument. Play around middle C softly, then firmly. If the current preset uses recordings, the tab reads **Sound source**. Choose **Add WAVs as zones**, select your files, then give the instrument a name.
3. Under **Editing zone**, choose a recording. **Root key** is its original pitch. Set its playable keys and velocities. Within each **Playback layer**, the closest root wins. A tie uses the lower root, then the first matching zone. Different layers play together. Choose **Add WAVs as new layer** to stack a bell over a sustained recording. Up to eight layers can sound on one key. Lower **Zone level** to balance loud layers.
4. To vary repeated notes, choose **Add alternate takes**. Each zone cycles through its own takes. Set **Trim start** and **Trim end** around the playable recording. Enable **Loop while held**, then move **Loop start** and **Loop end** around its steady part. **Play the recorded tail** exits the loop after key or sustain-pedal release. **Keep looping during release** repeats the loop until the amplitude envelope has faded.
5. Set **Test key** and **Test velocity**, check the displayed zone and choose **Listen to mapped note**. To play on your keyboard, choose **Use instrument**, close the editor, and select **Start audio** if necessary. Shape it with the patch’s filter, envelopes and effects.
6. Use **Project → Save project** to keep the song and recordings together. **Export JSON** includes the recordings in the project file. **Download instrument** saves just the named sample map and its audio to a portable instrument file. In another session, choose **Open instrument file**, review it and choose **Use instrument**.

### Browse and replace local samples

Open **Browse local samples** in the sample instrument editor. Choose **Choose WAV folder** to include subfolders, or **Choose WAV files** to select individual files. Search by filename or folder name, select a matching WAV and press **Preview selected WAV** to hear the original. Use the audio player's play, pause and seek controls. The browser holds the chosen collection only while this panel is open.

**Add selected as new zone** creates a mapping. **Add to zone as alternate** adds another round-robin take to the zone selected under **Editing zone**. For a swap, choose **Mapped recording to replace** and **Replace mapped recording**. All zones sharing the recording receive its new audio, using their existing key/velocity ranges, trim proportions, level and loop settings. Check **Listen to mapped note** before choosing **Use instrument**. **Undo edit** restores the previous audio. The browser accepts a selection of up to 4,096 files and previews one WAV at a time.

### Exchange a map with an SFZ player

Expand **SFZ instrument exchange**. Select **Choose SFZ map**, then **Choose SFZ recordings**. If the map uses differently nested files with the same name, select **Choose recordings folder** and point it at the instrument folder. The editor reads the selected local files. After reviewing the zones, choose **Use instrument**. **Download SFZ package** writes a ZIP with a playable SFZ and its WAV files. Extract the entire ZIP and keep the SFZ beside its samples folder.

Supported SFZ maps use global, group and region settings, a relative default sample path, MIDI key and velocity bounds, root pitch, volume, frame offsets, inclusive end points and ordered round robins. Overlapping regions can sound on up to eight simultaneous layers. Sustain and continuous loops can sit inside the playable trim. Imports report unsupported opcodes, path macros and includes. Sound design effects and visual mappings travel with the CHROMAFORGE project. SFZ exchange transfers the sampler map and its mono or stereo recordings. [SFZ format reference](https://sfzformat.com/tutorials/basic_sfz_file/)

The editor accepts mono and stereo WAV at 8–192 kHz, in 8/16/24/32-bit integer PCM or 32-bit float. It preserves stereo by default and stores 16-bit PCM at the original sample rate. Clear **Preserve stereo WAV channels on import** only when you explicitly want a mono mix. An instrument can use 32 recordings, 64 zones and 4 MiB of audio across all channels, with up to 2 MiB per recording. Use a short, trimmed source when a WAV exceeds these limits.

SFZ players can advance alternate recordings differently when soft and hard notes alternate. In tests, sfizz 1.2.3 advanced each zone sharing the key range, while CHROMAFORGE advanced the chosen velocity zone. Use a rendered WAV to transfer the exact take order.

## Play and save a take on a phone

1. Open the instrument in its own browser tab. Turn up media volume and tap **Start audio**. On the **Performance** screen, find the keyboard, tap **Pads** and hold the first pad. One finger voices an entire chord. Lift your finger and listen for the decay.
2. Tap **Record WAV** in the transport. Wait for **Finish WAV** before playing. Hold the first pad for one beat, leave one beat of space, then try the fourth pad. Leave the tab visible and wait for the last echo before tapping **Finish WAV**.
3. In **Your WAV recording**, press Play to hear the saved file. Choose **Download WAV** to send a copy to the browser’s downloads, or **Share WAV** if your device offers a file-sharing sheet. Use the displayed filename to locate the copy in your browser or file manager.
4. Choose **Close dialog** to return. When browser storage is available, **Project → Last WAV** reopens the most recent WAV. To continue composing tomorrow, give the editable project a name and choose **Save project**. A WAV contains the recorded sound. A project preserves the patch, notes and arrangement.

In **Learn**, choose the **First recording** learning path for a guided version. It checks a played chord, playback of the finished file and your request for a copy.

## Find, rename and download recordings

1. Open **Project → Recordings** in the browser where you made the take. Live recordings, rendered mixes and individual WAV exports are listed together. Type part of the filename, project or collection name in **Search recordings** to narrow the list.
2. Select the recording’s name. In **Your WAV recording**, press Play to hear the finished file. Choose **Download WAV** to save a copy. Open your browser’s downloads list to find the file on your device.
3. To label a take, return to **Recordings**, choose its **Rename recording** pencil button, enter a **Recording name** and choose **Save name**. Search for the new name the next time you open the list.
4. To compare two mixes, open each recording and choose **Analyze recording levels**. **Integrated loudness** summarizes the recording in LUFS. **Sample peak** measures its highest sample, and **True peak** estimates the highest level between samples. Compare that information while listening to each file.

Keep a downloaded copy of takes you want to keep. Browser storage is limited, and clearing site data removes locally stored recordings.

## Return to a saved search

1. In **Browse presets**, try **Sound pack → Mainstage** and **Sound category → Lead**. You can also type a search or switch on **Similar sounds**. In **Project → Recordings**, try searching for a project name.
2. Expand **Saved searches**, enter a **Search name** such as *Festival leads* or *Friday takes*, and choose **Save current search**.
3. The next time you open that browser library, expand **Saved searches**, choose the name and select **Apply search**. The results reflect the current contents of your library. Saved preset searches recall the collection, filters and comparison sound. Each library keeps its own list on this device.
4. To tidy the list, choose a saved search and select **Remove search**. Choose **Undo removal** to put it back.

## Find a missing recording or silent output

| What happened | How to check | Next action |
| --- | --- | --- |
| A key or pad is silent | Open **Performance**, choose **Start audio** or **Resume audio**, hold a white key and look for a voice count in the spectral field. | If voices appear, check the instrument’s master volume, browser tab mute and selected system output. Try the built-in **Prism Current** patch. If a virtual key works but the controller is silent, check **MIDI connections**. |
| The controller shows activity but plays no notes | Check **Input device** and set **Listen on** to **All channels**. Play a key. A knob sends control changes and can light the indicator without sounding a note. | Match the transmitting channel. Choose **Panic** to release a held note or latched pedal. |
| A learned fader seems stuck | Look for a pickup message under **MIDI Learn**. The physical fader and the software may be at different positions after a preset change. | Move slowly across the current software value. Check **Min %**, **Max %** and **Invert** if the control moves in an unexpected range or direction. |
| The WAV window opened but the file is missing | Press Play in **Your WAV recording**. Check that the take contains your performance and note its filename. | Choose **Download WAV** and check the browser’s downloads list. In a restricted embed use the offered standalone link. Open **Project → Last WAV** for the latest take, or **Project → Recordings** to search older takes in the same browser. |
| The recording contains silence or only part of the song | Listen to its preview. Confirm **Record WAV** had changed to **Finish WAV** before performing or starting playback. Preset auditions and the metronome are monitor-only. | Start the appropriate phrase or arrangement transport after recording begins, or use **Studio → Export song → Stereo mix · WAV → Render WAV** for a complete arranged mix. |
| Studio is silent after importing | In **Arrange** choose **Play arrangement**. Check each track’s level, mute and solo in **Mixer**. An empty scene or a timeline-only take has no Studio notes to play. | Try launching an occupied clip in **Session**. For a timeline-only project use **Timeline** playback and export. |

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

Hardware input, arpeggiators, phrases and arrangements play their notes inside CHROMAFORGE. **Panic** releases the selected output channel. Select **Off** to stop sending. After a disconnect, page reload or project restore, explicitly select the port again. A browser without physical MIDI access can still play the onscreen synth.

### Play an external synth from an arrangement

In **Studio → Session**, select a synth track and expand **Hardware MIDI output**. Choose **Find MIDI outputs** if the device list is empty. Select the named **Track MIDI destination** and its **Track MIDI channel**, then choose **Arm external track** and start the arrangement. Set the receiving instrument’s sound and pitch-bend range on the device. Each armed track needs a separate port/channel pair. You can use the same port on another channel for the virtual keyboard and send MIDI clock to the device at the same time.

The arrangement sends notes, velocity, sustain, modulation, bend and channel or polyphonic pressure. Notes and optional clock pulses share the same audio-to-device timeline. Arming during a phrase restores sounding notes and controller state. Mute and solo silence the hardware track and Stop or Panic releases its notes. Session clips, incoming controller messages and offline renders do not transmit arrangement notes. A project saves the destination and channel. Re-arm after opening a project or reconnecting an output.

The CHROMAFORGE patch still sounds locally. For a hardware-only layer, set the track’s **Mixer → Level** to 0% and leave **Mute** off. Connect your hardware’s audio outputs to an interface, then record its return in Timeline to include the actual device sound in a WAV or stem. MIDI carries performance instructions.

### Synchronize a hardware sequencer

To run a drum machine or sequencer from Studio, select its output port and enable **Send Studio arrangement clock**. Set that device to external MIDI clock. **Play arrangement** sends Start and 24 timing pulses per quarter note at the arrangement’s tempo, including conductor changes. Starting at a later section sends its Song Position Pointer and Continue. During playback, a newly armed output joins on the next sixteenth note. Stop, Panic and disarming the port clear queued clock events and send Stop while the connection is available. The output channel applies to notes. Timing messages address the device across channels. Scene launches, phrase loops and offline renders do not generate external clock.

To use hardware transport buttons, start audio, select the incoming port and expand **Incoming clock and remote transport**. The monitor shows median tempo and RMS timing jitter for up to 48 pulse intervals, plus rejected intervals outside 3–150 ms or arriving out of order. Enable **Remote-control Studio transport** to receive Start, Stop and Continue. Continue accepts a Song Position Pointer at an existing arrangement section start. The app reports other positions. Start runs the local arrangement on its own tempo map. Choose matching tempo maps if the hardware also plays music. Listening for transport and transmitting clock are mutually exclusive. The monitor measures browser message arrival. Browsers without a cancellable MIDI output queue use foreground timers, so heavy page activity or a background tab can increase outgoing jitter. Hardware, cable and driver latency require a test with your equipment. [MIDI message reference](https://midi.org/expanded-midi-1-0-messages-list) · [Web MIDI output scheduling](https://developer.mozilla.org/en-US/docs/Web/API/MIDIOutput/send)

## Perform with keys, pads and color

**Keys** supports pointer glissando and computer-key chords. **Pads** maps number keys 1–8 to seven scale-degree seventh chords and a tonic add-nine. Select the root and major or minor voicing. A focused onscreen key or pad responds to Space or Enter. Octave controls move the virtual playing range.

To change your computer layout, open **Performance keys → Key assignments**. Select a note, chord pad or momentary sustain in **Target**, choose **Learn key** and press a letter, digit, punctuation or numeric keypad key. The key moves from its old assignment and the onscreen label changes. **Clear key** unbinds the selected target. **Reset key assignments** restores the defaults. Save the project to keep your layout.

The 1–127 **Velocity** value sets computer-key attacks. **Fixed** also gives each pointer strike that value. **Expressive** uses contact pressure or strike position up to that ceiling. **Pitch bend** springs back to center. **Modulation** changes LFO depth. **Aftertouch** opens the filter. Click **Sustain** to latch or release it. Hold the backquote key for a momentary pedal.

Pitch class chooses hue, octave changes position, velocity sets attack energy, and the sounding voice envelope drives brightness. Drag the XY surface to change both assigned parameters. Open the field settings to change axes, pitch colors, quality or reduced motion. Fullscreen performance keeps essential playing controls close.

**Heat**, **Motion**, **Space** and **Edge** display their destination. Drag vertically, hold Shift for precision, or use arrow keys. Double-click or Home restores the selected preset’s macro value. Expand **Virtual faders** and use **Edit assignments** to customize eight faders across the available sound destinations. Double-click or Alt+Home resets a fader.

## Choose a field view while playing

1. Start audio and hold **A + D + G**, or play a single chord pad. Use **Field view → Pitch map**. Read the pitch-class labels for C, E and G. Repeat the notes one octave higher to see their register change while their pitch classes stay the same. Strike more softly to reduce the initial energy.
2. Choose **Oscilloscope**. Hold one note and watch the actual output waveform. Play the note more softly and watch its smaller vertical excursion. The scope uses a fixed amplitude scale. Check the output meter and system volume when a clearly moving trace is inaudible.
3. Choose **Ribbons** for the performance view. Drag across the field to adjust the two destinations named on the axes. To keep the picture steadier open **Open field settings** and enable **Reduce motion**. The selected field view saves with the patch and project.

In Studio, **Open Studio stage** brings in the audible synth and drum tracks while you play over the arrangement. Use track mute or solo in Mixer to decide which pitches contribute to the field.

## Read the tuner and spectrum

1. Start audio, open **Field view** and choose **Chromatic tuner**. Play one sustained pitched note. A simple patch with little chorus makes the fundamental easier to identify. Read the note, frequency and deviation in cents. A positive deviation is sharp and a negative one is flat.
2. Set **A4 reference (Hz)** between 400 and 480 and press Enter to compare the output to that reference. The reference changes the measurement. A steady 432 Hz tone reads A4 at zero cents with the reference set to 432 Hz. To retune the sound itself, open **Sound design → Tuning**. For polyphonic passages, solo a pitched track in **Studio → Mixer**, then open **Studio stage** to isolate its reading.
3. Choose **Spectrum** and compare a held note with a different oscillator shape. A sine concentrates energy near its fundamental. A sawtooth places energy at many harmonics above it. Drag the filter cutoff down and listen as the high-frequency components weaken. The grid shows peak dBFS, with a logarithmic frequency axis from 20 Hz to the lower of 20 kHz or half the device’s sample rate. Read the strongest frequency below the graph.

Both analyzers read the stereo master after limiting, including Studio and Timeline playback. For a microphone or external instrument, record a dry take and play it back in Timeline. Chords and drums can give an unstable tuner reading.

## Find a sound and shape it

Use **Search presets** or filter by **Sound pack**, **Sound category** and **Sound family**. For example, select **Human Air** to find synthesized vocal timbres, or **Chamber Desks** for bowed and plucked orchestral colors. A headphone audition previews a program independently of the active phrase and recording. Select the sound’s name to load it, then choose **Done**. The star marks a favorite. **Recent** keeps the last 32 loaded sounds in this browser. **My presets** holds your own sounds. **Preset bank backup** transfers the entire user library in a versioned JSON file (up to 256 programs and 16 MiB). Import previews the count before **Add presets to library**. Identical copies are skipped. Different programs with the same name receive an import number.

With the preset results focused, use Up and Down to browse, Space to audition, Enter to load and F to toggle a favorite. Home and End reach the ends of the filtered list. Use **Previous results** and **Next results** for a page at a time. Press / to return to search. **Clear filters** broadens the results without changing the current patch.

In the preset browser, **Similar sounds** ranks the current shelf and filters against the loaded patch’s oscillator mix, filter, envelopes, modulation and effects. Audition neighboring sounds without changing the instrument. Toggle **Similar sounds** again to restore library order. After loading another patch, **Compare with** uses it as the new reference.

The factory library has 3,092 programs. The first 3,080 include the original 520 programs and 160 sound families with 16 playing articulations each. The eight String Workshop programs use a modeled string. Recording Room includes Session Steel guitar, Room Upright piano, Pocket Bass and Studio Room Kit. Compare a few members of the same family with the same notes to hear how attack, release, modulation and effects change their playing feel.

| Browse filter | Choices |
| --- | --- |
| Earlier packs | Mainstage, Afterhours, Pulse Machines, Live Voltage, Key Cabinet, Percussion Lab, Scoring Stage, Deep Atmosphere |
| Ensemble packs | Chamber Desks, Human Air, Valve and Reed, Wood and Wire |
| Keys and percussion packs | Tine Workshop, Keys on Tape, Struck Alloys, Hand and Hide |
| Bass and lead packs | Lower Register, Pressure Circuit, Front of House, Raster Arcade |
| Motion and scoring packs | Slow Horizons, Relay Clocks, Spectral Cabinet, Signal Cinema |
| Modeled instruments | String Workshop |
| Recorded instruments | Recording Room |
| Sound role | Bass, Lead, Keys, Pluck, Pad, Sequence, Percussion, Texture |

Packs group sounds by musical character. Roles describe what a sound plays. For a warm chord bed, filter by Pad or Keys. To cut through a dense beat, try a Lead or Pluck and shorten its release.

**Sound design** exposes two oscillators, tuning, detune, sub, noise, independent amplitude and filter envelopes, resonance, and an assignable LFO with tempo sync. In mono/legato mode, hold one key and strike the next to hear glide without restarting the envelope. Drive, chorus, beat-synced delay and reverb feed the master dynamics stage. Save the edited preset to retain the patch, macro assignments and visual configuration.

In **Sound design → Oscillators**, either oscillator can use **Two-operator FM**. Start with **Tine keys**, **Porcelain bell** or **Reed lead**. The frequency ratio sets how fast the modulator runs against the note. Raise the FM index for a more complex tone. Set index decay above zero for a bright attack that settles, or zero for sustained modulation. Save your own version from the preset browser.

### Play a modeled string

1. Choose **String Workshop** under **Sound pack**, then load **Cedar Fingerstyle**. Play a low bass note with the sustain pedal down and listen to its natural decay. Release the pedal to hear the patch’s shorter amplitude release.
2. Open **Sound design → Oscillators → Modeled string**. Under **Excitation**, compare **Finger pluck**, **Plectrum** and **Felt hammer** with the same pitch and velocity. Move **Strike position** toward the bridge for a brighter, thinner attack. Increase **String damping** to hear the upper partials fade faster. Both oscillators use these physical settings when their wave shape is Modeled string.
3. Try **Felted Courses** for hammered chords or **Harbor Harp** for rolled arpeggios. Raise **Sympathetic resonance** on a held note, then play its octave. The amount sets the coupling to a second ringing mode within each voice.

To hear three of these sounds with an electronic rhythm section, open **Studio**, choose **Wire & Weather** under **Demo session** and press **Load demo**. In **Arrange**, play the eight-bar arrangement at 143 BPM. **Export song → Stereo mix · WAV → Render WAV** writes the mix. The Wire hook is panned by a beat-aligned automation lane; a second lane raises the harp in the breakdown.

### Make a moving wavetable patch

1. Search the preset library for **Vowel Mirror** in the **Spectral Cabinet** pack. Load the sound and hold a chord. Under **Sound design → Oscillators**, find the **Wavetable** group. You can also start from another patch and choose Wavetable as either oscillator’s wave shape.
2. Select **Vowel choir** under **Table**. Sweep **Position** slowly to hear its five frames blend into one another. For a contrasting texture, compare **Struck alloy** and **Hollow pipes** using the same notes. Both wavetable oscillators share the table and position. Their pitch and tuning are independent.
3. In **Modulation → Destination** choose **Wavetable position**. Start with a slow rate and low **Modulation depth**. Increase the depth while holding a note and listen for a change in vowel color. Save a user preset to keep this movement.
4. To use your own timbre, prepare a PCM WAV with one to eight consecutive cycles, each the same length. Open **Import a wavetable** and under **Frame length** select the matching number of samples (128, 256, 512, 1024 or 2048) and choose **Import cycle WAV**. The instrument extracts up to 32 harmonics per frame and saves the resulting table with the patch or project.

## Tune the keyboard with Scala

Open **Sound design → Tuning**. **Import Scala scale** reads a local `.scl` file. Each successive MIDI key steps through the file in order. The reference key plays unison, and the last listed interval is the repeat. For a two-degree file containing 3/2 and 3/1, a reference at MIDI note 48 and 240 Hz makes keys 48, 49 and 50 sound at 240, 360 and 720 Hz.

Choose **Reference MIDI note** (0–127) and **Reference frequency (Hz)** (1–20,000), then **Apply reference**. These controls also let you change concert pitch in equal temperament. **Reset to 12-TET** restores twelve equal divisions of the octave and MIDI note 69 at 440 Hz.

A file can contain 1–256 degrees and up to 64 KiB. Use signed decimal cents such as `-12.5`, positive integer ratios such as `15/16`, or a bare positive integer such as `3` for 3/1. Each degree can span up to eight octaves above or below unison. A blank description uses the file name. The pitch of the reference remains fixed as you import another scale. [Scala scale file format](https://www.huygens-fokker.org/scala/scl_format.html)

Save a user preset or project to keep the scale and its reference. **Copy instrument phrase + sound** transfers them to a Studio synth track. Both live playback and rendered WAV use that track’s tuning. MIDI files and external note messages carry their original MIDI key numbers. Set the scale in the destination instrument when exchanging MIDI.

An optional Scala keyboard mapping changes which physical keys use those scale degrees. In **Sound design → Tuning**, use **Import keyboard map** to load a `.kbm` file together with the `.scl` scale, in either order. A mapped key sounds its assigned scale degree, an `x` slot is silent, and keys outside the declared range use ordinary 12-tone equal temperament. Open **Inspect a mapped key**, enter an **Inspect MIDI note**, and check the reported frequency or **Unmapped · silent**. Choose **Remove keyboard map** to return to the scale’s default key layout. Save the patch or project to keep the map.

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

Open **Groove pool** in Notes to carry a performance’s timing and accents to another part. Choose **All notes in this source** or **Editor selection**, set eighths or sixteenths and a one-, two- or four-beat cycle, name it and choose **Extract groove**. Switch to the target source. Adjust **Groove timing** and **Groove velocity** independently, then use **Preview note changes**, **Hear original** and **Hear groove** to compare up to two bars from the first selected bar (up to 128 notes). **Apply groove** makes one undoable edit. Notes keep their pitches and lengths. Empty groove steps and controller automation stay in place. The project holds 16 grooves. **Grooves on this device** lets you keep a separate copy for another project.

In **Note chance & velocity variation**, choose one note, marked notes or all source notes with **Transform scope**. Set **Play chance (%)** and **Velocity variation (± MIDI)**, then **Apply note variation**. A 25% chance averages one attack per four passes across many seeds. One particular pass can play more or fewer. A velocity of 70 with variation 12 draws an integer from 58 to 82 on sounding attacks. Values clamp to 1–127 near the MIDI limits. Skipped attacks also skip their paired releases. Durations, pedal and controller points keep their timing.

**Variation seed** and **Variation pass** apply to this layer. **Repeat this pass** reproduces the same performance, including on export. **Advance with song cycles** adds the current transport position in whole phrase lengths to the pass, so another repeat can sound different. A standalone phrase MIDI file contains the first pass. A Studio arrangement’s live playback, WAV and MIDI render each repeat at its song position. **Next variation pass** and **New variation seed** each commit one undoable edit. Save the project to keep the editable original notes and their settings.

## Generate, import or arpeggiate notes

**Pattern maker & MIDI import** builds editable phrases locally. Choose a key, one of four scales, a progression, 1, 2, 4 or 8 bars, note gate, swing and optional seventh chords. Styles include sustained chords, rising/falling/up-down arpeggios, syncopated bass and offbeat stabs. **Prepare pattern** shows the bar count, BPM and number of notes. **Replace current phrase** explicitly replaces a populated looper.

For a short excerpt in the phrase looper, choose **Import MIDI**, pick the starting bar and 1, 2, 4 or 8 bars, then **Prepare MIDI clip**. The reader accepts beat-timed Standard MIDI Files type 0 or 1, up to 4 MiB, 256 input tracks and 200,000 input events. The selected excerpt must fit the phrase limits. It uses the tempo at the start of the excerpt and a fixed 4/4 grid. It reconstructs held notes at the beginning and closes notes and pedals at the excerpt boundary. Load a CHROMAFORGE sound for playback.

For a sung or played melody, open **Audio to MIDI** in **Pattern maker & MIDI import**. Choose a local mono or stereo PCM WAV (up to 512 MiB) or an existing Timeline asset. Set **Excerpt start (seconds)**, choose one, two, four or eight bars under **Transcription length**, then choose **Transcribe melody**. Use a clean single-note line in the C2–A6 range with little backing sound. Very short attacks can be missed. Audition the extracted notes, then choose **Load into looper**. **Replace current phrase** asks before replacing a populated phrase. In the piano roll, correct pitches and durations by ear.

The live **Arpeggiator** turns keys held now into a rhythmic line. Enable it and choose Ascending, Descending, Up / down or Played order, 1/8 or 1/16, one to three octaves, and a 10–95% gate. A shorter gate leaves space between notes. **Audition** previews two bars over Cmaj7. Hold your own chord and record the generated notes into the phrase. The pedal holds the pattern. Projects restore arpeggiator settings with the switch off.

## Make a bass duck under a kick

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. In **Studio → Mixer**, expand **Groups and effect returns** and add two groups. Rename them Kick and Bass.
2. In each instrument’s **Routing and sends**, choose its output group. Open Bass under Group buses and expand **Sidechain compression**. Set **Key signal** to Kick.
3. Play a scene containing both sounds. Bring the threshold down until the bass dips on a kick. Shorten Attack for a faster dip. Lengthen Release for a more audible swell. The detector reads both channels of the key group after its fader. Shared echo and room sends branch before the group compressor.
4. Under **Export song** select **Mixer group · WAV**, choose Bass and render. The kick shapes the isolated bass WAV without being mixed into it. Choose Stereo mix to hear both parts. Selecting Off for Key signal bypasses compression.

## Import a multitrack MIDI song

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open **Demos**, then choose **Listen** beside a title for a 20-second preview played by its actual Studio instruments. **Stop preview** ends it, or choose another song to switch. Your open song stays in place and a live WAV recording remains free of demo audio. Choose **Open tracks** to inspect the instruments and select the parts you want to import.

Open **Studio** and choose **Import MIDI song**. Use **Choose MIDI or Live file** for your own Standard MIDI File or select an **Example song** and choose **Try example song**. **Midnight Switchboard** is a 24-bar electronic arrangement at 116 BPM. In **Glass Voltage**, vibraphone, lead, bass and drums move from 4/4 at 112 BPM into 7/8 at 132 BPM and 5/4 at 90 BPM. Listen for the Arc Ribbon lead held across the last meter change and the Studio scene boundary. Open **Supported MIDI files and example** and choose **Download example MIDI** to save the same score for another sequencer.

Choose **Browse demo songs** to search twelve original arrangements by title, style or instrument. Each entry includes its duration, track count, a listening exercise and a direct MIDI download. Try **Cathedral Relay** for industrial rock with saw bass, strings and choir, **Halogen Run** for liquid drum & bass, or **Open Circuit Rain** for a drumless waltz. **Preview tracks** opens the editable import choices. Your Studio song remains available until you confirm the import.

**Midnight Switchboard** opens with a clipped saw hook and syncopated bass. The middle section adds a four-on-the-floor kick and choir responses. In the last section the drums drop to half time, then return for a short closing phrase. The five MIDI parts are **Pocket Saw**, **Nightline Strings**, **Afterhours Choir**, **Pavement Bass** and **Switchboard Drums**. The source file also contains section markers at bars 1, 9 and 17 named Dial tone, Crossed wires and Last call.

1. Preview the source parts. Keep the tracks you want and choose their Studio sounds. **Follow file tempo map** keeps the source tempo changes. **Fixed project tempo** uses the project BPM throughout the arrangement. Both choices preserve the source meter. The MIDI file carries performance instructions. The selected synth patches provide the sound.
2. Choose **Import selected tracks**. A populated Studio asks whether to **Replace Studio song**. Save the existing project first if you want to keep both versions.
3. In **Arrange**, choose **Play arrangement** and listen to the whole song. For a new version, stop playback, open **Session**, choose a melodic clip and select **Edit in piano roll**. Change a pitch or velocity, use **Apply note**, then **Save notes back to Studio**.
4. Under **Export song**, choose **Arrangement notes · MIDI** to take the editable notes to a DAW. Melodic tracks imported from MIDI keep their initial General MIDI program and optional bank selection when exported. **Stereo mix · WAV** renders the chosen CHROMAFORGE sounds, including any replacement patches you selected. **Save project** or a portable project bundle retains the editable Studio session. Conductor maps, held-note continuity and the original Studio channel-strip controls require at least project format 6; newer production features select a later format. Older compatible sessions continue to save as version 4 or 5. Open a newer-format project with this release or later.

Whole-song import supports beat-timed SMF 0/1, up to 4 MiB, 256 source tracks and 200,000 input events. Select up to 32 playable parts with a combined maximum of 64,000 Studio events. The importer can place up to 1,024 quarter notes across 32 scenes. This covers 256 bars in 4/4 or a different bar count in another meter. Consecutive unedited imported clips in their original order carry held notes and pedal through the scene boundary. Independent scene launches, repeats, edits and reordered clips use their own starting note states. Check the preview for the opening meter, bar count and duration. The conductor accepts 10–1,000 BPM and up to 2,048 markers per map. If the file’s tempo map exceeds these limits, choose the fixed project tempo to keep its beat positions and meter. To try one passage in the instrument instead, use **Pattern maker & MIDI import** in Performance.

## Build a Studio arrangement

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

**Session** is a grid of tracks and scenes. **Load demo** opens the selected **Demo session**. The default, **Circuit Bloom**, starts with **Pulse**. **Glasshouse at Dusk** opens four editable tracks at 132 BPM. Choose **Arrange → Play arrangement** to hear the sampled Kiln Bells, bass, keys and drums. **Export song → Render WAV** writes the complete mix. **Wire & Weather** opens a four-section arrangement for three modeled strings, bass and electronic percussion. The demo replaces the current Studio after confirmation. A synth track uses one patch across its clips. A drum track can hold a 16-step kick, snare, hi-hat and clap pattern or imported MIDI percussion. Select an imported drum clip and use **Timed percussion** to edit the beat, MIDI key, velocity or gate of each hit. The local kit plays General MIDI percussion keys 35–81 and uses a shared sound for additional keys. The MIDI export keeps each hit’s key, velocity and gate. A sample track holds imported audio. While Studio is running, scene launches enter at the next bar. Individual clips use their own launch grid; the default is four quarter-note beats.

To edit a synth clip, select its slot, choose **Edit in piano roll**, and make the changes in the working phrase. Choose **Save notes back to Studio** to update the original slot, or **Return without writing**. Choosing **Copy instrument phrase + sound** transfers the current phrase into a selected slot and applies its sound to the track.

On a sample track, choose **Import audio sample** or record a short microphone take. In **Slice instrument**, choose a maximum of two to eight pads, then **Find transients** to detect attacks or **Equal slices** to divide the trimmed audio evenly. Play a pad and adjust its start boundary, or use digits 1–8 while a pad has keyboard focus. **Arm MIDI slice pads** routes notes starting at MIDI 36 from the selected controller to this kit while the editor is open. Select a pad and velocity, then tap the 16 steps to write a repeating one-bar pattern. A second tap with the same pad and velocity clears that step. **Use selected pad as one-shot** extracts the selected region into the clip. Studio Undo restores the kit. Save the project to keep the audio, boundaries and pattern together. A Studio WAV or stem includes the sliced sound.

**Arrange** strings scenes together. Add a scene, choose its repeat count, move sections up or down, then select **Play arrangement**. Studio supports 32 tracks, 32 scenes, 64 arrangement sections and 1–16 repeats per section. Each independent Studio synth track supports eight voices. **Mixer** changes track gain, pan, mute, solo and the Studio master during playback. Track peak meters show which channels are contributing signal.

### Choose how a clip launches

In **Session**, select a populated slot and open **Clip launch & follow actions**. Choose **Trigger / retrigger** to restart it on each press, **Toggle on / off** to alternate playing and stopping, or **Gate while held** to play while its Play button is held. Gate works with a pointer, Space or Enter. Releasing before a queued start cancels it; releasing a sounding gate queues its stop on the clip’s grid. Moving keyboard focus away releases a held gate.

**Launch grid** offers immediate starts and quarter-note beat intervals of 0.25, 0.5, 1, 2, 4, 8 or 16. A beat means a quarter note, so a four-beat interval is one bar specifically in 4/4. Each track can use a different grid. **Legato** carries the previous clip’s position into its replacement, wrapping within the replacement’s length. Leave it off to begin at the new clip’s start. These settings govern Session performance; playing the arrangement follows the regions you placed there.

Turn on **Follow actions**, set **After beats**, and choose **Action A** and **Action B**. **Chance of A** chooses their relative probability; **Random seed** makes a repeated performance order reproducible. Actions can stop, retrigger, choose the next, previous, first, last or a random clip, or choose another clip excluding the current one. Consecutive populated slots on a track form a group; an empty slot separates groups. **Keep playing** leaves the clip looping and ends its follow sequence until you launch it again. A following clip’s settings govern its next decision. Capture the performance to turn the actual choices and legato offsets into editable arrangement parts.

**Reset launch settings** restores the default trigger and four-beat grid. Saving the project preserves each slot’s launch settings. A gate is a live hold gesture: prepare the clip before recording a performance, then use its Play button rather than the whole-scene button. Whole-scene launching remains a scene action.

### Find a track in a large session

Studio supports 32 instrument, drum or sample tracks. Timeline supports 64 audio tracks. When a view has more than eight tracks, **Find tracks** appears above its strips or lanes. Enter part of a name, a track number, or a type such as **synth**. For example, enter **32 lead** to find a lead on Studio track 32. Use **Next** or **Previous** to move through groups of eight, or **Show all tracks** to clear the search. You can move through these controls with Tab and activate them with Enter. On a narrow screen the navigation wraps above the workspace.

Open **Organize tracks** to reorder Studio strips or Timeline lanes. Check the tracks you want to move, or filter by a name such as **strings** and choose **Select all matches**. Under **Place selected tracks**, choose the beginning, end, or a position before or after a named destination. Choose **Move selected tracks**. The selected parts stay in their original order relative to one another. **Undo** restores their earlier positions in one step. Routes, MIDI output assignments, clip and take IDs and automation stay attached to the same instruments or recordings.

1. In **Mixer**, find a named track and turn **Solo** on to check it. Clear **Solo** to return to the full mix. Searching or changing pages leaves every track playing.
2. To put a recording on a particular lane, open **Timeline**, pick its name in **Timeline track**, then choose **Import audio**. Its take and waveform appear on the selected lane.
3. To download a single part, open Studio **Export song**, choose **One track stem · WAV**, select **Stem track**, then choose **Render WAV**. For an edited Timeline track, select the lane, choose **Selected audio track** under **Timeline export format**, then **Export timeline WAV**.
4. Use **Project → Export project bundle** to move the arrangement and its audio to another browser or computer.

Performance depends on the patch, effects, number of voices and device. An empty Studio clip does not reserve a synthesizer. Freeze a busy track when editing a large arrangement, then unfreeze it to change its notes. A Studio session can automate track levels, pan, echo/room sends, EQ, stereo width and compressor settings, plus master level, crossfader, return levels, echo feedback and beat-synced delay division, with up to 4,096 mixer points across the song. Each hardware recording pass can arm up to eight interface inputs. The embedded Studio sample pool accepts up to 128 source IDs, 2 MiB per source and 4 MiB of encoded data in total. Use Timeline for long recordings.

### Automate the Studio mix

In **Arrange**, stop playback and open **Arrangement mixer automation**. Choose a track’s level or pan, **Studio master level**, or **A/B crossfader**. A synth, drum or sample track can have both level and pan lanes. Set crossfader sides in **Mixer**. Select **New point**, enter its absolute quarter-note **Beat** and **Value** in the displayed unit, choose **Hold**, **Linear ramp** or **Exponential ramp**, then **Add mixer point**. The curve runs from this point to the next. Click or tap the graph to add a point and drag an existing point to move it. **Drawing grid** controls horizontal snapping. Exact entry accepts fractional beats. Choose **Update mixer point** or **Remove mixer point** for precise edits. One Studio Undo reverses one gesture.

Use **Audition from beat** to repeat up to four beats of the rendered stereo mix, including linked Timeline audio. **Play from section** chases a ramp or hold already in progress at that section’s first beat. Before the first point the mixer’s manual value applies. The final point holds for the remaining arrangement and its tail. Session launches use the manual mix. Moving a mixer fader updates its manual value; drawing and exact entry write the automation points. Tempo markers change how long a beat lasts without moving the points. The Stage lights follow the automation.

For an echo throw, choose the vocal or lead track’s **Echo send** lane. Put **Hold** points at 0% on beat 0, 75% on the last word, and 0% just after it. Raise **Echo return level** in the mixer to hear the repeats. Automate **Echo feedback** to lengthen them. **Echo delay division** measures time in beats and follows tempo changes during playback. For a tonal transition, choose the track’s **Mid frequency** lane and draw an **Exponential ramp** from 300 Hz to 3,000 Hz. Set a positive or negative **Mid gain** to hear the sweep.

Enable **Draw a continuous gesture** to write a whole passage in one drag. Select a quarter-beat grid for a compact curve or choose **Free** for finer movement. Release the pointer to commit the stroke. The points you draw replace points between the first and last drawn beats. Undo restores the previous curve. Compressor lanes show an enable action when the strip or compressor is bypassed.

A stereo WAV includes track level, pan, the A/B mix and master automation after the Studio returns and linked Timeline audio. An isolated Studio track stem carries its own level, pan, inserts, sends and automated returns, with master and performance crossfader bypassed for that track. Saved projects preserve the editable lanes. Standard MIDI export carries the existing track setup and instrument gestures; use stereo WAV or stems for the arrangement mix curves.

### Record a mixer performance

Start **Play arrangement**, then open **Record mixer gestures**. In **Recording mode**, choose **Latch · start when moved** to leave each lane’s existing automation playing until you touch its control. Choose one lane under **Record controls**, or **All moved controls** to capture several faders, pans, sends, returns and supported channel controls in the same pass. Choose **Start mixer capture**, then move the controls in Mixer. **Write · start immediately** starts the selected lane at its manual value immediately, whether you move it or leave it still.

Choose **Finish mixer capture** to review the recorded interval and point count. **Apply mixer take** places the movements into editable arrangement automation. It preserves the previous curve before and after each recorded interval. The manual mix settings stay as they were before the take. **Undo Studio edit** removes the entire applied pass in one step; **Discard mixer take** restores the original mix without applying it. Stopping playback or seeking finishes the take for review. Configure instrument, routing, effect-chain and bypass changes before capture; the take records supported numeric mixer controls.

For a Session performance, stop Studio, open **Capture scene and clip launches** and choose **Arm scene capture**. Launch a scene or clip, then choose **Start mixer capture**. Perform the clip changes and fader movements together. **Finish scene and mixer capture** stops both; **Append captured take** adds the clip performance and its mixer curves after the existing arrangement as one undoable edit. Mixer capture requires the scene capture so both performances share the same beat clock. Discarding the scene take also discards its pending mixer take.

The original 20 channel lane types cover track gain, pan, echo/room send, three-band EQ settings, stereo width, compressor settings, Studio master, crossfader and effect return controls. Additional lanes expose numeric parameters of the track's ordered effects, nested racks, branch controls and eight rack macros. Their identity follows the device when it is reordered. A direct parameter lane overrides a macro mapping for that target. Captured curves play in the arrangement and its audio exports. The recording stores beat positions, so tempo changes preserve their musical timing. Configure routing, mappings, bypass and device structure before capturing a numeric movement.

To record a Session performance, set your clips and mix, stop Studio, then open **Capture scene and clip launches** and choose **Arm scene capture**. Launch a whole scene to begin. Launch more scenes as you play. Each change is recorded on the bar where it sounds. Let a scene run to record its repeats, or launch the same scene again to restart it. Choose **Finish scene capture** or **Stop studio** at the exact ending you want. Review the launch count and duration, then choose **Append captured take**. The take follows the previous arrangement end. In **Arrange**, edit its **Pass length · beats** and repeat counts or move sections. **Undo Studio edit** restores the previous sequence. Save the project to keep the take. Capture includes project tempo changes. Exported MIDI uses a multiple of the original source resolution when a shortened pass needs finer timing. It uses the scene clips and mix you prepared. To record an independent clip performance, arm the same capture and press a track cell’s **Launch** button. Add cells on other tracks, or press **Stop clip** on one row to mute that slot on the next bar. Other tracks continue through the change. **Finish scene capture** trims unheard queued actions. **Append captured take** places each played part on its own editable arrangement lane. A same-cell relaunch restarts that source, and a per-track stop leaves silence until the next launch. The original clips stay in Session. Use **Record mixer gestures** to capture the mix alongside the launches, or edit the resulting curves in **Arrangement mixer automation**.

Choose **Open Studio stage** to see the arrangement’s sounding synth notes and drum hits alongside the notes you play live. Start it using the transport button labeled **Play Studio arrangement**, or open the stage while it is already playing. The field shows sounding pitches and their voice count, and follows track mute and solo. Use **Open field settings → Reduce motion** for steadier visuals. **Exit Studio stage** returns to the mixer or arrangement while the song keeps playing.

In **Mixer**, expand **Channel devices** on a Studio track. Use the 160 Hz low shelf for bass weight, the sweepable mid band to shape the body of the sound, or the 4.8 kHz high shelf for brightness. **Stereo width** at 0% collapses the signal to mono, 100% preserves its width, and 200% expands it. Enable **Compressor** to set threshold, ratio, attack, release and makeup gain. **Bypass** lets you compare processed and unprocessed levels. **Reset devices** removes the track’s settings. The devices run before the track fader in playback, the stereo render and that track’s stem.

### Build a track effects chain

Open **Mixer → Channel devices → Track effects** on a Studio synth, drum or sample track. Choose an **Add effect type** and **Add track effect**. Up to eight devices process the audio in displayed order, after the channel EQ, width and compressor and before its fader. Select a device under **Edit effect**; **Move earlier** and **Move later** change its position. **Bypass this effect** compares one device, and the channel’s **Bypass** compares the complete strip.

- **Resonant filter** offers low-pass, high-pass, band-pass and notch modes, a 20–20,000 Hz frequency control and 0.1–12 Q. A low-pass after saturation removes some generated harmonics; placing it before saturation changes the material being driven.
- **Auto pan / tremolo** moves stereo position or amplitude. Choose sine or triangle, set depth and phase, and either sync its cycle to 0.25–16 song beats or set a free rate of 0.05–12 Hz. Motion follows the song’s tempo curve and position, including a selected-range export.
- **Soft saturation** provides 0–36 dB drive, a dry/wet mix and −24 to +6 dB output. Compare at similar loudness while choosing a drive setting.

The effects apply in live Studio playback, stereo masters, isolated stems and frozen-track playback. A frozen source passes through the track’s current channel chain once, so those effects remain editable. Pad effects are included in the frozen source itself and are not applied twice. Saving a project keeps device order, values and bypass. The same channel processor also serves sample drum pads, Timeline tracks, groups and Echo/Room returns. The [effects workshops](lessons/README.md) cover delay, chorus, room, insert dynamics, parallel racks, macros and variations.

Import mono or stereo samples the current browser can decode. Each asset is limited to 2 MiB and 15 seconds. A project may hold up to 128 assets with an aggregate 4 MiB base64-text budget. Short samples retrigger when their scene loops. Longer samples end at the clip boundary. To reuse an asset, choose it from **Sample pool**. **Record microphone** requests microphone access and records a dry mono take of up to 15 seconds. Monitoring stays off during capture. **Stop + use take** places it in the slot. **Cancel mic take** discards it. In the sample editor, trim the start and end, adjust clip gain, transpose by up to 24 semitones in either direction or reverse the sound. Each clip keeps its own settings while sharing the original asset. Transpose changes playback speed and duration. Factory drum voices use local synthesis. On a drum track, **Sample drum rack** lets you replace up to 16 keys with your recordings, tune and balance each pad, and set choke groups. [Sample drum rack guide](SAMPLE-DRUM-RACK.md)

## Mix a drum track against a melody

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open a populated arrangement, or load a bundled demo into a fresh project. Choose **Arrange → Play arrangement**. Listen for a passage where the melody and kick enter together. Lower the listening volume to a comfortable level before comparing tracks.
2. In **Mixer**, use **Solo** on the drum track briefly to identify its part, then release Solo. Lower its **Level** a little, listen with the melody, and raise it until the beat is clear without masking the tune.
3. Open **Channel devices** on the drum track. Change **Low shelf · 160 Hz** by a few decibels and use **Bypass** to compare at similar loudness. Try **Stereo width** at 0% to hear the track in mono, then return it to 100% or your preferred setting. **Reset devices** restores the track’s neutral processing.
4. Stop Studio. Choose **Export song → One track stem · WAV**, pick the drum **Stem track** and **Render WAV**. Listen for the drum sound you processed. For the full song choose **Stereo mix · WAV**, then **Render WAV**. The stem and mix share a starting position when rendered with the same arrangement and effects tail.

### Route tracks to a group and shared effects

1. In **Studio → Mixer**, expand **Groups and effect returns**, then choose **Add group**. Open **Routing and sends** on two tracks, such as drums and percussion, and set each **Output** to that group. Adjust the group level to move them together while preserving their balance.
2. On a melody track, raise **Echo send** for rhythmic repeats, or **Room send** for shared reverb. The return levels in **Groups and effect returns** control the wet effect in the mix. Play a short note and leave a gap so you can hear the tail.
3. To crossfade parts, choose **A** under **Crossfader assignment** on one track and **B** on another. Move **Performance crossfader** between the sides while they play. Keep a drum track on **Always on** if its beat should continue through the transition.
4. To capture a live fader performance, start **Record WAV**, play the arrangement and move the controls. Use **Finish WAV** after the tail. For an offline mix at the current mixer settings choose **Export song → Stereo mix · WAV → Render WAV**.

## Conduct the tempo and meter

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

In **Studio → Arrange**, **Conductor** lists tempo and meter markers by their bar and beat. A tempo marker sets the BPM from its position onward. A meter marker starts a new bar and defines its beat count and unit. For example, 6/8 has six eighth-note beats per bar. A change in the middle of a bar starts a new numbered bar at that position. **Quarter-note position** always counts from zero at the beginning of the song.

1. Stop Studio. To slow the second bar of a 4/4 song, choose **New tempo marker**, enter position 4 and 96 BPM, then **Add tempo marker**.
2. To switch to 3/4 at that same point, choose **Meter markers → New meter marker**, enter position 4, choose 3 beats per bar and a 1/4 beat unit, then **Add meter marker**. Read the updated bar labels next to each arrangement section.
3. Select an existing marker to change its values, then choose **Apply tempo marker** or **Apply meter marker**. A marker at position zero establishes the opening value. **Remove tempo marker** and **Remove meter marker** remove individual changes. **Reset conductor → Confirm reset** restores the project BPM and 4/4. **Undo Studio edit** restores the previous state.
4. Play the arrangement from its beginning or use **Play from section** on a row to start there. Arrange and its audio and MIDI exports follow the conductor. Session launches and the phrase looper use the project BPM. Timeline audio follows its own tempo map.

## Record a take on the audio Timeline

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open **Timeline** for a long performance such as a vocal, guitar line or live synth part. **Performance** plays the current instrument, **Studio** arranges repeating clips, and **Timeline** places recorded audio along a beat ruler. Keep short one-shot or looping samples in Studio. Use a timeline take when you want to choose different performances for different sections of a song.

1. Select an existing audio track, or start in an empty timeline to create the first track with your recording. Place the cursor where the take should begin. Choose **Microphone / line input** under **Recording source**. Use **Enable input**, grant the browser permission and select the microphone or audio interface under **Audio input device**. Sing or play and check the meter before recording. The app keeps live input out of the speakers.
2. For a synth part, start audio, select **Instrument output** and choose **Enable input**. Play a few notes to set the patch and level. This source captures the synth with its effects while other timeline tracks can play as a backing take.
3. For a touchscreen synth take, open **Play along on the virtual keyboard**. Select **Record take**, perform, then choose **Finish take**. Choose **Audition take** to check the source. Record a second pass on the same track when you want performances to compare.
4. To bring in an existing recording, select the track and choose **Import audio**. Finishing a take releases the input. To disarm without recording, choose **Release input**. If a take was interrupted, choose **Recover interrupted takes**, review the entry, then use **Place at cursor**. Recovery can restore blocks already written before interruption. While another timeline part plays, **Input offset (ms)** moves a microphone take earlier by the measured interface delay, from 0 to 500 ms.

Long takes use browser audio storage. For existing WAVs, use mono or stereo 16-, 24- or 32-bit PCM, or 32-bit float at 8–192 kHz. Large files stream from WAV. Other browser-decodable audio formats may be imported up to two minutes and 20 MiB. A WAV source can be up to two hours or 512 MiB, whichever limit it reaches first. The timeline holds up to 64 tracks, 64 takes per track and 128 audio assets with a total budget of 1.75 GiB. Available browser storage can be smaller. Expand **Project audio & storage** on Timeline to inspect the app’s storage estimate and download a source with **Download original WAV**. Browsers that support it also offer **Request persistent storage**. Export a project bundle to keep an independent copy of the audio.

### Measure your interface delay with a cable

1. Stop Timeline playback, output recording and native plugin monitoring. Connect a spare **line output** on your audio interface to a separate **line input**. Turn down the output and turn off interface direct monitoring, software monitoring and any mixer loopback. Use the interface’s line-level connections.
2. Select **Microphone / line input**. If the device names are hidden, choose **Enable input**, grant microphone access, then **Release input**. Under **Audio input device**, select the named interface. Open **Calibrate hardware recording delay**.
3. Choose or refresh outputs, select the named interface under **Calibration playback output** and click **Activate playback output**. This routes playback to that physical device until you change it. Select the numbered input and output channels that match the cable. The first two playback channels appear as left and right. Standalone HTTPS or localhost browsers that expose output selection support this workflow.
4. Click **Measure cable round trip**. Three short pulses run through the Timeline master and the cable. A successful reading shows the delay in samples and milliseconds and saves it in this browser. If the return is missing, check the cable and interface gain. If it clips, lower the gain. If two paths appear, disable direct monitoring and digital loopback. You can cancel during a measurement.
5. Reconnect your instrument, keep the same interface and buffer settings, then enable the input. With **Use measured delay for overdubs on this device pair** checked, record while Timeline plays. A 480-sample delay at 48 kHz shifts a new overdub 10 ms earlier. Stopped takes start at the cursor. Imported clips and internal instrument prints keep their original timing.
6. On a later visit, select the same named input and activate the same output to recall the measurement. Remeasure after changing the interface, channel path or driver buffer. Measurements are specific to the sample rate. Clear the checkbox for manual **Input offset (ms)** or to use direct multichannel capture on a browser that exposes it. To restore the usual output, choose **System default** and **Activate playback output**.

### Replace one passage with punch recording

1. Select the Timeline audio track you want to repair. Click the ruler or use the playhead control to set a lead-in before the passage.
2. Expand **Punch recording** under the take recorder. Enter **Punch-in beat** and **Punch-out beat**, then **Enable punch range**. Beat 0 is the start of the Timeline. At 120 BPM, beats 2 to 6 select two seconds. The striped band on the ruler shows the saved range.
3. Choose **Enable input**. To hear your backing, start Timeline playback from your lead-in. Choose **Record take** before punch-in and play through the passage. A stopped Timeline also works, using the playhead as the recording start. If you start inside the range, the replacement begins at that position.
4. At punch-out the recorder saves the new take. The existing comp on either side stays in place. Use **Export timeline WAV** to hear the full edit. Under **Project audio & storage**, **Download original WAV** retrieves an individual take.
5. Choose **Turn off punch** to resume ordinary recording. Multiple armed inputs share the same sample boundaries. The portable project carries the range and all original takes.

### Record several inputs together

1. Connect one multichannel interface to the computer. In **Timeline → Take recorder**, select **Microphone / line input**, choose the device and **Enable input**. Check the number of input channels the browser actually delivers. A mono input records one take. A browser exposing only a downmixed stereo signal offers the ordinary stereo take.
2. For one lane per independent microphone choose **Recording layout → Separate mono tracks**. For stereo instruments, choose **Stereo pairs** when at least three channels are available. Inputs 1–2 form one pair and 3–4 the next. An odd final input can record in mono. Up to eight channels from the selected device can be armed.
3. Arm the inputs you need. Choose **New track** or a different existing Timeline destination for each. Place the cursor, choose **Record take** once, and finish with **Finish take**. The group shares a start sample and length. **Undo timeline edit** removes the whole placement and **Redo timeline edit** restores it.
4. If disk storage is interrupted, choose **Retry save**, or retain the disk-backed portion and choose **Recover interrupted takes → Place aligned tracks at cursor**. A recovered group goes onto new tracks together. Choose **Save project** to preserve the placement in the named session, or export a project bundle to carry all its WAV sources. **Discard recording** during a grouped take removes the new capture after confirmation.

## Import aligned WAV stems or separate one recording

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Timeline**. Move the playhead to the destination, or choose **Return to timeline start** for beat zero. Stop playback before importing.
2. Open **Import aligned WAV stems**. Choose two to eight mono or stereo WAVs together in **Choose aligned WAV stems**. Export every file over the same range at the same sample rate, including its leading silence. For example, select `01 Drums.wav`, `02 Bass.wav`, `03 Other.wav` and `04 Vocals.wav` from the same separation job. The lanes take their names from the WAVs and share the cursor position. The waveform and audible onset can differ between tracks.
3. Choose **Play timeline** and use **Solo track** on individual lanes to hear each instrument. Use **Undo timeline edit** to remove the group or **Redo timeline edit** to restore it. **Export project bundle** keeps the audio with your edits. Importing can be cancelled. If a WAV has a different length or sample rate, export that file again using the same settings and select the group once more.
4. For a single finished song, open **Separate one recording on your computer**, download the desktop package and its **stem separation guide**, and follow the one-time model setup. In the extracted folder, run `python native/separate_stems.py`, choose the source WAV, and save to a new folder. Separation runs locally. The four estimates can contain bleed, particularly when instruments overlap. Use headphones and compare the original recording before making mix decisions.

## Assemble a comp and align its timing

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

A take is a recorded performance. A comp is the sequence of take ranges heard on a track. To use the first verse from take one and the second verse from take two, select the first take lane, set the first verse’s start and end beats, then choose **Use take in range**. Repeat for the second verse with take two. Listen across the join. The original takes remain available for another choice. The renderer uses short fades at section boundaries or crossfades where both recordings have usable material.

To download a sample from one take, select its **Take lane** and drag across its waveform. For precise edges enter **Range start beat** and **Range end beat**. Choose **Save selection as new WAV**. Warp markers locate the range in the source recording. Each edge snaps to the nearest sample frame. The file includes the first frame and stops just before the ending frame. It keeps those frames at their recorded speed, sample rate, channel layout and bit depth. It excludes clip fades, automation and mixer processing. The filename includes the first and ending frame positions, and you can import it as a new sample. The original take and comp stay available.

**Split at cursor** divides a selected section. **Apply section** updates its settings. **Remove section** leaves the corresponding space in the comp. Drag a take lane to select a range against the chosen grid, or enter exact session beats in **Range start beat** and **Range end beat**. Beat zero is the start of bar one. **Session & track settings** lets you move a selected take with **Take start beat** and **Move take**. Use **Undo** to restore the earlier edit.

A warp marker pairs one instant in a source recording with a beat relative to that take. In **Warp markers**, enter the source time in seconds and the beat where its attack should land. Choose **Add warp marker**. Source seconds and take-relative beats must both increase from one marker to the next. To adjust a marker, select it, change its values and choose **Apply warp marker**. Listen to the attacks on either side of the anchor.

**Tempo map** changes the time between timeline beats. Choose **New tempo point**, enter **Tempo beat** and **Tempo BPM**, then choose **Add tempo point**. Use this when all Timeline tracks change tempo. Use a take’s warp markers when only a particular performance needs timing corrections. Warp changes use pitch-preserving time stretching. Listen closely at sustained vowels or fast transients after large changes.

### Comp a performance across linked microphones

For two drum overheads, import both microphones from each performance onto two Timeline tracks. Keep the takes at the same timeline position they occupied during recording. A multichannel interface can also record straight to those two existing tracks with **Separate mono tracks**. Each simultaneous recording retains its pass identity.

1. Select the first microphone in **Timeline track**, open **Linked comping**, name the group and check the other microphone. Choose **Link selected tracks**. The first member provides the phase reference when paired takes share the same warp timing.
2. With simultaneous Timeline recordings, select a **Take lane** and check the partners listed under **Linked comping**. For separately imported WAVs, choose one **Take for** each microphone, enter a **Performance name**, and choose **Save take pairing**. Repeat for the other performances. Distinct track names make partner selection easier.
3. Select a take from the desired performance. Drag over its waveform or type **Range start beat** and **Range end beat**. Choose **Use take in range**. For example, a range from 4 to 8 selects the second bar of a 4/4 song on every group member. The same beats remain selected when you switch between linked tracks.
4. **Split at cursor** cuts the sounding sections on all members at the same beat. **Apply section** and **Remove section** operate across matching section boundaries. If a take is missing or too short, the edit identifies the affected track. Pair a complete performance or shorten the selected range. **Undo timeline edit** restores the entire group in one action.
5. Listen to the stereo result or choose **Selected audio track → Export timeline WAV** for each microphone stem. **Export project bundle** keeps the group, its explicit pairings and all original WAVs together. **Remove pairing** or **Unlink tracks** keeps the audible comp as edited.

Linked comping cuts each member at the same session position and keeps its original playback offset. Align separately recorded takes first. Warp and move controls still edit the selected take. Equally aligned warp maps on a paired performance share their first microphone’s grain timing for phase-coherent playback and stems.

## Choose an export and back up the session

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

| Deliverable | When to choose it |
| --- | --- |
| **Record WAV / Finish WAV** | Record the live stereo master, including effects. Let the last delay or reverb finish before ending the take. The default is 16-bit PCM at the active device rate. Under **Project → Live WAV recording settings**, choose 24-bit PCM for mixing or 32-bit float for further processing. Each take retains up to eight minutes or 112 MiB, whichever comes first. The settings show the limit for the selected precision. The recording window reads the file header and displays its channels, sample rate, bit depth and duration. The metronome and preset preview stay in the monitor. Press Play in the recording window to hear the file. Choose **Download WAV** to save a copy or **Share WAV** on a supported device. **Project → Last WAV** reopens the latest WAV produced in this browser when storage is available. |
| **Export MIDI** | Move the instrument phrase into a DAW. The file holds one pass, notes, expression, automation and releases beyond the loop marker. Assign instruments in the receiving application. |
| **Export timeline WAV** | Under **Export timeline audio**, choose **Stereo timeline mix**, or select a track and choose **Selected audio track** for its aligned stem. Repeat for the other tracks and place the WAVs at the same start in the receiving DAW. |
| **Project / Export project bundle** | Back up the editable session and all its audio in one portable `.chromaforge` file. **Export JSON** also carries small Timeline recordings in files up to 16 MiB. For projects with sample instruments and no Timeline recordings, the JSON can hold up to 64 MiB including their audio. |

Timeline WAVs are stereo at 44.1 kHz. Timeline stereo pan folds an input toward the selected side. For a center-unity balance, use **Constant-power balance** on a track to adjust left and right independently. The stereo mix defaults to 16-bit PCM. Choose 24-bit PCM for delivery to a mixing engineer, or 32-bit float to preserve the raw sum, including values above full scale for later gain adjustment. Integer mixes use a protective soft knee near full scale. An individual track stem uses 32-bit float and follows its track gain and pan. It includes the track even when muted or excluded by another solo. Exports cover the timeline length, including silence between sections. Set **Session length in beats** and choose **Set length** if you want the file to end shortly after the last section. You can cancel a render before downloading.

### Render Studio audio for a DAW

For a song with both Studio scenes and Timeline recordings, **Play arrangement** starts both at bar one. Studio scenes follow the arrangement conductor and the audio tracks follow their Timeline tempo map. **Export song** combines both, using the longer duration plus the selected effects tail. Choose Timeline’s own export for longer audio-only material.

In Studio’s **Export song** panel, choose **Stereo mix · WAV** for the complete master, **All track stems · ZIP** for a set of aligned stems, or **One track stem · WAV** for a single part. Choose **Render WAV** for a mix or single stem, or **Render stems** for the ZIP. The master is stereo at 44.1 kHz and follows the mixer. Use 16-bit PCM for everyday playback, 24-bit PCM to work with the mix in another editor, or 32-bit float for further signal processing. All three Studio masters include the master effects and protection. Stems are stereo 32-bit float at the same rate, follow their track’s gain and pan, and bypass mute/solo and master limiting so they can be remixed. Import all stems at the same starting time in your DAW.

To hear a passage in context, open **Export song**, choose **Selected beats** in **Render range** and enter the start and exclusive end in quarter notes from zero. Choose **Loop selected mix** to render and repeat up to two minutes of the linked Studio and Timeline mix. **Seek to beat** and **Seek audition** move within the rendered passage. Playback preserves the conductor and sound already in progress at the start. The preview has 1.5 ms edge fades and runs through the listening output independently of live Studio, outgoing MIDI clock and Record WAV. **Stop loop audition**, editing the mix or range, closing Export song, and Panic all end the preview. Render a WAV or stems with the same range for a file.

Choose 0, 2, 4, 8 or 12 seconds of effects tail. Studio renders up to 20 minutes including the tail. A complete stem ZIP has a 1 GiB audio budget. Export tracks individually for a larger set. Leave the tab open during rendering. You can cancel without downloading a partial audio file. Choose **Arrangement notes · MIDI**, then **Export arrangement MIDI**, to write the tempo and meter changes, scene order and repeats, section markers, per-track pan and level, synth gestures, automation, and drum hits on GM channel 10. Muted or excluded solo tracks follow the mix. Sample clips appear as named cue markers in a file with MIDI instruments. Choose WAV or stems for an all-audio song. Long MIDI exports are bounded at 250,000 expanded events and 16 MiB.

**Save project** writes a named session to the current browser profile and origin. Edits also create a recovery draft after about one second idle or at intervals of about six seconds while editing continuously. An abrupt shutdown can lose changes since the last completed checkpoint. If IndexedDB is unavailable, a smaller backup of up to 1 MiB may fit in local storage. If work is interrupted, open **Project** and choose **Restore draft**. Save the project when you want those changes in the named session. Choose **Discard draft** to remove a recovery copy you no longer need.

To carry a session to another device, choose **Export project bundle**. Keep the resulting `.chromaforge` file, then choose **Import project bundle** in the destination browser. The bundle holds the editable project and its audio, up to 2 GiB per package. **Export JSON** also includes small Timeline recordings when the complete transfer fits 16 MiB. A project with sample instruments and no Timeline recordings can fill up to 64 MiB. Use the bundle for larger transfers. Export a portable copy before clearing site data, changing the localhost port or switching browser profiles. Earlier project versions open with defaults for newer features. Live output WAV downloads and learning progress are separate from the session.

MIDI export uses SMF 1 at 960 ticks per quarter. Its conductor track marks the nominal loop start and end. Notes, bend range, CC1 modulation, CC64 sustain and channel/polyphonic pressure use independent channels per layer and source. Overlapping unisons can need extra channels. The exporter allocates 14 melodic channels per port, leaving channel 10 available for percussion and channel 16 for automation. Multi-port files need a DAW that respects port metadata or manual routing.

Global automation is on channel 16, port 0. Map the following CC numbers to the corresponding destinations in the receiving instrument.

| Destination | CC |
| --- | --- |
| Heat, Motion, Space, Edge | 16, 17, 18, 19 |
| Cutoff, resonance, detune, oscillator mix | 74, 71, 85, 20 |
| Drive, chorus, delay, reverb | 21, 93, 94, 91 |
| LFO depth, volume, sub, noise, filter envelope amount, glide | 77, 7, 22, 23, 24, 5 |

## Working alongside a desktop DAW

Use CHROMAFORGE for synthesis, phrase editing, clip launching, multitrack recording, comping, and warp or tempo-map edits. Use the desktop companion to print an installed VST3 instrument or effect, or an Audio Unit on macOS. Move the stereo mix, aligned stems and MIDI to Live to continue in a native Live Set or with Max for Live devices. [Ableton Live manual](https://www.ableton.com/en/manual/welcome-to-live/)

## Listen before downloading a WAV

Under **Project → When a WAV is ready**, choose **Preview before downloading**. Finish a live take or render a single WAV in Studio or Timeline. Press Play in the recording window to listen, then choose **Download WAV** when you want the file. The preference carries across tabs and reloads in this browser. Choose **Download automatically** to start a download whenever a WAV is ready.

## Keep music made in a private window

**Project → Last WAV** retrieves the most recently stored export after a reload in the same browser session. In a private window, choose **Download WAV** and **Export project bundle** before closing the private session. When storage is denied or full, the WAV receipt still offers the file, and **Diagnostics → Last WAV recovery** describes the storage error.

## Insert, duplicate and delete song time

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

To hear the difference on an existing song, open **Demos → Tidal Thread → Open in Studio**. Stop playback, choose **Studio → Arrange** and find **Song time** in the song clip editor. Beat 0 is the first downbeat. In 4/4 the second bar starts at beat 4.

1. **Make a one-bar break.** Set **Song range start beat** to **4** and **Song range end beat** to **8**. Choose **Insert silence**. The later notes, recordings, locators and mix moves shift together. The source recording resumes at the sample where the break began. Existing synth releases and effects can ring into the gap.
2. **Try a longer chorus.** Choose **Undo song time edit**. With 4–8 still selected, choose **Duplicate time**. The repeat begins at beat 8. A recording that starts before the selection contributes just the selected passage.
3. **Shorten a turnaround.** Undo again. Select beats **6.5–7.5** and choose **Delete time**. The material that started at 7.5 now starts at 6.5. **Undo song time edit** brings back the whole passage in both workspaces with one action.
4. **Check your edit.** Choose **Previous edit** or **Next edit** to visit a clip edge or locator. Place the cursor before the join, play the arrangement and listen through it. Use **Export song → Render WAV** for the mix. Choose **Project → Export project bundle** to carry the editable arrangement and source recordings.

Drag across the numbered ruler to select a range with a pointer or use the two beat fields for precise keyboard edits. The end beat is the start of the following passage. Source clips remain available for reuse. Changes to the recording and the Studio part take effect together. If an edit would exceed a project limit, the editor explains the limit and leaves the song intact. A reference video runs on its existing picture timeline.

Open **Learn → Make room for a chorus** to practice these commands with live feedback.

## Copy, cut and paste a passage

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

In **Studio → Arrange → Song time**, you can reuse a passage on all tracks at a different place in the song.

1. Stop playback and drag across the beat ruler or enter the range. For example, **0–4** selects the first bar in 4/4. Choose **Copy time** to keep the original, or **Cut time** to lift it and move the following music earlier.
2. Tap the ruler at the insertion point, or enter a **Song cursor beat** and press Enter. A cursor at beat **8** will insert your four beats at 8–12. You can also paste at the end of the song.
3. Choose **Paste time at cursor**. The following music moves later by the length of the passage. The pasted range becomes selected and the cursor moves to its end. Paste again to add another repeat. **Undo song time edit** reverses one cut or paste across MIDI and recorded audio together.
4. While the ruler itself has keyboard focus, press **Ctrl+C**, **Ctrl+X** or **Ctrl+V** for the same commands (**⌘** on Mac). Arrow keys move the cursor and Shift+arrows select time. These shortcuts affect the current song clipboard. Text fields keep their usual editing shortcuts.

The clipboard stays with this open project while you move between Studio, Timeline and other views. Loading another project or song, or reloading the app, clears it. Saving exports the passages already placed on the ruler. Open **Learn → Reuse a passage anywhere** for a guided exercise.

### Take a passage to another song

1. Open **Studio → Arrange → Song time**, select the beats and choose **Copy time**.
2. Expand **Exchange a passage between projects** and choose **Download passage**. The ZIP contains the Studio clips, their playable sounds and sampled drum pads, plus the original WAVs used by the selected Timeline takes.
3. In the destination project, open the same panel, select **Open passage file** and choose the ZIP. Set **Song cursor beat**, then choose **Paste time at cursor**. Imported parts appear on their own tracks with their names and mix settings. Pasting the same open passage again reuses those tracks. Existing music moves forward across both workspaces.
4. Play the result. **Undo song time edit** removes the inserted passage from both views, and **Redo song time edit** restores it. Save the destination project to keep it. Each browser tab has its own clipboard.

The passage carries source instruments and ordinary channel effects. External MIDI outputs and local native plug-ins can be assigned on the new tracks. To carry a particular external sound, record it to a Timeline take before copying. A full recording travels with each referenced take so the new project can edit its source offsets.

**Try a later climax.** Open a fresh copy of the Tidal Thread demo. Cut beats **16–24** (Crest), set the cursor to **32** in the shortened song, and paste. Crossing now leads into Crest. In **Studio conductor**, add a **106 BPM** tempo marker at beat **40**. Add a **118 BPM** marker at **32** with **Ramp end BPM** set to **106**. Finally, add a **106 BPM** marker at **24** with **Ramp end BPM** set to **118**. Play from beat 24 to hear Crossing accelerate into Crest and then settle into Safe harbour.

## Consolidate a song range into audio clips

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. In **Studio → Arrange → Song clip editor → Song time**, select beats **0–8** for two bars in 4/4. Expand **Consolidate selected tracks**.
2. Check the drum, synth or recorded audio tracks you want. Choose **Consolidate range to clips**. Each Timeline lane gets a separate stereo 32-bit float WAV covering the same beats, including any rests.
3. Choose **Preview clip** to listen or **Download WAV** beside the track you want. The new lanes start muted. Open **Timeline** to trim, warp or unmute a clip. **Undo timeline edit** removes the entire batch.
4. Use **Project → Export project bundle** to keep the editable sources and all the audio together.

## Join instrument regions as editable MIDI

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. In **Studio → Arrange → Song time**, choose a passage of up to **32 beats**. Enable only melodic instrument tracks in **Consolidate selected tracks**.
2. Choose **Join as editable MIDI**. The range on each chosen track becomes one region. Original sources stay available in Session.
3. Expand **Source notes**, choose a note, change **Note number** or **Note duration**, and choose **Apply note edit**. **Undo Studio edit** reverses the note edit first, then the join.
4. If the range cuts through a held note or pedal, move its edges between notes. Use **Consolidate range to clips** for a passage with loop-crossing notes, linked performance clips, variable notes or patch automation.

## Shape the volume of a recording

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open **Timeline** and select a recorded comp section. Expand **Clip volume envelope**. A point specifies a time in the original audio file and a volume. For example, to fade the start of a two-second recording:

1. Choose **New point**, enter the visible source start in **Volume source seconds**, enter **0** in **Clip volume (%)**, select **Linear**, and choose **Add volume point**.
2. Choose **New point** again. Enter a time 0.5 seconds later and a volume of **100**, then choose **Add volume point**. Play the section to hear the fade.
3. To keep one volume until the next point, use **Hold**. Select a point to change its time, level or curve. Track gain still controls the level of the whole track.
4. Export a Timeline mix or stem to hear the edit in the file. Moving the section, splitting it or changing its warp anchors keeps each volume change attached to the same moment in the recording.

To change several clips at once, open **Timeline → Edit multiple clips**. Select clips on one track, then choose another track to extend the selection. Under **Change selected clips**, use **Scale existing levels** to keep each envelope shape, **Set a constant level** for one fixed gain, or **Replace with edge fades** to fade the selected clips in and out. One Timeline Undo restores every selected envelope.

## Audition an individual Timeline take

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Timeline** and select a **Take lane**. Enter a beat inside that recording in **Cursor beat** and choose **Seek**. The audition panel shows the source filename, its position in the original file, and the time from the take's first source frame.
2. Choose **Audition take from cursor** to hear up to three seconds at the original recording speed. **Stop take preview** or Escape ends it early. A muted track or a different take in the comp can still be auditioned.
3. Enable **Scrub take lanes** to listen with a mouse, pen or touch. Press inside a take waveform, drag to hear another position, and release to stop. Switch off **Scrub take lanes** to select a passage for the comp again. **Play timeline** plays the edited arrangement, including its warps, clip envelopes, panning and mute settings.

## Reverse, normalize or fade part of a take

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. In **Timeline**, import a WAV and select its track and take. Enter **Range start beat** and **Range end beat** inside the recording. To hear a particular attack, enable **Scrub take lanes** and hold the waveform there.
2. Open **Process selected audio** and choose an operation. **Reverse** turns a cymbal tail into a swell. **Peak normalize** sets the loudest selected sample to your chosen dBFS target while preserving the balance of the two channels. **Remove DC offset** removes the mean of each channel. Fades run across the selected range.
3. Choose **Apply to a copy**. CHROMAFORGE selects the new take and keeps the original in the take lanes. Undo restores the previous edit in one step. **Save selection as new WAV** downloads the selected source passage. **Export timeline WAV** renders the arranged performance with its mix.
4. Save a project bundle to carry both versions to another browser. Open **Learn → Reverse part of a recording** for guided practice.

## Shape a track with the parametric EQ

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Studio → Mixer**, expand **Channel devices** on the track, then open **Parametric EQ** and choose **Add EQ band**. A new bell starts flat at 1 kHz.
2. For a bass track, try a bell at **80 Hz**, **+3 dB**, and **Q 1**. Drag the sliders during playback or enter an exact number and press Enter. Lower gain to cut that frequency. Higher Q narrows the affected range.
3. Add another band and select **High-pass** to cut low rumble, **Shelf** types to tilt the lows or highs, or **Notch** to remove a narrow tone. **Edit band** selects any of the eight slots. **Bypass band** lets you hear one band's contribution. The response graph and its frequency readouts show the combined filter response.
4. Master and track WAVs include the active bands. After freezing, the EQ remains adjustable while the cached instrumental performance plays. Project files and portable passages retain the band settings. Choose **Remove selected band** to discard one band.

## Move a recording between speakers

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Timeline**, select a comp section, and expand **Clip pan envelope**. Start with track pan centered. For a two-second clip, set **Pan source seconds** to **0**, **Clip pan (%)** to **−100** and **Pan curve to next point** to **Linear**. Choose **Add pan point**.
2. Choose **New pan point**, enter **1.5** seconds and **100%**, and add it. Play the Timeline to hear the sound travel from left to right. Select the first point and apply **Hold** for an instant change at 1.5 seconds instead.
3. **Reset clip pan** returns the clip to its track position. **Undo timeline edit** restores the sweep. Moving, warping and trimming keep points attached to the original recording. Timeline mix and isolated track WAVs both include the pan. Choose **Export project bundle** in **Project** to move the recording and its automation together.

## Transfer a WAV and its collection tags

1. Open **Project → Recordings**. Choose **Collections for** beside your WAV, check a group, then choose **Done with collections**.
2. Choose **Back up** beside the take. Copy the downloaded **.chromatake** file to your other device.
3. In the other browser, go to **Project → Recordings → Move a recording to another browser → Import recording backup**. Open the restored WAV and choose **Download WAV** to save an audio file for another player.
4. The backup carries the original audio, filename, project, timestamp and collection assignments. Importing the same backup twice reuses the verified take and keeps any local rename. For WAVs larger than 256 MiB, use **Download WAV** in the recording window.

## Collect sounds and demos for a set

In **Browse presets**, find a sound and choose its **Collections for** button. Enter **Opening set** in **New collection name** and choose **Create and add item**. Open **Demos**, find **Tidal Thread**, choose its collections button and check **Opening set**.

In **Project → Recordings**, assign a take using its **Collections for** button. Use **Filter by collection** in any of the three browsers. Search for a collection name together with a preset name, demo title or take name to narrow the list. In **Collections → Manage collection** you can rename or remove a collection. Clearing an item's checkbox removes its membership.

Under **Collections → Transfer collections**, export the group names and memberships, or import them in another browser. Move your personal patches separately with **Preset bank backup** so those memberships point to the same sounds.

## Arrange MIDI clips and audio on one ruler

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

In **Studio → Arrange**, open the **Song clip editor**. Each lane is an instrument, drum part, sample, or audio track. The horizontal ruler counts quarter-note beats from zero. The white playhead follows what you hear. Press **Fit song** to see all placed material.

1. Set **Song cursor beat** to **0** and press Enter. Choose **New blank MIDI clip** and **Place clip at cursor**. Under **Source notes**, enter **60** for middle C, **0** for the note start, **1** for duration and **100** for velocity. Press **Add source note**. Choose **New note** to add another pitch.
2. Set the cursor to **4**. Choose **Import audio at cursor** and pick a WAV. Its waveform appears below the note lane. Press **Play from cursor** to hear the recording. Set the cursor to **0** and play again to hear both parts in sequence.
3. Click a region on its lane or choose it in **Selected song region**. Drag it to move, or enter an exact **Region start beat** and **Region length** and choose **Apply region edit**. The placement grid controls pointer snapping. MIDI sources loop if you extend them past their source length. Audio moves keep the timing of the underlying recording across tempo changes.
4. Use **Duplicate after region** for a second pass. To split a region, place the cursor between its ends and choose **Split region at cursor**. **Source offset** lets a MIDI region begin partway into its clip. Edits under **Source notes** affect every region using that source. To give a duplicate its own melody or drum fill, select it and choose **Make source independent** before editing. Changing placement gives one instrument lane its own arrangement. **Follow scene chain again** reconnects it to the original scene order.
5. To cue a chorus or a drop, put the cursor on its first beat and open **Song locators**. Enter a name and choose **Add locator**. Later, choose the saved name, **Go to locator**, and **Play from cursor**. Locators travel with the project and the exported arrangement MIDI file.
6. Choose **Stop studio**, open **Export song**, choose **Stereo mix · WAV**, and press **Render WAV**. **Download WAV** keeps the mix. Use **Project → Export project bundle** to reopen the editable song and source recordings on another device.

Use **Undo Studio edit** for MIDI placement and source edits. **Undo audio edit** restores a recorded region’s previous position, trim or split. Overlapping regions on a single lane are rejected. Put simultaneous audio on separate tracks. For additional takes, warp markers and microphone recording, open **Timeline**. For a replayable version of this walkthrough, search Learn for **Arrange MIDI and audio together**.

## Print a desktop plug-in to a WAV

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Timeline → Native plug-in print** to download the desktop package. Extract it. Follow the commands for your operating system in **docs/NATIVE-PLUGINS.md** in the package.
2. Launch the companion with an installed instrument or effect and open its local session link. To use a project from the hosted studio, export its project bundle and import that bundle in the local studio.
3. For an instrument, select a working phrase or a MIDI file. For an effect, select a project recording or a WAV from disk. Expand **Plug-in parameters** to find a control. Set **Tail** to leave room for the instrument or reverb to decay.
4. Choose **Render plug-in WAV**. Choose **Open printed WAV** to hear the rendered file and **Download WAV** to keep it. **Place print at cursor** puts the audio on a new track. The printed track and its exposed parameter settings travel with the project bundle.
5. To revisit your settings, launch the same plug-in, open the project and choose **Recall settings from a print**. The printed WAV plays on other devices even when the plug-in is unavailable.

## Hear desktop effects on several Studio tracks

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Start the **desktop companion** from the extracted package’s **native** folder. Choose an installed **effect** under **Instrument or effect**, add any serial inserts and choose **Open studio**. Keep the companion open. A project from the hosted studio can travel here with **Project → Export project bundle**.
2. Add two internal Studio tracks. Try drums and keys. Stop Studio playback and open **Studio → Mixer → Live track effects**. Under **Tracks to monitor**, check both parts. You can select up to four. Each gets its own copy of the desktop effect chain. Unfreeze a frozen or printed part first. An external MIDI track sends note messages to other equipment and has no internal audio for the effect.
3. Select **Responsive · 512 frames** under **Monitoring buffer**, then **Start live track monitoring**. Play the song. Under **Effect channel**, choose drums. Pick a **Live parameter**, enter its **Live parameter percent** and press Enter. Set a different amount on the keys. These percentages are positions of vendor controls. For example, a 50% control position can represent a different physical value on each plug-in. Use **Bypass channel effect** to compare a single part against its original sound.
4. To keep the live result, choose **Record WAV**, play the passage, allow the effects to decay and choose **Finish WAV → Download WAV**. Project saves remember the assignments, control positions and bypass choices. On reopening, select the same installed chain and start monitoring again. A collaborator can hear your recorded WAV with a regular player.
5. To include the effect in offline masters or stems, stop monitoring, select the synth, drums or sample track in **Studio → Arrange → Song clip editor → Native track insert**, choose **Use live channel settings**, then **Print native insert** (or **Replace printed insert**). The recall button appears when the companion matches the saved effect chain. Repeat for each desired track and save a portable project bundle. **Render WAV** uses active prints for offline playback of the arrangement. In **Studio → Export song**, **Desktop effects in this export** lists any selected track whose live effect differs from its offline print. Open the print controls for that track, or use **Record live mix** while monitoring and perform the song. **Finish live mix → Download WAV** saves your take.
6. **Aligned monitoring delay** shows the time added to keep the mix together. For the chosen channel, open **Channel measurements**. If **Missed blocks** rises, stop monitoring and try **Balanced** or **Roomy**. **Stop live track monitoring** restores the usual mix. After an audio interruption, resume audio and start monitoring again.

## Borrow the timing of a drum recording

1. In Perform, open **Phrase editor → Groove pool → Extract a groove from a drum WAV**. Choose a short percussive loop. A recording with distinct kicks, snares or handclaps works well.
2. Enter its original BPM. Use **First detected attack** for a file with silence before the downbeat, or **Beginning of file** for a loop already trimmed to the bar. Choose eighths or sixteenths and a cycle of one, two or four beats in the fields above.
3. Choose **Extract audio groove**. Each filled step represents the average timing and relative accent of the attacks at that position. Missing steps leave notes unchanged.
4. Select the target notes, preview the timing and velocity amounts, and audition the groove. **Apply groove** makes an undoable edit. Save the project to keep the extracted groove.

## Score a reference video

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

1. Open **Timeline → Reference video** and choose a local movie your browser can play. The picture starts at beat one. Set its frame rate to the rate used in the edit. On a variable-frame-rate source, navigation uses the selected time grid.
2. Import or record an audio take. **Play timeline** plays the score with the picture muted. Use **Go to frame** or **Previous frame** and **Next frame** to cue a hit. Beat positions follow the timeline tempo map.
3. Save the project and keep the movie beside it. Reopen **Reference video** and choose the original movie to relink. The project stores a reference to the picture. Audio takes travel inside the project bundle.
4. To deliver a movie, export your WAV from the start of the project. In the downloaded desktop package, install Python 3 and FFmpeg, then run the command below with your filenames. The new Matroska movie keeps the original encoded video and replaces its soundtrack with your score. Short scores are padded with silence.

```
python scripts/score-picture.py "Reference.webm" "My score.wav" "Finished movie.mkv"
```

### Freeze an arrangement track

1. Open **Studio → Arrange** and select a region on the instrument, drum or sample lane. Expand **Track freeze** and choose **Freeze track**. After rendering, the panel shows **Frozen**.
2. Play the arrangement. The cached source runs through the current channel inserts, fader, pan and master. New caches preserve the source’s mono or stereo layout so freezing keeps the same input level to the effects. You can still mute or solo the track. Session clip launches use the editable instrument.
3. After changing its notes, timing or sound, the arrangement plays the updated source. Choose **Refresh freeze** to cache that version. **Unfreeze track** removes the cache reference. Undo and redo work for both operations.
4. Use **Project → Export project bundle** to preserve the source instrument, regions and cached WAV on another computer.

Freezing accepts direct-output tracks up to 108 seconds plus a 12-second effects tail. A project can hold 96 MiB of cached audio. For tracks with hardware MIDI, groups, crossfader assignments, sends, or a tail still ringing at the end of the render window, the panel explains the required change. Longer tracks can use **Bounce to Timeline**. Selected-range exports render from the source to preserve the exact release at the right locator.

Caches created before 1.17 retain their original stereo interpretation. Unfreeze and freeze the track again to create a cache with explicit channel information. Explicit freeze channel metadata requires at least project format 17; projects using the newer production features use format 18.


## Build a parallel rack and its macros

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open **Studio → Mixer → Channel devices → Track effects** and add **Parallel effect rack**. A rack sends its input to each chain and mixes the results. Rename the chains, change their levels or pan, mute a branch, and add effects inside it. Effects after the rack process the combined result. Nest another rack when the two branches need different internal blends.

A new two-chain rack starts with two 50% branches. Keep the overall level comfortable when adding or raising branches. Whole-rack bypass restores the original dry signal. Use **Stereo delay**, **Stereo chorus**, **Algorithmic room**, **Compressor** and **Noise gate** alongside the original filter, motion and saturation. The [effect lessons](lessons/parallel-effects.md) describe each device and the measurements behind it.

In the macro controls, choose **Configure macro**, name it, choose **Parameter to map** and select **Map parameter**. The **At 0%** and **At 100%** endpoints define the range. **Invert mapping** reverses it. One macro can coordinate several parameters. A parameter has one owner, and the editor identifies its mapping instead of offering a conflicting static edit. An explicit arrangement lane takes precedence over its mapping while Arrange plays.

Set the macros, enter a **Variation name** and choose **Save macro variation**. Save a second sound, then use **Saved variation → Recall variation** to return to the first. Recall is one undoable edit. The project keeps the rack structure, eight macro values, mappings and named variations. Practice **Control a rack with macros** and **Save and recall rack variations** in Learn.

## Automate an effect parameter

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Create the effect before recording a movement. Open **Arrangement mixer automation** and choose the track, device and parameter. Nested devices and chain controls are labeled by their place in the rack; the lane follows the device's stable identity when you reorder it.

Add points and choose **Hold** for a change at the next point or **Linear** for a sweep. To perform the move, arm the corresponding lane in **Record mixer gestures**, start capture, move the control, finish and apply the take. Undo restores the prior automation. Deleting a device removes its own lanes; importing a file with a dangling device address reports an error.

The same automation drives live Arrange playback and offline export. A rack macro can be automated in the same way. Configure effect type, routing, mapping definitions and bypass before a capture pass; these structural choices are separate from numeric performance controls. Timeline, group and return device chains currently keep static settings; their individual parameter lanes remain a separate feature.

## Process a recording, group or return

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open a Timeline track's **Channel devices** to use the same EQ, compression and effect rack as Studio tracks. Clip gain and pan feed the devices, and the track fader follows them. The recording's original take remains available. Timeline playback, linked Studio playback and WAV export share this processing. Extend **Session length** beyond the last section to retain a room or delay tail in a Timeline export.

Under Mixer routing, open **Channel devices** for a group, Echo return or Room return. Group devices receive the sum of their assigned tracks before the group fader. Return devices process the existing echo or room before its return level. Musical delay time and reverberation remain part of the effect. Intrinsic processing delay is handled separately by the common timing plan.

[Recording and monitoring walkthrough](TIMELINE-PROCESSING.md) · [Group workshop](lessons/group-effects.md) · [Return workshop](lessons/return-effects.md)

## Monitor an input while recording dry

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Use headphones. In Timeline choose **Microphone / line input → Enable input**, then open **Input monitoring**. Choose a mono input or stereo pair, set a low **Monitor level**, and optionally choose an audio track under **Monitor channel devices**. Configure that track's devices before enabling monitoring. Choose **Enable input monitoring** and raise the level gradually.

The monitor is a listening branch; the take recorder continues to save the dry input. To change the monitored channels or refresh the selected track's processing, stop monitoring and enable it again. Monitor level can change while it runs. Choose **Stop input monitoring** to compare the recorded playback. Panic, input release and hiding the page also stop the listening branch.

Some raw multichannel paths cannot provide verified Web Audio channel routing. The panel explains that limitation and directs you to the interface's direct monitor. Browser output selection, physical buffering and an independent cue bus are separate from this listening control. Practice **Monitor an input while recording dry** in Learn.

## Repeat clips and chain scenes

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

In **Clip launch & follow actions**, choose **Repeat while held**. Hold a clip's Play button with the pointer, Space or Enter to retrigger it on its launch grid. Release cancels later repeats, including a repeat already inside the scheduling look-ahead; the current pass can finish. With **Immediately**, Repeat uses a one-beat fallback. Repeat does not use legato position carry.

Choose **Jump** for a follow action and select a populated clip on the same track. A and B may have different destinations and weights. Targets follow scene identities, so reordering scenes retains the intended destination; removing a target retires that choice.

Open **Scene follow actions** to make one decision for the complete scene. Its Jump target can include an empty scene for a deliberate rest. A scene follow action takes precedence over individual clip follows at the same instant; a manual launch remains the final choice. Capture the performed launches and append them to Arrange to keep the actual outcome. [Session performance workshops](SESSION-PERFORMANCE-WORKSHOPS.md)

## Share a live groove across clips

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Select a melodic or drum clip and open **Clip groove**. Choose an **Assigned groove**, or create one from the selected performance. Assign the same groove to other clips to share timing, velocity, quantization and randomness controls. **Global groove amount** scales all assignments. A saved random seed makes repeated playback predictable.

The source notes remain unchanged until you choose **Commit groove to this clip**. That operation writes the sounded timing and velocity, then removes the assignment so the groove cannot be applied twice. Undo restores the original source and assignment. **Enable this clip’s groove** bypasses only the selected clip. Session changes apply on a new launch or scene downbeat; editing the pool stops Arrange playback so it can rebuild the correct timing.

The assignment follows live playback, arrangement WAVs, MIDI export and raw freeze sources. Audio Timeline groove assignments are a separate remaining feature. Practice **Share a groove across clips**, or follow the [persistent groove workshop](PERSISTENT-GROOVE-WORKSHOP.md).

## Design a four-operator FM instrument

In **Sound design**, choose **Four-operator FM** for an oscillator and apply a starting voice. **Operator routing** identifies which operators are audible carriers and which modulate another operator. Compare one serial stack, two pairs, three modulators feeding one carrier and four additive carriers.

Each operator has Ratio, Level, Attack, Decay, Sustain and Release. Begin with the carrier level, then raise one modulator. Its envelope can make a bright attack decay into a softer body without shortening the audible carrier. **Operator 4 feedback** adds harmonics; use a modest value while learning the routes. The synth's main envelope, filters and expression still shape the complete voice.

The original **Two-operator FM** remains available and retains its original sound. Save the project to retain all four operator envelopes and routing. Practice **Build a four-operator FM sound** in Learn. [FM4 workshop and sound examples](FOUR-OPERATOR-FM.md)

## Recall independent native programs and automation

**Legacy workspace.** Choose **Legacy workspace** before following this chapter. These controls remain available for existing songs.

Open the desktop companion with the desired effect chains authorized there. In **Studio → Mixer → Live track effects**, assign up to four tracks and choose **Effect chain for** each one. Choose **Start live track monitoring** to process them independently. The app reports unavailable chains and unsupported companion capabilities explicitly.

With playback and monitoring stopped, choose **Use current desktop program** or **Keep full native program with project** for a supported device. The project stores the vendor state and exposed control settings, bounded to 2 MiB per chain and 8 MiB across all occurrences. It does not copy plug-in binaries, licenses or external sample libraries. To deliver audio without requiring the plug-in, copy the live settings into the native print controls and render a portable insert.

Open **Native parameter automation** for the selected channel. Add points by quarter-note beat and normalized percent. **Hold** changes on the specified source frame; **Linear** follows the host's 128-frame control grid. Arrange playback and native printing use the same schedule. Stopping restores the base values and clears future control events. Session launches do not run arrangement lanes.

The native learning path covers chain assignments, program recall and parameter movement. [Complete native session tutorial](NATIVE-SESSION-TUTORIAL.md) · [Companion setup and limits](NATIVE-PLUGINS.md)
