# Give a part a room

## What you will make

Place a short sound into a controllable stereo space.

1. Add **Algorithmic room** to a track with separated notes or drum hits. Begin with a low **Dry/wet** value and leave a pause between hits so you can hear the tail.
2. Compare a short **Room decay** with a longer one. Decay controls feedback in the room's delay network. A longer tail can connect sparse notes, while a short tail keeps a busy part clear.
3. Increase **Room pre-delay**. The gap between the source and the room helps retain the original attack.
4. Lower **Room high cut** to make the tail darker. Change **Room diffusion** and listen to how the reflections blend together.
5. Set Dry/wet in the complete arrangement. When exporting, allow enough **Effects tail** for the room to decay. Save and reopen the project to retain the settings.

This is an algorithmic room with controllable feedback and diffusion. It does not load impulse-response files. Its stereo reflection pattern is deterministic, so the same project and automation produce the same room behavior in live and offline paths.

## Learn integration

Action: `reverb-effect-edited`. Suggested checks: a room exists; decay changes; pre-delay changes; damping changes; an export includes a chosen tail duration.
