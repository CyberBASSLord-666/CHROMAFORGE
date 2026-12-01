# Persistent clip grooves

This workshop uses **Studio → Session → Clip groove**. It applies to melodic clips and drum clips, including timed percussion. It complements the piano roll's existing Groove pool and audio groove extraction. Continuous audio clips retain their separate warp editing workflow.

## 1. Hear an assignment without rewriting your notes

1. Load a demo or select a melodic clip containing eighth notes. Select its Session cell to open the clip controls.
2. Expand **Clip groove** and choose **Add swing groove**. This adds an eighth-note swing definition to the project pool and assigns it to the selected clip in one edit.
3. Launch the clip. The late eighth notes should sound different while the source phrase remains unchanged.
4. Turn **Enable this clip's groove** off and launch again to compare the original timing. Turn it on to restore the assignment.
5. Choose **Edit in piano roll** to inspect the original notes. Editing those notes and saving them back to the Studio clip preserves its groove assignment.

Expected result: a stable groove ID is attached to the clip; its source notes have not moved. Session control changes become audible on the next scene downbeat or clip launch. This boundary keeps existing note releases intact. Changes to the groove pool or global amount stop Arrange playback before the revised material is played.

Learning events: `studio-groove-assigned`, `studio-groove-bypassed`.

## 2. Share one feel across melodic and drum clips

1. Select a second melodic or drum clip. Choose **Eighth swing** in **Assigned groove**.
2. Move **Groove timing** to 50%. Release the slider to commit the gesture once. Both assigned clips use the new setting.
3. Adjust **Groove velocity** to blend source velocities toward the accents stored in the groove. Existing drum hits retain valid positive MIDI velocities.
4. Use **Groove quantization** when the source notes are already loose. It pulls them toward the extraction grid before applying the timing profile.
5. Set **Groove randomness** and **Groove random seed**. Replay the same passage. Each note receives the same displacement on each replay; changing the seed creates a different repeatable result.
6. Adjust **Global groove amount**. At zero, every assigned clip uses its original notes. At 100%, the chosen timing, velocity, quantization and randomness apply at their configured strengths. Values up to 130% exaggerate the combined feel within valid clip boundaries.
7. Disable only the second clip's groove to compare it against the other assigned clip.

Expected result: timing, velocity, quantization and randomness are shared by clips assigned to the same groove. The Enable switch belongs to one clip. Global amount affects all assigned grooves. Each completed slider gesture makes one Studio Undo entry.

Learning event: `studio-groove-adjusted`; use `studio-groove-bypassed` for the clip-specific comparison.

## 3. Extract and maintain the project pool

1. Select a melodic or drum clip with a useful rhythmic feel.
2. Enter **New groove name**, choose **Extraction grid**, then choose **Extract this clip into pool**. The extraction samples a four-beat cycle, collapsing simultaneous notes before averaging the feel. The new definition is assigned to this clip.
3. Assign that definition to another clip. Its notes now follow the extracted timing when it launches.
4. Open the piano roll's **Groove pool**. The same project definitions appear there. Existing extraction from audio, saved-device groove import, and randomness editing use this shared pool.
5. Return to Studio. Changes to a definition are resolved by its stable ID; existing assignments follow those changes.
6. Use **Remove assigned groove from pool** to remove a definition and clear its assignments together. Choose Studio Undo once to restore the pool and assignments.

Expected result: Studio and the piano roll share one effective project pool. Saving, reopening, Undo, and Redo keep its definitions and clip assignments together. Existing groove definitions retain their identity and values when a clip is assigned. A project cannot load a dangling assignment or conflicting shared controls for one groove ID.

Learning events: `studio-groove-assigned`, `project-saved`.

## 4. Commit the result once

1. Choose an assigned clip and audition it with **Enable this clip's groove** on.
2. Choose **Commit groove to this clip**.
3. Confirm that **Assigned groove** now reads **None**. Inspect the piano roll or timed percussion editor: the new timing and velocities are now stored in the source.
4. Replay or export the arrangement. It should sound the same as the enabled assignment did before Commit.
5. Choose Studio Undo once. The original source notes and assignment return together. Redo restores the committed result.

Expected result: Commit moves paired releases and per-note expression with their note attacks, preserves note lengths, and removes the assignment so the groove cannot be applied twice. Channel-wide controllers and automation keep their absolute times. Seeded note chance and velocity variation retain their original decisions even when retiming recycled gesture IDs requires new note IDs. If the clip is bypassed or Global amount is zero, Commit writes the currently enabled result and clears the assignment.

Learning event: `studio-groove-committed`.

## 5. Verify an arrangement, MIDI file and freeze

1. Place the assigned clip in Arrange and play the song.
2. Export MIDI. Its note attacks, releases and velocities include the resolved groove, subject to the MIDI file's tick and velocity precision.
3. Freeze the track or export its audio. Both use the same resolved clip as Session and Arrange playback. Changing a used groove definition or global amount makes an old freeze stale; adding an unused groove does not.
4. Save the project and reopen it. Check the groove ID, Enable switch, shared controls and global amount before replaying.

The focused model tests cover round trips, invalid references, source immutability, expression and release pairing, deterministic probability after Commit, shared controls and one-step Undo, drum conversion, freeze signatures, MIDI, and actual InstrumentDSP PCM comparisons between Session, Arrange, manual offline scheduling and committed notes. `tests/browser/studio-groove.html` additionally exercises the actual browser's OfflineAudioContext arrangement export and raw freeze rendering. A fixture's existence alone is not evidence that a browser run passed.
