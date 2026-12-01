# Build a rhythmic echo

## What you will make

Turn a short phrase into a rhythmic response with an insert delay.

1. On a Studio track with short notes, open **Channel devices → Track effects**. Add **Stereo delay**. Start with **Dry/wet** around 25% so the original notes remain clear.
2. Keep **Sync delay to song tempo** enabled. Compare a half-beat division with a three-quarter-beat division. The shorter choice reinforces the pulse; the latter places replies between it.
3. Raise **Delay feedback** gradually. Feedback controls how much each repeat feeds the next. Lower it again before repeated notes mask the phrase. The maximum is bounded below self-oscillation.
4. Lower **Delay high cut**. Each circulation becomes darker, helping the echo sit behind the original part.
5. Disable tempo sync and choose **Delay time** in milliseconds. Compare that fixed interval with the synced version while changing song tempo. Restore the setting that suits the passage and save the project.

Stereo channels keep their separate content. A delay inserted before another effect sends both the original and its repeats through that later effect. Put saturation before or after delay and listen to the difference.

## Learn integration

Action: `delay-effect-edited`. Suggested checks: a delay exists; its division changes; feedback changes; damping changes; sync is disabled and a time is set. Automation and export can extend this into an advanced exercise.
