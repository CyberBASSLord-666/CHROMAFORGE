# Process recordings and monitor an input

Timeline recordings now use the same channel processor and effect rack as Studio tracks. A saved track can carry EQ, width, compression, ordered effects, parallel chains, macros and variations. The original recording stays available as a take.

## Shape a recorded track

1. Open **Timeline**, import or record a take, and place at least one section in its comp.
2. Open the track's **Channel devices**. Start with a small EQ change or a Resonant filter. Turn on the channel and play the section.
3. Add effects in **Track effects**. Use a Stereo delay for repeats, Algorithmic room for a tail, or a Parallel effect rack to mix differently processed branches. The rack workshops explain the shared controls.
4. Compare bypass while keeping the listening level similar. Clip gain and pan feed the channel processors; the track fader follows them. Moving the track fader therefore does not change how hard the recording drives its compressor or saturation.
5. Export a Timeline WAV, or include the recording in Studio's linked arrangement. Both routes use the saved channel graph. A float stem preserves headroom for later mixing; integer mix export retains the Timeline's existing output protection.

Effects need time to decay. Set **Session length** beyond the last comp section when you want a delay or room tail in a Timeline export. Export follows that fixed session length. Starting playback in the middle creates a fresh effect state; delay and room history from before the start is not reconstructed in live Timeline audition.

## Keep tracks aligned

The graph measures the browser's intrinsic delay for its native compressor and oversampling, then aligns the faster channels before their faders. A musical delay, chorus offset or reverberation tail remains part of the sound. The exporter removes only the common insert padding and returns the requested session duration.

Linked Studio playback can supply a longer common alignment for its instrument, group and return paths. Native companion buffering is a separate timing stage. Live Timeline windows render directly at the output context's sample rate, including when the recording's source rate differs. The windowed source conversion retains a continuous source clock instead of asking the browser to resample each queued window independently. Offline WAV export keeps its 44.1 kHz output clock. Device timing is measured at the rate of the context that processes it.

Static Timeline device settings are saved with the track. Arrangement automation for individual Timeline effect parameters is a separate remaining feature; Studio instrument, drum and sample tracks already expose their device parameter lanes.

## Hear an input while keeping the take dry

1. Use headphones and begin with a low output level. Open **Timeline → Microphone / line input → Enable input**.
2. Open **Input monitoring**. Choose the mono input or stereo pair to hear. A mono input is duplicated to both output channels.
3. Choose an optional track under **Monitor channel devices** to hear that track's processing. Leave the choice dry when you want to hear the unprocessed input.
4. Set a low **Monitor level** and choose **Enable input monitoring**. Raise it to a comfortable level. The monitor is a separate listening branch; the recorder continues to capture dry input.
5. Record and finish a take. Choose **Stop input monitoring** before listening to the playback, then apply or revise the saved track's effects as needed.

Changing the channel pair or monitor processor requires stopping monitoring first. Monitor level remains adjustable while it runs. Panic, closing the input, hiding the page and leaving the page stop the listening branch. Re-enable it explicitly when you return.

Some raw multichannel capture paths cannot expose verifiable channel identities to Web Audio. In that case the app explains that software monitoring is unavailable for that path; use the interface's direct monitor. Monitoring uses the browser's current output. Independent headphone cue routing and physical driver qualification remain separate work.

## Practice and check

In **Learn**, use **Process a recorded audio track** and **Monitor an input while recording dry**. The coach advances after the relevant device edit, successful monitor operation, recording or WAV export.

The browser fixture at `tests/browser/timeline-devices.html` checks neutral processing, independent source chunks, compensated channel phase, common Studio padding, 48 kHz playback of a 44.1 kHz recording, selected monitor channels, an unchanged dry capture branch, the actual streamed WAV and production worker windows. Lifecycle regressions separately cover cancelled and replaced preparations and transactional monitor setup. Its generated PCM does not qualify a physical microphone or audio interface. See [verification](../VERIFICATION.md).

Source PCM and encoded WAV data are handled in bounded windows. Offline rendering still requires a browser-owned mono clock buffer for the requested duration; very long processed exports can fail if the browser cannot allocate that buffer. A failure leaves the document intact and asks for a shorter export or fewer open audio tabs.

Delay buffers share a 256 MiB capacity budget within each audio context. Short alignment buffers reserve only the capacity they need. The budget includes active effects, retiring graph crossfades and companion timing paths; it is separate from the project's stored recordings. The tested transactional effect-chain and alignment replacements retain the previous audio path when allocation fails. Preparing a new Timeline graph or rebuilding a changed transport latency plan can stop playback first; failure then leaves playback stopped with an error. The attempted document edit remains undoable. Use Undo or reduce the effects' delay demand, stop other previews, then restart playback.
