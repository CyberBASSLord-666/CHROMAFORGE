# Make an effect change with the song

## What you will make

An editable effect movement that stays attached to its device as the chain changes.

1. Add a resonant filter, delay, or another effect to a Studio track. Find that device's numeric parameter in the mixer automation editor.
2. Add two points at different beats. Begin with a simple movement, such as a filter opening or delay feedback increasing near the end of a phrase.
3. Compare a held change with a linear ramp. Use a held point when the new value should arrive at a precise beat; use a ramp when you want a continuous movement.
4. Start playback inside the movement. The parameter follows the value at that song position. Move the device earlier or later in its chain and check that its envelope still controls the same device.
5. Record a control movement using the mixer capture workflow, review it, and apply it. Save the project and render a selected passage to check the transition in the exported audio.

Numeric controls use the same ranges as their visible editors. Device modes, filter types, tempo-sync switches, and bypass remain configuration choices. Removing a device also removes its orphaned automation. LFO rate automation accumulates cycles from song start so a seek or scheduling-window boundary does not restart the motion.

Automation follows source samples through intrinsic processing delays. For example, motion after saturation or the channel compressor uses the source's song position after that earlier device's measured delay. This corrects the timing of previously uncompensated chains and can slightly change their old LFO phase or automation timing. The saved parameter values and original DSP transfer functions remain unchanged. Unprocessed and bypassed legacy paths retain their original audio.

## Learn integration

Primary action: `effect-parameter-automated`; existing mixer-capture review/apply actions cover recording. Suggested checks: a lane has a stable effect ID; it has two distinct beats; its interpolation changes; the effect moves without changing the lane's address; a selected-range export succeeds.
