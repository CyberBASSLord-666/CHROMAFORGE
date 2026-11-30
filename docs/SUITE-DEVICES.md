# Live 12 Suite device and content inventory

This inventory compares CHROMAFORGE 1.17 with Ableton Live **12 Suite**, including changes in the 12.4 release series. Updated November 30, 2026. The versioned manual is the baseline. Ableton’s current edition-comparison page describes Live 13. A Live 13 feature, a store listing, a device’s minimum host version and an entitlement to a particular Live 12 Pack are four different pieces of information. [Live 12 manual](https://www.ableton.com/en/live-manual/12/toc/) · [Live 12 release notes](https://www.ableton.com/en/release-notes/live-12/) · [Current edition comparison](https://www.ableton.com/en/live/compare-editions/)

The tables account for all **13 instrument entries, four Rack types, 42 native audio effects, eight native MIDI effects and 18 core Max devices** in the relevant manual chapters. The remaining sections cover clip tools and named downloadable factory content. Similarities describe a musical task musicians can perform in CHROMAFORGE. Device code, preset formats and Pack sound libraries remain specific to their hosts.

## Instruments and Racks

| Live 12 instrument | What the CHROMAFORGE musician can do |
| --- | --- |
| Analog, Drift | Play a two-oscillator subtractive synth with poly/mono/legato, glide, sub, noise, filter, envelopes, modulation and expressive input. Their oscillator models, modulation architecture and presets are specific to Live. |
| Operator | Design and play two-operator FM with carrier/modulator ratios and FM depth. Live’s four-operator algorithms and Operator presets have no loader here. |
| Meld | Layer oscillators and map macros. Meld’s macro oscillator models and modulation matrices have no counterpart. |
| Wavetable | Both oscillators support band-limited wavetable playback. Scan original or imported periodic WAV frames using the position knob, LFO or recorded automation. Live’s tables, modulation matrix and preset format remain separate acceptance targets. |
| Drum Sampler, Impulse | Map independent WAV samples to up to 16 custom keys on each Studio drum track. Combine them with General MIDI kit sounds, audition pads, sequence either drum clip type and render master or stem WAVs. Per-pad processing chains and the Live playback models remain distinct. |
| Simpler, Sampler | Audition and edit a short sample with gain, crop, reverse and transposition. Build a two-to-eight-pad slice instrument, edit transient boundaries, play it from MIDI and sequence its cuts. Play the chromatic Session Steel factory instrument with three recorded velocity layers and alternate takes. Build custom instruments from up to 32 WAV recordings across 64 key/velocity zones. Up to eight independently mapped layers sound together. Each zone supports rooted playback, alternate takes, level, trim and independent loop bounds. Sustain loops play into the recording’s tail after release. Continuous loops cycle through the amplitude release. Transfer the complete native sample map or exchange the documented SFZ subset with its WAVs. Separate release-triggered sample regions, a per-voice modulation matrix and additional sampler formats remain open. [Sample instrument guide](HANDBOOK.md#build-a-sample-instrument) |
| Collision, Electric, Tension | Play a pitched delay-line string with finger, plectrum and hammer excitation, adjustable contact position, damping, decay and sympathetic resonance. String Workshop includes eight original programs. Tine/reed electronics, bowed strings, body resonators and mallet-object modeling remain distinct Live capabilities. |
| External Instrument | Route a Studio synth track to a named MIDI output, use a standard channel or an exclusive MPE zone, and capture hardware audio in the Timeline. Integrated hardware returns with calibrated audio latency remain open. |

[Live 12 instrument reference](https://www.ableton.com/en/live-manual/12/live-instrument-reference/)

| Rack type | CHROMAFORGE coverage |
| --- | --- |
| Instrument Rack | Layer independently patched Studio tracks and launch a scene. Nested device chains, per-key and velocity zones, and chain selection within one instrument are absent. |
| Drum Rack | Assign up to 16 independent samples on each drum track. Each pad has gain, tuning, stereo pan and a switchable resonant low-pass filter and can share one of eight choke groups. Play or sequence the kit, freeze it, and render it in masters and stems. Per-pad insert instruments, sends/returns and extractable chains remain open. [Drum rack guide](SAMPLE-DRUM-RACK.md) |
| Audio Effect Rack | Order up to eight Studio track inserts with per-device and whole-strip bypass, alongside patch effects and channel EQ/compression. Filters, auto pan/tremolo and saturation save with the project and render in masters and stems. Parallel audio chains, nested racks and Rack Variations remain gaps. |
| MIDI Effect Rack | Create serial and parallel MIDI processors in the device workshop. Play pitch, velocity, accent and key-range branches live, or generate and transform a phrase before applying it. Nested rack instances and third-party device formats remain open. |

[Live 12 Rack reference](https://www.ableton.com/en/live-manual/12/instrument-drum-and-effect-racks/)

## Native audio effects

| Live 12 device or devices | Closest implemented operation and remaining difference |
| --- | --- |
| Auto Filter | Insert a resonant low-pass, high-pass, band-pass or notch filter on a Studio synth, drum or sample track. Set frequency and Q, reorder and bypass it. The synth also has a filter envelope and LFO. Envelope-following, drive/circuit models and dedicated insert-filter automation remain gaps. |
| Auto Pan-Tremolo | Insert auto pan or tremolo with sine/triangle shape, depth, phase and free-rate or beat-synced motion. Playback and exports follow the conductor, including tempo ramps and range starts. Live’s additional curve shaping, stereo modes and device presets remain distinct. |
| Channel EQ, EQ Three, EQ Eight | Use the three-band strip or the additional eight-band parametric track EQ. Each band has frequency, gain where applicable, Q, type and bypass. The response display follows all enabled bands. EQ Three’s crossover and kill behavior, independent mid/side EQ and device preset interchange remain open. |
| Compressor, Glue Compressor, Limiter | The Studio channel compressor has threshold, ratio, attack, release and makeup, and the output chain provides peak protection. External sidechain selection, Glue’s bus-circuit model and the full Limiter controls remain gaps. |
| Chorus-Ensemble, Delay, Echo, Filter Delay | Shape a synth with chorus and tempo-synced delay. Studio also has a post-fader, tempo-synced echo return shared across tracks. Echo’s character/modulation, Filter Delay’s independently filtered delay paths and user-insertable devices remain gaps. |
| Reverb, Hybrid Reverb | Add reverb to a patch or send several Studio tracks through a shared stereo convolution room. Hybrid Reverb’s selectable IRs, combination modes and extensive algorithm controls are absent. |
| Saturator, Overdrive, Dynamic Tube, Pedal, Amp, Cabinet, Roar | Insert soft saturation on a Studio track with drive, dry/wet and output gain, before or after other inserts. The synth also has drive. Selectable guitar amps, cabinets, pedals, tube models and Roar’s multistage modulation and feedback routing remain gaps. |
| Utility | Track gain, pan, stereo width and mono width settings cover routine level and image adjustments. Utility’s full channel modes, bass-mono section and phase controls are absent. |
| Looper | Record MIDI phrases with overdub and capture/comp audio on the Timeline. Continuous sound-on-sound audio looping with Looper’s transport and feedback remains a gap. |
| Beat Repeat, Drum Buss, Gate, Multiband Dynamics | Drum programming and the channel compressor are available. There is no beat-reordering insert, drum transient/bass processor, signal gate or multiband dynamics processor. |
| Corpus, Resonators, Spectral Resonator, Spectral Time | Dedicated resonator banks, physical resonator effects, spectral freezing and spectral delay are absent. |
| Auto Shift, Grain Delay, Shifter, Vocoder | Use granular playback to fashion a texture from a selected sample position, with independent grain pitch, size, density and spray. Real-time pitch correction and harmonization, a feedback grain-delay insert, a frequency/ring shifter and carrier/modulator vocoding remain open. |
| Phaser-Flanger, Redux, Erosion, Vinyl Distortion | Dedicated modulation, sample-rate/bit reduction, erosion and vinyl models are absent. |
| External Audio Effect | Local input capture is available. A compensated external hardware send/return insert is absent. |
| Spectrum, Tuner | The master spectrum displays measured stereo levels on a log-frequency axis. The monophonic chromatic tuner reports pitch and cents with a configurable 400–480 Hz A4 reference. Live device-specific modes, presets and metering behavior need independent comparison. |

The index uses the Live 12 names. Old Sets can contain legacy devices with other names, including Auto Pan, Chorus, Phaser, Flanger, Simple Delay, Ping Pong Delay and Frequency Shifter. Their replacements or revised versions appear above. [Live 12 audio effect reference](https://www.ableton.com/en/live-manual/12/live-audio-effect-reference/) · [Live 12 release notes](https://www.ableton.com/en/release-notes/live-12/)

## MIDI effects and clip tools

| Live 12 MIDI effect | CHROMAFORGE coverage |
| --- | --- |
| Arpeggiator | A live arpeggiator has direction, rate, octave range and gate. |
| Chord, Scale, Pitch | Chain nine chord voicings or custom signed intervals, a named scale or twelve-key remap (including muted keys), and transpose. Play the incoming-note graph or print its output into an editable phrase. Live device preset interchange remains open. |
| Velocity, Note Length | Control performance velocity, edit individual gates and velocities, or shape a group of notes. Real-time MIDI insert curves and retrigger modes remain gaps. |
| CC Control | MIDI Learn receives and maps CCs with range, inversion and pickup. Performer gestures can be captured and exported. The local keyboard can send modulation and sustain on an explicitly selected output. A general-purpose outgoing CC sequencer or automation insert is absent. |
| Random | Set chance, pitch range, direction and seed for a Random pitch processor in the MIDI workshop. The generated note retains its release and expression routing. Live Random device interchange remains open. |

[Live 12 MIDI effect reference](https://www.ableton.com/en/live-manual/12/live-midi-effect-reference/)

Clip generators and transformations are a separate Live feature. The Live 12 reference lists these tools. CHROMAFORGE provides its own Pattern maker, scale and pitch edits, note duplication, grid quantization, swing, time stretch and velocity shaping. The two products do not share a MIDI-tool host or algorithms.

| Live clip tool group | Names in the versioned manual |
| --- | --- |
| Transformations | Arpeggiate, Chop, Connect, Glissando, LFO, Ornament, Quantize, Recombine, Span, Strum, Time Warp, Velocity Shaper |
| Generators | Rhythm, Seed, Shape, Stacks, Euclidean |

[Live 12 MIDI Tools](https://www.ableton.com/en/live-manual/12/midi-tools/)

## Max for Live

Live 12 Suite includes a device runtime, a patch editor and a Live Object Model for building instruments, effects and tools. CHROMAFORGE has a project-portable MIDI workshop with a bounded graph editor, live transformations and phrase generators. Its Web Audio engine runs the built-in DSP. Loading `.amxd` devices, editing Max patches and running third-party Max libraries remain gaps. [Max for Live in Live 12](https://www.ableton.com/en/live-manual/12/max-for-live/)

| Core device family | Named devices | CHROMAFORGE coverage |
| --- | --- | --- |
| Drum Synths | DS Clang, DS Clap, DS Cymbal, DS FM, DS HH, DS Kick, DS Snare, DS Tom | The synthesized GM kit produces individually identified percussion voices. The DS synth models and their per-pad editors are absent. |
| Audio and control | Align Delay, Envelope Follower, LFO, Shaper | A patch LFO and synth envelopes can modulate sound. Global device modulation, arbitrary breakpoint shaping, envelope-following of a chosen audio input and routing alignment are absent. |
| MIDI and expression | Envelope MIDI, Expression Control, MIDI Monitor, MPE Control, Note Echo, Shaper MIDI | MIDI diagnostics, pressure, bend, sustain and learned controls cover performance and troubleshooting. Max parameter mappings, a general MIDI echo, MPE remapping and arbitrary MIDI shapes are absent. |

[Core Max for Live device reference](https://www.ableton.com/en/live-manual/12/max-for-live-devices/)

### Devices delivered as Packs

These downloads extend a Live 12 installation. The local synth, sampler, phrase recorder, macros, visual field, Pattern maker and song transport overlap with selected musical uses. None of the listed Ableton Packs, Max patches or their factory presets ships in CHROMAFORGE.

| Pack | Named devices or tools in the published description |
| --- | --- |
| Granulator III | Studio sample clips can hold a position within each trim or slice and layer two or four grains with adjustable size, spray and independent pitch. MIDI slice pads, freeze and stems share that sound. Chromatic note envelopes and continuous position scanning remain open. [Granular playback guide](HANDBOOK.md#turn-a-sample-into-a-granular-texture) · [Pack](https://www.ableton.com/en/packs/granulator-iii/) |
| Expressive Chords | Expressive Chords, a chord-set performance device. [Pack](https://www.ableton.com/en/packs/expressive-chords/) |
| Sequencers | Step Arp, SQ Sequencer, Rhythmic Steps, No Rules. [Pack](https://www.ableton.com/en/packs/sequencers/) |
| MIDI Tools by Philip Meyer | Polyrhythm, Phase Pattern, Stages, Retrigger, Slice Shuffler. [Pack](https://www.ableton.com/en/packs/midi-tools/) |
| Generators by Iftah | Patterns, Sting. [Pack](https://www.ableton.com/en/packs/generators-by-iftah/) |
| Performance Pack | Performer, Variations, Arrangement Looper, Prearranger. [Pack](https://www.ableton.com/en/packs/performance-pack/) |
| Inspired by Nature | Vector FM, Vector Grain, Vector Delay, Vector Map, Emit, Bouncy Notes. [Pack](https://www.ableton.com/en/packs/inspired-nature/) |
| Creative Extensions | Bass, Poli, Melodic Steps, Pitch Hack, Gated Delay, Color Limiter, Re-Enveloper, Spectral Blur. [Pack](https://www.ableton.com/en/packs/creative-extensions/) |
| CV Tools | CV Instrument, CV Triggers, CV Utility, CV Clock In, CV Clock Out, CV In, CV Shaper, CV Envelope Follower, CV LFO, Rotating Rhythm Generator. Physical CV operation requires suitable audio-interface hardware. [Pack](https://www.ableton.com/en/packs/cv-tools/) |
| Convolution Reverb | Convolution Reverb, Convolution Reverb Pro, IR Measurement Tool. [Pack](https://www.ableton.com/en/packs/convolution-reverb/) |
| Additional single-device Packs | Microtuner, PitchLoop89, Surround Panner. [Microtuner](https://www.ableton.com/en/packs/microtuner/) · [PitchLoop89](https://www.ableton.com/en/packs/pitchloop89/) · [Surround Panner](https://www.ableton.com/en/packs/surround-panner/) |
| Building Max Devices | The published tour names Filler, Snipper, Bell Tower and Macro Knob, alongside lesson Sets and example patches. [Pack](https://www.ableton.com/en/packs/building-max-devices/) |

## Stock sounds and licensed content

**Core Library** is installed with Live. It includes device presets, Instrument and Drum Racks, samples, MIDI and audio clips, and templates or examples. Optional factory Packs supply further recordings, multisamples, kits and Sets. CHROMAFORGE includes original synth programs, an original synthesized GM percussion kit, seven native sessions including Last Train Through Lehi, The Long Way Back and the MPE duet Tidal Thread, and 12 original downloadable multitrack MIDI arrangements. The 3,092-program collection includes eight physically modeled String Workshop sounds, recorded steel-string guitar, upright piano, plucked double bass and an acoustic drum kit. [Recorded sources and mapping](SESSION-STEEL.md) Its sample pool, mic recorder and project bundle let musicians bring their own original recordings. Ableton’s recordings, Rack presets, Sets and `.alp` installer remain outside that library. [Core Library](https://help.ableton.com/hc/en-us/articles/360000776490-The-Core-Library) · [Using Packs](https://help.ableton.com/hc/en-us/articles/209072029-Ableton-Live-Pack-FAQ)

| Factory-content family | Named Live 12 Packs |
| --- | --- |
| Drums, keyboards and rhythm-section recordings | Drum Booth, Drum Essentials, Electric Keyboards, Grand Piano, Guitar and Bass, Latin Percussion, Session Drums Club, Session Drums Studio, Synth Essentials |
| Scoring and voices | Brass Quartet, String Quartet, Upright Piano, Expressive Choir, Orchestral Strings, Orchestral Brass, Orchestral Mallets, Orchestral Woodwinds |
| Beats and production styles | Beat Tools, Build and Drop, Chop and Swing, Drive and Glow, Glitch and Wash, Punch and Tilt, Skitter and Step |
| Sound design and cinematic palettes | Drone Lab, Mood Reel, Voice Box |
| Additional Live 12 catalog entries | Golden Era Hip-Hop Drums, Trap Drums, Lost and Found, The Forge |

Ableton identifies the first four rows in its Live 12 factory-Pack update ledger. The individual catalog entries identify edition coverage for the final row. Drum Essentials and several other Packs are shared with lower editions. Counting shared Packs again as Suite exclusives would inflate the comparison. [Live 12 updated Factory Packs](https://help.ableton.com/hc/en-us/articles/12955161906076-Updated-Packs-in-Live-12) · [Golden Era Hip-Hop Drums](https://www.ableton.com/en/packs/golden-era-hip-hop-drums/) · [Trap Drums](https://www.ableton.com/en/packs/trap-drums/) · [Lost and Found](https://www.ableton.com/en/packs/lost-and-found/) · [The Forge](https://www.ableton.com/en/packs/forge/)

**Content boundaries.** Installing a Pack can add dozens of named presets or thousands of audio files; those individual media filenames are outside this device and Pack inventory. Some Packs also supply tutorial devices or underlying patches that Ableton does not identify individually in its public catalog. Account history affects access. The separately marketed **Session Drums** store bundle and discontinued **Session Drums Multimic** must be distinguished from the **Club** and **Studio** factory entries. Paid partner products, free community downloads, Push hardware entitlements and separately purchased partner libraries do not automatically come with Live 12 Suite. [Pack catalog](https://www.ableton.com/en/packs/) · [Session Drums](https://www.ableton.com/en/packs/session-drums/) · [Retired Packs](https://help.ableton.com/hc/en-us/articles/13066410370588-Discontinued-Ableton-Packs) · [Download archive](https://www.ableton.com/en/packs-download-archive/)

The discontinued **Max for Live Essentials** download included Bass, Poli, Multi, Buffer Shuffler 2.0, Pitch Drop, Arp, MonoSequencer, Instant Haus, NoteEcho, MAP8, LFO, MultiMap, XYPad, Envelope, Envelope Follower and older Drum Synths. Some names recur in current devices or in Creative Extensions. The discontinued **Probability Pack** included Melodic Probability, Rhythmic Probability, Step Divider, Dr. Chaos and Probability Arp. These historical examples help identify older Sets and avoid double-counting legacy items as new Suite devices. [Max for Live Essentials](https://www.ableton.com/en/packs/max-live-essentials/) · [Probability Pack](https://www.ableton.com/en/packs/probability-pack/)
