# Process a group together

## What you will make

Route related parts into one group and shape their combined sound.

1. Open **Studio → Mixer → Groups and effect returns** and add a group. Give it a clear name such as **Drums**.
2. In each desired track's **Routing and sends**, choose that group as its output. Start with two related parts and listen to their combined level.
3. In the group's **Channel devices**, use EQ or add an effect under **Track effects**. A compressor controls the combined signal; saturation responds to the way the parts overlap.
4. Change the group level and mute it briefly. The device chain processes the group before its fader. Use the channel-device bypass control to compare processing while keeping the routing in place.
5. If using the group's **Sidechain compression**, choose a different group as its key. The key is taken after that group's devices and fader. Save and reopen the project to retain the routing, devices, and detector choice.

Track devices process a track before it reaches the group. Group devices process the sum. These produce different results with nonlinear effects such as compression or saturation. Use the arrangement, a group stem, and the full mix to judge the result.

Bus device settings are saved and heard in live and offline playback. Their numeric controls currently use saved settings; song automation remains available on track device instances rather than implicit group addresses.

## Learn integration

Action: `group-devices-edited`. Suggested checks: a group exists; at least two tracks target it; optional group devices exist; a group effect has changed settings; group routing and devices survive project transfer.
