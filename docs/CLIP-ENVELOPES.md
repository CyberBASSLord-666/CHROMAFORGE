# Change the volume inside an audio clip

1. Open **Timeline**, import a recording, then select the passage under **Comp section**.
2. Open **Clip volume envelope**. The plot covers this section of the original recording. The dashed line marks 100%.
3. Set **Volume source seconds** to the beginning of the section, **Clip volume (%)** to 100 and **Curve to next point** to **Linear**. Choose **Add volume point**.
4. Choose **New volume point**, enter a later source time, set the volume to 30% and add it. Play the Timeline to hear the passage fade down. The clip keeps its last level after the last point. Before the first point it uses that first level.
5. For a sudden level change, select the earlier point, choose **Hold** and press **Apply volume point**. For a smooth transition, choose **Linear**. Keyboard users can Tab through the fields and press Enter to submit.
6. Open **Export timeline audio** for the stereo mix or selected track. **Project → Export project bundle** includes the curve and the original recording. **Undo timeline edit** reverses edits and **Reset clip volume** restores unity gain.

For example, on a two-second take, add points at 0 s / 100% / Hold, 0.5 s / 50% / Linear and 1.5 s / 150% / Hold. The level stays at unity for the first half-second, falls to half at 0.5 seconds and rises to one and a half times its original level by 1.5 seconds.

Tap or click inside the plot to add a point. Tap an existing handle to select it, or drag it to change time and volume together. Pause playback to draw. A completed drag is one undoable edit.

The time field follows the original audio file. The same sound retains its assigned volume when you warp, move, split or duplicate a section. Select either section to edit its own curve. Each section supports up to 128 points from 0% to 200%, with a project limit of 32,768 Timeline volume points. Track gain and panning apply to the shaped signal. Edits during Timeline playback stop the transport so the next audition starts with the updated curve.
