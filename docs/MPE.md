# Play one finger at a time

MIDI Polyphonic Expression (MPE) lets you bend one note in a chord while other fingers hold their pitches. Pressure opens the note’s filter. Sliding up or down changes its brightness and the shape of its light on the stage.

## Try it in the browser

1. Choose **Start audio**. Use the default polyphonic preset.
2. Open **Connect MIDI → Per-note expression (MPE)**. The virtual fingerboard works with or without a connected device, including after a denied MIDI permission.
3. Hold **C4** and **A4** on a touch screen. Drag C4 sideways while holding A4 still. Pitch bends continuously by two semitones per pad width and can reach one octave in either direction. Drag upward to brighten C4. Pressure works on touch screens or pens that report it.
4. To play with a computer keyboard, focus a pad and hold **Space** or **Enter**. Left and right arrows change pitch by one semitone. Up and down arrows change slide. Add **Shift** to change pressure.
5. Release the pad to hear its envelope fade. **Panic** clears playing notes.

## Connect a controller

First enable MPE in the controller’s own settings. In a standalone Chrome or Edge tab, allow MIDI access and select the actual input name. Most Korg keyboards work in **Standard MIDI**. Check the manual for your particular instrument before enabling MPE.

| Controller setup | Choose in Expression mode |
| --- | --- |
| Standard keyboard, pads, wheels or a sustain pedal | Standard MIDI |
| Lower MPE zone, with channel 1 controlling the whole zone | Lower zone |
| Upper MPE zone, with channel 16 controlling the whole zone | Upper zone |
| Controller sends MIDI MPE Configuration Messages (RPN 6), including split zones | Follow controller zone messages |

Match the **Member channels** and both bend ranges to the controller. The initial finger range is 48 semitones and the manager range is 2. In Follow mode the panel shows the zones actually announced by your controller. If it is waiting, resend the configuration from the hardware or choose a manual zone. A controller can update bend sensitivity through RPN 0. Each device remembers its manual settings locally and in exported projects.

Play a chord and bend a single finger. The other fingers should stay in tune. Sustain on the manager channel holds all notes in the zone. When a finger is released under the pedal, its last pitch and brightness stay with the note. Reusing that channel for a new finger leaves the older note’s bend intact. A bend on the manager channel still moves the whole chord. Try a polyphonic preset when checking several fingers.

## Keep the performance

Arm the phrase recorder or use **Capture last take** after playing. Per-note pitch, pressure and slide stay attached to their matching notes. Save or export the project to preserve the editable performance and input settings. Select **Record WAV** before playing and **Finish WAV** afterward to download stereo audio with the current effects. The receipt’s **Download WAV** link lets you download it again.

If audio is silent, start or resume it, select the correct MIDI input, and check the incoming activity indicator. Verify the manager and member channels on both ends. If permission or embedding prevents access, open the instrument’s standalone HTTPS address in a current desktop Chrome or Edge window. You can practice using the fingerboard while diagnosing the connection.
