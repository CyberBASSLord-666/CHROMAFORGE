# Build a MIDI device

Open **MIDI device workshop** below the phrase editor on the performance screen. A device is a recipe for generating or transforming notes. Each processor receives the outputs you connect to it. The **Device output** selector determines which result you hear.

## Make a first phrase

1. Choose **Lantern Pulse** and **New empty layer**. Open **1 · Step sequence**. The pitches field uses space-separated MIDI numbers, with a dash for a rest. Middle C is 60. Try `48 - 55 58 60 55 - 51` at 0.5 beats per step. Press Enter or leave the field to commit it.
2. Choose **Preview output**. A two-bar loop produces 12 notes with this pattern. Choose **Listen to output** to hear up to 20 seconds through the selected sound. **Stop preview** ends the audition. The preview uses its own monitor path so it stays out of your master recording.
3. Choose **Apply to phrase**, then **Play phrase**. **Undo phrase edit** restores the original layer. To keep a WAV, use **Record WAV**, play the phrase, then choose **Finish WAV → Download WAV**.
4. Give the device a name and choose **Save device to project**. An exported project carries the device definition as well as the resulting notes. **Download device** saves a reusable `.chromadevice.json` file. To use it in another project, choose **Open device file**, preview it, then **Save device to project**.

## Play harmony from a controller

1. Start audio. Open **Connect MIDI**, select the input printed on your controller or keyboard, then close the panel. The onscreen and computer keyboards also work.
2. In the workshop choose **Prism Harmony**, open **Play a device live**, then choose **Enable this live device**. Play C. You hear C and a softer G. Bend or press a note on an MPE controller to express both voices. Sustain and release them with the pedal.
3. Open the transpose processor and set **Semitones** to 12. Press Enter, then choose **Update project device** to apply the change to subsequent notes. A change of device releases previous keys. **Turn off live device** returns the keyboard to its ordinary sound.
4. Start phrase recording to capture the generated notes. Playback reads the recorded output directly. Saving or exporting the project stores which device is active.

## Shape the pitches you play

1. Choose **One-key Minor Seventh** and enable it under **Play a device live**. Play C to hear C, E♭, G and B♭. Open **Chord harmonizer**, choose **Major triad**, then **Update project device**. Playing C now sounds C, E and G. Enter `-12 0 7` in **Intervals in semitones** for an octave below the played key plus a fifth above it.
2. Choose **Dorian Drift**. Enable it and repeat a note. **Random pitch** gives each attack a 50% chance to move up or down by one to five semitones. The following **Scale and pitch map** snaps the result to D Dorian. Raising the chance to 100% always attempts a shift. A following scale can bring the result back to the played note. Set a seed, then re-enable the device to replay the same variation from the start.
3. For your own keyboard layout choose **Start from a phrase**, add **Scale and pitch map**, and select **Custom map**. With C as root, set **Map D♭** to E or **Mute**. Each D♭ key now plays E in the same C-based octave or stays silent. Changing the root transposes the whole pattern. **Chromatic** plays each key unchanged.
4. To print a result, select an existing layer, choose **Preview output**, then **Apply to phrase**. You can edit each generated chord voice and each pitch independently. Download the phrase as MIDI or play it while recording a WAV.

## Build a parallel phrase effect

1. Record a layer or use the Lantern Pulse phrase. Choose **Answering Fifths** and select that layer as its input.
2. Open the output processor, **Layer inputs**. Its two checked inputs are the dry phrase and a transposed, delayed, quieter branch. Uncheck the dry input to hear just the answer.
3. Add a **Key range** processor. Choose its input, lowest and highest MIDI notes. Selecting multiple inputs layers branches. Every node connects to earlier nodes, so the graph stays finite.
4. Preview the result, then apply it. A beat delay wraps attacks around the loop. Note lengths and releases can cross into the next pass. Per-note pitch, slide and pressure move with their notes. Pedal, channel expression and synth automation retain their positions on the phrase clock.
5. To use the result in Studio, choose **Copy instrument phrase + sound** on a synth track. When the workshop is editing a Studio clip, use **Save notes back to Studio** to write the result there instead.

## Available processors

| Processor | Musical operation |
| --- | --- |
| Layer inputs | Play all connected branches together. |
| Transpose | Shift pitches by up to four octaves either way. Pitches outside MIDI 0–127 are omitted. |
| Scale and pitch map | Snap to the nearest note of the selected scale. Use a custom 12-key map for chromatic remapping or muting. |
| Random pitch | Choose the chance, maximum shift, direction and repeatable seed. Outputs stay within MIDI range. |
| Chord harmonizer | Play one to six signed intervals from each key. Notes outside MIDI range are omitted. |
| Velocity gain | Multiply attack velocity from 0 to 2. A gain of 0 removes an attack. |
| Key range | Keep only notes between two MIDI pitches. |
| Rhythmic accent | Cycle through up to 32 gains at a tempo-synced beat interval. |
| Beat delay | Move attacks later in the phrase by up to 16 beats, wrapping across the loop. |
| Note length | Multiply the note and expression duration from 0.05 to 4. |
| Step sequence | Repeat up to 32 MIDI pitches and rests at the chosen step length, gate and velocity. |

A device supports 16 nodes. A project stores up to 32 devices. Live playing supports scale, random pitch, chord harmonizer, transpose, range, velocity, rhythmic accent and parallel layers, with up to 16 branches per input note. The phrase renderer also supports delay, duration and step sequencing. It checks the resulting note and expression count before changing the phrase.

For a silent result, inspect **Device output**, check the key range and choose a populated input layer. To start with an empty layer, route a **Step sequence** to the output. The file format stores these musical operations and parameters. Arbitrary scripts, compiled DSP, graphical audio-rate patching and third-party binary devices use different host capabilities.
## Write a device as JSON

Save this example as `soft-octave.chromadevice.json` and choose **Open device file**. It layers the played key with a quieter octave. To hear it immediately, open **Play a device live → Enable this live device**.

```json
{
  "format": "chromaforge.midi-device",
  "version": 1,
  "id": "soft-octave",
  "name": "Soft Octave",
  "nodes": [
    { "id": "up", "kind": "transpose", "inputs": ["phrase"], "semitones": 12 },
    { "id": "soften", "kind": "velocity", "inputs": ["up"], "gain": 0.5 },
    { "id": "mix", "kind": "merge", "inputs": ["phrase", "soften"] }
  ],
  "output": "mix"
}
```

Node and device identifiers accept one to 64 letters, digits, underscores or hyphens. The reserved input `phrase` carries the current layer or live keyboard. Each processor can read one or more earlier nodes, and each input can appear once per processor. A sequence must use `"inputs": []`. A graph with no nodes and `"output": "phrase"` passes the original notes through.

| `kind` | Additional fields in version 1 |
| --- | --- |
| `merge` | No additional fields |
| `transpose` | Integer `semitones` from −48 to 48 |
| `scale` | Pitch class `root` (0–11), a named `scale`, `Chromatic` or `Custom map`, and twelve root-relative `map` entries (0–11 or `null` to mute) |
| `random` | Integer `chance` (0–100%), `range` (1–24 semitones), `direction` (`up`, `down` or `both`), and integer `seed` (0–65535) |
| `chord` | One to six distinct `intervals` in semitones (−24 to 24) |
| `velocity` | `gain` from 0 to 2 |
| `range` | Integer MIDI notes `low` and `high` in ascending order (inclusive) |
| `accent` | `step` from 0.125 to 8 beats, `levels` with one to 32 gains from 0 to 2 |
| `delay` | `beats` from 0 to 16 |
| `gate` | `ratio` from 0.05 to 4 |
| `sequence` | `step` from 0.125 to 8 beats, `pitches` with one to 32 integer MIDI pitches or `null` rests, `gate` from 0.05 to 2 step lengths, `velocity` from 0.01 to 1 |

The app validates every import, including the version, unique identifiers, parameter bounds and acyclic connections. Device files can be up to 32 KiB. A graph's explicit `output` can reference any node or the original phrase.
