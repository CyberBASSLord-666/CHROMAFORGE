# Quiet the gaps with a gate

## What you will make

Reduce low-level sound between deliberate notes while keeping the notes' endings natural.

1. Add **Noise gate** to a track with audible spaces between events. Begin with a low **Gate threshold**, then raise it until unwanted gaps become quieter.
2. Play the quietest intended note. Lower the threshold if the gate loses that note. The gate responds to either stereo channel and applies the same gain to both.
3. Adjust **Gate attack** to control how quickly the sound opens. Increase **Gate hold** if short pauses inside one sound make it break up.
4. Increase **Gate hysteresis** when a sound near the threshold makes the gate alternate between open and closed. Hysteresis lowers the closing threshold relative to the opening threshold.
5. Set **Gate release** for a natural ending. Reduce **Gate attenuation** if you want quieter gaps instead of a deep cut. Save the project and compare with bypass.

A gate changes level according to the input. It cannot remove noise that overlaps an intended note. A very fast release can shorten wanted tails; place the gate before reverb when the room should continue ringing.

## Learn integration

Action: `gate-effect-edited`. Suggested checks: a gate exists; threshold changes; hold changes; hysteresis changes; release or range changes. Add a listening reminder to check the quietest intended note.
