# Recording Room

Room Upright, Pocket Bass and Studio Room Kit contain performances of acoustic instruments. Open the preset browser, choose **Recording Room**, then choose a name. Start audio and wait for the recordings to load. The preset's audition button plays a short phrase on the mapped keys. Saved projects using these factory presets load the same recordings from the app installation.

| Preset | What was recorded | Try this |
| --- | --- | --- |
| Room Upright | 28 piano strikes, 11 sampled pitches from MIDI 24 to 96, with a third recorded hammer dynamic on six middle-register pitches | Play MIDI 60, 64 and 67 together at velocity 48. Repeat at 85 and 115 to hear three different hammer attacks. |
| Pocket Bass | 30 plucked double-bass notes, 10 pitches from MIDI 28 to 59, with two separate performances per zone | Repeat MIDI 40 at velocity 55 to alternate the soft plucks. Alternate between velocity 55 and 90 to hear the two recorded dynamics. |
| Studio Room Kit | 32 drum and cymbal strikes on 13 keys, each with two dynamic layers. Kick, snare center and closed hi-hat also have round robins | Put kick on beats one and three, snare on two and four, then add quieter closed hats on the offbeats. |

The piano and bass choose the nearest sampled pitch between roots. Their outer zones transpose across the rest of the keyboard. Use the sampled ranges for their most natural sound. The kit triggers only the 13 keys below. MIDI numbers avoid the octave-label differences between controllers and DAWs.

| MIDI | Drum | MIDI | Drum |
| --- | --- | --- | --- |
| 35 | Alternate kick | 36 | Kick |
| 37 | Cross-stick | 38 | Snare center |
| 40 | Snare rimshot | 42 | Closed hi-hat |
| 43 | Low tom | 44 | Pedal hi-hat |
| 46 | Open hi-hat | 48 | High tom |
| 49 | Crash | 51 | Ride |
| 53 | Ride bell | | |

## Use and edit the samples

In **Design → Sample instrument**, choose a Recording Room pack. Load it for an editable copy of its zones and recordings, or download the ZIP. In another SFZ sampler, extract the ZIP first and keep the SFZ beside its **samples** directory. Use individual WAVs on audio tracks, in a drum rack, or in another sampler. The compact piano and bass editions use 22.05 kHz mono PCM. The compact drum kit uses 44.1 kHz mono PCM. All three use 16-bit WAVs and fit the browser's portable-instrument limit.

The separate **Room-Upright-Studio-Source.zip** and **Pocket-Bass-Studio-Source.zip** editions are for desktop SFZ samplers and audio editors. Their WAVs contain the complete, original stereo performance at 44.1 kHz, 16 bits, including the original decay and room sound. Their maps perform start alignment and level balancing during playback. The WAVs remain byte-identical to the pinned upstream recordings.

## Recording credits and provenance

Versilian Studios Chamber Orchestra 2 Community Edition supplies the Upright Nr. 1 piano and solo contrabass pizzicato. The collection credits Sam Gossner and Simon Dalzell for recording and Elan Hickler / Soundemote for sample cutting. The edition uses the original pitch centers from the collection's SFZ maps. Every pitched download includes the CC0 1.0 dedication and a source map listing the upstream path, Git object ID and SHA-256 digest for each original take. [Original collection](https://versilian-studios.com/vsco-community/) · [Pinned recordings](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) · [Pinned source maps](https://github.com/sgossner/VSCO-2-CE/tree/6dd651d55dde97fd4028699be9d4481f26917891) · [Included CC0 dedication](../public/licenses/vsco-2-cc0.txt)

Austin McMahon played the Virtuosity Drums kit at Virtuosity Musical Instruments in Boston. Versilian Studios published the recordings under CC0 1.0. Studio Room Kit blends close and overhead microphone recordings for the shells and uses the overheads for cymbals. Its Studio Source edition adds 32 stereo mixes and 50 individual microphone WAVs at the original 48 kHz, 24-bit resolution. Matched overhead and close-mic files retain the recording alignment. The longest cymbal decay runs over 14 seconds. Each download includes the license, credits and file-level source map. [Recording session and library](https://versilian-studios.com/virtuosity-drums/) · [Pinned source files](https://github.com/sfzinstruments/virtuosity_drums/tree/9f04cf9a734527edfbb0a4eee1f674e45bbf71bc)

To reproduce the pitched editions, obtain the pinned checkout above and run the following from the CHROMAFORGE repository with NumPy 2.3.5 and SciPy 1.17.0 installed. The script verifies the upstream and shipped compact PCM SHA-256 digests before rebuilding the compact ZIPs.

```sh
python3 scripts/prepare-recording-room.py /path/to/VSCO-2-CE --studio-dir /path/to/exports
```

To reproduce the stereo drum edition, point the following command at a Virtuosity Drums download cache and a separate output directory. Python 3, NumPy, SciPy, FFmpeg and FFprobe are required. A cold cache also requires curl and internet access. The reader checks the recording hashes and verifies the finished archive.

```sh
python3 scripts/prepare-room-kit-studio.py /path/to/virtuosity-cache /path/to/output
```
