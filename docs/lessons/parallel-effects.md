# Parallel effect racks

## What you will make

Blend a clear signal with a separately processed version, then save both branches as part of the project.

1. Open **Studio → Mixer → Channel devices → Track effects** on a sounding track. Choose **Parallel effect rack** and add it. The two starting branches each have a 50% level; together, two unprocessed branches reproduce the original level.
2. Name the branches **Clear** and **Color**. Open the Color branch's Track effects and add **Soft saturation**. Increase its drive while keeping its output controlled. Listen to the Clear branch retain the attack while Color adds harmonics.
3. Change the branch levels. Mute Color, then restore it. Branch levels add together: reducing one branch can preserve headroom as the other grows.
4. Add **Algorithmic room** after the saturation inside Color. The effects in that branch run in sequence. An effect after the whole rack receives the sum of both branches.
5. Add another rack inside Color if you need another split. Use the enclosing rack's **Dry/wet** control to blend the complete parallel result with its input. Save the project, reopen it, and check both branch names and effects.

The engine aligns intrinsic processing delay between branches. Echo repeats, reverb tails, filter phase, and intentional chorus motion remain part of the sound. Racks support up to eight branches, eight effects in each serial chain, four nested rack levels, and 64 devices across one graph.

Active insert, pad and return delays share a 256 MiB delay-storage budget per audio context. Delays reserve their supported capacity so later automation stays safe, and replacing a sounding chain briefly retains both versions for its crossfade. The tested transactional effect-chain, pad and alignment replacements keep the previous audio path if allocation fails. A change that needs a new transport latency plan stops playback before rebuilding; a failed rebuild leaves it stopped. The attempted settings edit may already be in project history. Use Undo or reduce the chain's delay demand, stop other playback and pad previews, then restart and retry.

## Learn integration

Primary action: `effect-rack-edited`. Suggested state checks: a rack exists; its branches have distinct names; a nested effect exists; branch gain differs from its initial value; a nested rack exists. Existing `track-effect-edited` and project save actions can verify the final steps.
