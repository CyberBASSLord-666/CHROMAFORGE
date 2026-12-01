# Give each drum pad its own effect chain

## What you will make

A dry kick and a roomy snare sharing the same drum track, with processing that responds to overlapping hits on each pad.

1. Open a drum track's **Sample drum rack**. Load or select a sample for the kick key and another for the snare key. Stop Studio before changing pad effects.
2. Select the snare. In **MIDI … · Pad effects**, open **Channel devices → Track effects** and add **Algorithmic room**. Start with a short decay and a low wet percentage. Play the snare, then the kick: the room belongs to the selected sample pad.
3. Add a **Compressor** before the room. Play closely spaced snare hits and compare gentle compression with a higher ratio. Hits on the same pad feed one shared processor, so the compressor responds to their combined signal.
4. Add a **Stereo delay**, choose a modest feedback level, and play the pad. A choke group stops the source hit while its delay or room tail continues through the pad chain. **Stop pad sound** and transport stop dispose their respective playback graphs and silence their remaining voices and tails.
5. Balance the complete track with its mixer fader and sends. The pad effects feed the track's existing native insert, channel devices, and send taps. Open the kick's Pad effects and verify that its settings remain separate.
6. Save and reopen the project, then export a passage. If you freeze the drum track, the cache includes the pad processing before the track strip; changing a pad effect requires a new freeze. Frozen playback does not apply the pad effects a second time.

The 16 custom pads share 64 effect-device slots, including nested racks and bypassed effects. The editor shows the remaining budget. Pad effects retain the existing per-chain and rack-depth limits. Their settings are static in this workflow; use the track's automation for shared mixer changes. Intrinsic processing delays are aligned across configured pads and the unprocessed factory signal; intentional echoes and reverb remain audible delays.

## Learn integration

Actions: `drum-pad-devices-edited`, `drum-pad-effects-played`. Suggested checks: a custom pad has enabled devices; another pad retains independent settings; the selected processed pad sounds; a nested rack or dynamics device is saved; an existing freeze becomes stale after a pad edit. Project round-trip and export checks finish the workflow.
