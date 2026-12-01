# Shape a shared return

## What you will make

Change the character of an echo or room shared by several tracks.

1. Send two tracks to **Echo** or **Room** using their **Routing and sends** controls. In **Groups and effect returns**, bring the corresponding return level into balance.
2. Open **Channel devices** for **Echo return** or **Room return**. Add a resonant filter and reduce its high-frequency content. The source tracks keep their own direct sound while the shared return changes.
3. Try a compressor, gate, or parallel rack on the return. With a gate, adjust hold and release while listening to the ending of the echo or room.
4. Use the return's channel-device bypass control to compare. The additional chain runs after the shared echo or room and before the return fader.
5. Save the project and export a master with an appropriate effects tail. Check the last note to make sure the chosen tail includes the sound you want.

Processing a return can make several parts feel as though they occupy the same space. The new effects do not become part of the shared echo's feedback loop: they shape its output. The device settings remain independent between Echo and Room.

Return device settings are saved and used by live playback and exports. Their own numeric controls currently use saved settings. Existing automation for the shared return level, echo feedback, and delay division remains available.

## Learn integration

Action: `return-devices-edited`. Suggested checks: a nonzero send exists; Echo or Room has optional devices; one return effect's settings change; the other return remains independent; a master export includes the configured return.
