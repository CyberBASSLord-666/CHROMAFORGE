# Session Steel

Session Steel plays a sampled steel-string acoustic guitar recorded by Meta Creative Audio. Try a held A2, then play a D3–A3–D4 chord with velocities near 35, 76 and 112. The instrument switches among three recorded picking dynamics. Repeating D3 alternates a take played on the open D string and one played on the A string.

| MIDI velocity | Captured playing dynamic |
| --- | --- |
| 1–48 | Soft pick |
| 49–96 | Medium pick |
| 97–127 | Hard pick |

The bank contains ten recorded pitches from E2 (MIDI 40) to C6 (84). Notes between them transpose the nearest root. D3, G3, B3, E4, A4 and D5 each include two independently recorded string positions per dynamic. E2, A2, G5 and C6 have one per dynamic. There are 30 key/velocity zones and 48 recorded performances in total.

## Sound source and permission

The upstream **Meta Steel Guitar** collection is dedicated to the public domain under CC0 1.0 Universal. The license text is included with each CHROMAFORGE distribution. The acoustic recordings were taken from the upstream 24-bit stereo WAV release. [Original recording collection and design notes](https://github.com/facebookincubator/Meta-open-sound/tree/514c926efecdb3c7812bf00eedf8e5c8d61dd681/systems/instruments/meta-steel-guitar) · [Original WAV release](https://github.com/facebookincubator/Meta-open-sound/releases/tag/meta-steel-guitar-v1.0.0) · [Included CC0 license](../public/licenses/session-steel-CC0.txt)

For the browser bank, the two source channels were averaged, downsampled from 48 to 24 kHz, and quantized to 16-bit PCM. A short onset taper and a 350 ms fade at the end of each retained tail keep the sample boundaries quiet. The relative performance levels were preserved with unity gain across the bank. Each take has an upstream WAV filename, its original SHA-256 and a shipped SHA-256 in the [source map](../public/multisamples/steel-session/source-map.json).

To reproduce the browser assets, download `meta-open-sound-meta-steel-guitar-wav.zip` from the original release, install the Python dependencies listed in the build script, and run:

```sh
python3 scripts/prepare-session-steel.py /path/to/meta-open-sound-meta-steel-guitar-wav.zip
```

The script verifies all 48 source and output hashes before it installs the regenerated WAVs.
