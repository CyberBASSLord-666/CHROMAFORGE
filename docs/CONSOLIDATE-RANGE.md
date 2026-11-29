# Consolidate a passage across tracks

Use consolidation to turn a passage into a set of aligned audio clips. For example, print the kick, bass and a recorded vocal across the same four bars and send just the vocal WAV to a collaborator.

1. Open **Studio → Arrange → Song clip editor → Song time**. Drag on the ruler or enter the range start and end. In 4/4, beats **0–16** select the first four bars.
2. Expand **Consolidate selected tracks**. Check any combination of instrument, drum, sampler and Timeline audio tracks. **Select all source tracks** selects the populated lanes.
3. Choose **Consolidate range to clips**. The app creates one new muted Timeline lane per track. All clips begin at the range start, including any opening silence. The existing arrangement keeps playing as before.
4. Choose **Preview clip** to hear a print, or **Download WAV** to save its stereo, 44.1 kHz, 32-bit float file. Each file spans the selected time. During rendering, **Cancel consolidation** stops the batch.
5. Open **Timeline** to trim, split, warp or draw a volume envelope on a new clip. Unmute a printed lane when you want to use it in the mix. Mute the corresponding source if you want to hear the print alone.
6. **Undo timeline edit** removes the batch in one step. **Redo timeline edit** restores it. Save locally or choose **Project → Export project bundle** to move the originals and the rendered audio to another browser.

## Keep the result editable as notes

Select only Studio instrument lanes and choose **Join as editable MIDI**. The range becomes one region per selected track and the new scene holds one editable phrase per lane. Earlier and later regions stay in place. The old clips remain available in Session. Open **Source notes** under the selected region to change the joined melody. **Undo Studio edit** restores all the previous placements at once.

A joined phrase can span up to eight 4/4 bars (32 quarter-note beats). If the selection is fractional, its region plays the exact selected length. The phrase editor opens a full-bar grid with the remaining space available for new notes. Sustains, bends, pressure, per-note expression and velocities keep their original beat positions, including expression on a key held by the pedal after release.

Choose edges between held notes and pedals. Variable notes, linked imported performances, source patch automation and note releases that spill over a loop need the audio consolidation option to preserve the played result. Use that option for drums, audio, longer passages or to capture the exact instrument sound at clip transitions.

## What is in the audio clips?

Each Studio source uses its isolated track processing and mixer path, including its track effects and applicable routing. Timeline recordings include their comp, warp, gain envelopes, track gain and stereo positioning. An isolated track can be printed even when muted. Master dynamics and master gain remain available for the final mix. The print starts on the selected audio frame and ends at the right boundary. Sound from earlier notes can ring into the start. Widen the range to include a release after the last note.

Studio and Timeline may use different tempo maps. The clips are placed by the corresponding audio-clock time on the Timeline grid. Their beat numbers may differ from those in Song time. The original editable instrument patterns and recorded takes remain in the project.

The offline clock supports selections ending within 20 minutes of song start. Consolidation uses one free Timeline lane per selected source and follows the project’s audio-storage limits. When a stem cannot render or the batch cannot be saved, the song keeps its previous tracks.
