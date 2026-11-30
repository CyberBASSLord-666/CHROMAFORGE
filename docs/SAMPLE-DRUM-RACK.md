# Make a drum kit from your recordings

Each Studio drum track can replace up to 16 different MIDI keys with independent samples. The mapping applies to every scene and arrangement placement on that track. Keeping a key on **Factory** plays the built-in percussion sound.

## Build a two-pad kit

1. Open **Studio → Session**. Choose **Drums** under **New track type**, then **Add track**. Open **Sample drum rack** in the selected track.
2. Select **36** in **Drum pad MIDI key**. Choose **Load pad sample** and pick a short kick or an original recording. Click its pad to hear it.
3. Select **38** and load a different sample for the snare. Choose **Pad level** to balance the two sounds. Press Enter to commit the percentage. **Pad tuning** transposes the sample up or down by up to 24 semitones. Higher pitches play faster and shorter.
4. Select MIDI 36 and press step 1 in **first-bar steps**. Select 38 and press step 5. Launch the clip in the Session grid. Each of the 16 steps is a sixteenth note. Keys outside the four standard drum lanes work here too. Adding their first step converts the clip to timed hits while preserving the original rhythm. The timed percussion editor allows further edits across the clip.
5. To make one hit cut off another, set **Choke group** on both pads to the same group. Try a long open-hat sample and a short closed hat. Choose **Always ring out** to leave a sample's tail playing, or **Factory behavior** for the standard hat and triangle families.
6. Choose **Arrange → Add to arrangement**. Open **Export song**, choose the master or track stem, then **Render WAV**. The render includes the drum samples, tuning, levels and choke timing.

## Play pads

**Pointer or touch.** Tap a labeled pad. Its number is the MIDI key. Assign a sound to any key from 0 to 127 using the selector.

**Computer keyboard.** Tab to an audition pad and press Space or Enter, or focus any pad and press 1–9 to play the first nine pads in order. Pad labels show the shortcuts.

**MIDI controller.** Start audio, choose **Connect MIDI**, and select the actual input. Return to the drum rack and choose **Arm drum pad MIDI**. Your controller plays the four standard drum keys (36, 38, 39 and 42) plus all custom pads, at incoming velocity. Other notes follow the normal instrument path. Closing the rack, moving away from the window or choosing **Disarm drum pad MIDI** ends pad capture. Choose **Record WAV** before playing to keep a live take.

## Manage sources and recover edits

- **Sound for selected pad** lets you select a source already embedded in the project. Importing the same audio bytes from another filename reuses the source, including when the pool is full.
- Choose **Factory** to clear the current assignment. Its sample leaves the pool when the last pad or sample clip using it releases it. A failed file import keeps the previous assignment.
- Stop the Studio transport before replacing pad sounds. **Studio Undo** restores previous pad and pattern edits.
- Per source, use mono or stereo files up to 15 seconds and 2 MiB. WAV works across the supported desktop browsers. Other displayed formats use the browser's audio decoder. The Studio pool holds up to 128 unique sources and 4 MiB of encoded data (about 3 MiB of original audio). The 64 MiB decoded-audio budget is shared with other Studio samples.
- Use **Project → Export JSON** to carry the drum track, source audio and assignments to another browser. For a project containing separately stored Timeline recordings or frozen Studio prints, use the portable project package to carry those recordings too.

## Position and filter one pad

1. Choose a custom pad or load a sample. Set **Pad pan (%)** to −75 for the left side or +75 for the right. A value of 0 keeps its original stereo position.
2. Check **Enable pad low-pass filter** and enter **1200** under **Pad cutoff (Hz)**. Play the pad to hear the high frequencies soften. Increase **Pad resonance (dB)** to hear the frequency around the cutoff stand out.
3. Uncheck the filter to compare it with the original sound. Switching it on restores the last cutoff and resonance. Other pads using the same source keep their own settings.
4. Sequence the pads and render the song, an individual stem or a frozen track. Pad processing happens before the track mixer and is included in each of those recordings.
