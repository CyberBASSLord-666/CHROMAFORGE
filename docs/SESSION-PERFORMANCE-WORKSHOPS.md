# Session performance workshops

These workshops extend the Session launch controls. They use the current clip and scene editors, the existing capture review, and Studio Undo. The source clips remain editable after the performance is captured.

## Hold a repeat, then let the phrase continue

1. In **Studio → Session**, load a demo or prepare a clip with a note or drum hit near its beginning. Select its cell and open **Clip launch & follow actions**.
2. Choose **Repeat while held** under **Launch mode**, and **1 beat** under **Launch grid**. Hold the clip's Play button with a pointer, Space or Enter. Listen for the opening to restart every beat.
3. Release the pointer or key. Repetition ends and the current pass continues. Moving keyboard focus away, leaving the window or hiding the page also ends the hold. Releasing before a prepared or quantized first launch cancels that unheard launch.
4. Try **1/16 note** for a faster fill. **Immediately** starts without a grid and uses a one-beat interval for subsequent held repeats. Legato can shape the first transition, but each held retrigger starts at the clip's beginning.
5. Open **Capture scene and clip launches**, arm capture and perform the hold again. Finish capture and choose **Append captured take**. The arrangement keeps the actual retrigger boundaries and note releases. Studio Undo removes the complete append.

Activity hooks for the Learn catalog:

| Step | Destination | Completion action |
| --- | --- | --- |
| Set Repeat mode | `session` | `clip-repeat-configured` |
| Hold through a retrigger | `session` | `clip-repeat-used` |
| Save the resulting project | `projects` | `project-saved` |

The repeat activity fires when the scheduler executes a held retrigger. An unheard retrigger canceled during look-ahead is removed from captured launches. Cancellation retains the sounding oscillator/sample phase; it does not seek or replay the preceding note.

## Jump directly to a named clip

1. Prepare at least two clips on one track, with an empty scene between them if desired.
2. Select the first clip and open **Clip launch & follow actions**. Turn on **Follow actions**, set **After beats**, and choose **Jump to a clip** for **Action A**.
3. Choose a destination under **Jump target A** and set **Chance of A** to 100%. Launch the first clip and listen for the destination at the chosen beat.
4. Choose a different action for **Action B**, or use another Jump target, and lower Chance of A to introduce a second possible outcome. The saved random seed and launch order determine repeatable choices.
5. Capture the performance to preserve the choices that actually happened. Save and reopen the project to recall the two targets.

Jump addresses a populated clip on the same track and can cross the empty cells that separate ordinary follow groups. Destinations are stored by scene ID, so renaming or reordering scenes keeps the intended target. Deleting its destination changes only that Jump choice to **Keep playing**, preserving the other choice and seed. Undo restores the previous project state.

| Step | Destination | Completion action |
| --- | --- | --- |
| Choose a Jump and destination | `session` | `clip-jump-configured` |
| Hear the selected Jump execute | `session` | `clip-jump-used` |
| Save the rule | `projects` | `project-saved` |

## Let scenes conduct the band

1. Select a scene in Session. Open **Scene settings → Scene follow actions** and turn on **Enable scene follow actions**.
2. Set **Scene After beats** and choose **Next scene** or **Jump to a scene** for **Scene Action A**. For a Jump, choose **Scene Jump target A**. Use 100% Chance of A for a fixed transition.
3. Launch the whole scene using its header Play button. The rule runs once after that launch; natural clip loops do not reset its timer. A clip-only launch does not start the scene timer.
4. Configure the destination scene's own rule to continue the chain. An empty scene supplies a rest; it can have its own next action. **Stop all clips** releases the band at one shared beat and leaves the Session clock running. **Keep playing** ends that scene's follow sequence until a new whole-scene launch.
5. Arm Session capture and launch the first scene again. Finish, review and append the take. Automatic scene changes, the rest and per-track stops appear at their executed beats. Save the project, reopen it, and confirm its scene rules and captured arrangement.

When scene and clip follows share a beat, the scene rule has priority. A queued manual launch at the same beat remains the performer's final choice. Random scenes use the same seeded two-choice approach as clip follows. Follow rules change Session performance; Arrangement playback follows the placements already captured or edited there.

| Step | Destination | Completion action |
| --- | --- | --- |
| Enable or edit a scene rule | `session` | `scene-follow-edited` |
| Run an automatic scene change or stop | `session` | `scene-follow-used` |
| Save the scene chain and take | `projects` | `project-saved` |

## Verification scope

Focused model tests cover stable targets and deletion, save/reopen parsing, same-beat scene precedence, empty-scene rests, long follow timers across ordinary wraps, repeat release and canceled preparation, and captured MIDI note timing. The look-ahead release regression runs the real synthesis DSP and compares its PCM sample for sample with an uninterrupted performance while another track has a queued launch.

The standalone browser check at `tests/browser/session-repeat.html` compares Web Audio sample and percussion cancellation against continuous reference playback, including an independent later manual stop. The browser interaction test in `e2e/clip-launch.spec.ts` covers keyboard focus loss, continuation after release, settings undo and named save/reopen. These browser checks require an available browser; their test files alone are not evidence of a passing run.
