# Change the volume inside an audio clip

1. Open **Timeline**, import a recording, then select the passage under **Comp section**.
2. Open **Clip volume envelope**. The plot covers this section of the original recording. The dashed line marks 100%.
3. Set **Volume source seconds** to the beginning of the section, **Clip volume (%)** to 100 and **Curve to next point** to **Linear**. Choose **Add volume point**.
4. Choose **New volume point**, enter a later source time, set the volume to 30% and add it. Play the Timeline to hear the passage fade down. The clip keeps its last level after the last point. Before the first point it uses that first level.
5. For a sudden level change, select the earlier point, choose **Hold** and press **Apply volume point**. For a smooth transition, choose **Linear**. Keyboard users can Tab through the fields and press Enter to submit.
6. Open **Export timeline audio** for the stereo mix or selected track. **Project → Export project bundle** includes the curve and the original recording. **Undo timeline edit** reverses edits and **Reset clip volume** restores unity gain.

For example, on a two-second take, add points at 0 s / 100% / Hold, 0.5 s / 50% / Linear and 1.5 s / 150% / Hold. The level stays at unity for the first half-second, falls to half at 0.5 seconds and rises to one and a half times its original level by 1.5 seconds.

Tap or click inside the plot to add a point. Tap an existing handle to select it, or drag it to change time and volume together. Pause playback to draw. A completed drag is one undoable edit.

The time field follows the original audio file. The same sound retains its assigned volume when you warp, move, split or duplicate a section. Select either section to edit its own curve. Each section supports up to 128 points from 0% to 200%, with a project limit of 32,768 Timeline volume and pan points combined. Track gain and panning apply to the shaped signal. Edits during Timeline playback stop the transport so the next audition starts with the updated curve.

## Edit clips on several audio tracks

1. Open **Timeline → Edit multiple clips**. Under **Choose clips from track**, check the passages you want. Switch tracks and keep selecting. The summary counts all selected clips and tracks.
2. Choose **Scale existing levels** and enter **50%** to halve the selected clips. Existing swells, holds and fades keep their shape. **Set a constant level** replaces those envelopes with one steady level.
3. For matching entrances or releases, choose **Replace with edge fades**. For example, type **25** in **Fade in (ms)** and **300** in **Fade out (ms)**. Each selected clip receives its own fade from silence to full level and back. Enter zero for one edge to retain full level there. The two durations together must fit the shortest selected clip. The app measures their endpoints on the playback clock, including tempo changes, and stores the resulting envelope in original source seconds.
4. Choose **Apply to selected clips**. **Undo timeline edit** restores all previous curves in one step. A multiplier above the supported 200% envelope ceiling or a fade that exceeds a chosen clip leaves the complete selection intact. Master and stem WAVs and portable projects include the edited envelopes.

Track mixer settings, original recordings and other appearances of the same recording keep their own levels. Selecting a clip in a linked microphone group edits the checked channels. Check its partner clips to give both microphones matching fades.


## Sweep a clip from left to right

1. In **Timeline**, choose a recorded comp section and expand **Clip pan envelope**. The center line is 0%. Set the track pan to center to hear the full sweep.
2. For a two-second take, enter **0** under **Pan source seconds**, set **Clip pan (%)** to **−100**, leave **Pan curve to next point** on **Linear**, and choose **Add pan point**.
3. Choose **New pan point**. Enter **1.5** seconds and **100%**, then add it. Play the Timeline. The first sound starts at the left, passes the center at 0.75 seconds and stays at the right after 1.5 seconds.
4. Choose **Hold** at the first point for an instant change at 1.5 seconds. Move either handle on the graph to experiment. **Reset clip pan** restores the track's pan setting, and **Undo timeline edit** restores the sweep.

The envelope offsets the track pan and stops at hard left or right. The track's pan law controls what happens to stereo recordings. Standard stereo pan moves both channels toward the chosen speaker. Constant-power balance adjusts each side independently. Master and track WAV exports include the pan movement. A portable project includes the curve and its source audio.
