# Bring a Live MIDI arrangement or clip into Studio

1. In Ableton Live 11 or 12, save the Set containing your MIDI performance in Arrangement View. For a single Session MIDI clip, drag the clip into Live’s browser to save an **.alc**.
2. Open **Studio → Import MIDI song → Choose MIDI or Live file** in CHROMAFORGE. Pick the **.als** Set or **.alc** Clip from disk. The preview runs locally.
3. Check the track list and warnings. Include the parts you want. Open **Edit sound** on each part and choose a Studio instrument. A Live Drum Rack suggests Studio’s GM kit. To play the pitches with another sample instrument and preserve their individual gate lengths, choose **Synth**.
4. Choose the source tempo or your project tempo and select **Import selected tracks**. If Studio already contains a song, review the proposed replacement before applying it.
5. Press Play in Studio, edit the notes, then choose **Project → Export JSON** for a portable project. To hear the arrangement in a file, choose **Export song → Render WAV**.

### What transfers

The importer reads audible MIDI arrangement tracks, key numbers, written velocities, individual note durations, clip positions and offsets, enabled loops, names, static tempo, unambiguous tempo steps, meter changes and named locators within the transferred time range. Clip repetitions are expanded into editable notes. A saved MIDI clip imports one cycle from its launch marker, plus an intro when that marker precedes the loop. A disabled note or clip is skipped. Consolidate ambiguous overlapping MIDI clips on a single Arrangement lane before importing. Group mute applies to the group's MIDI tracks. Track sounds and MIDI-channel parts can be selected in the same preview used for Standard MIDI Files. Live arrangements identify parts by source track.

Notes crossing an opening edge are retriggered at that edge. A clip or loop boundary trims the gate. Chance and velocity deviation use the written velocity on each pass, with a preview message. Arrangement import excludes alternate takes, Session launch state, audio, device chains, hardware routing and mixer automation. Live clip envelopes, grooves and per-note expression use the underlying written notes. A continuously automated source tempo prompts you to keep the project tempo. Render stems from Live to retain original devices, audio, modulation and mix.

A source file can occupy up to 12 MiB and its expanded XML up to 24 MiB. Studio accepts up to 256 four-beat bars and the source converter expands up to 32,000 notes. For larger Sets, export a shorter arrangement or individual MIDI clips. Audio-only clips report a message directing you to the source WAV. [Ableton’s guide to Live Clips](https://help.ableton.com/hc/en-us/articles/209071569-Using-Live-Clips-alc-files)

### Compatibility evidence

Real source documents were parsed, converted to Studio and checked through a JSON project save/reopen. An independent reader enumerated source playback windows in Python and calculated per-note digests from track, pitch, attack, release and velocity. The application matched those digests for all three files.

| Document | Source application | Tracks | Expanded note strikes | Length |
| --- | --- | ---: | ---: | ---: |
| Broom Bap.als | Live 12.2 | 6 | 1,591 | 240 beats |
| Classic Disco.alc | Live 12.2.7 | 1 | 80 | 16 beats |
| Colourfast Lead.alc | Live 11.3.11 | 1 | 37 | 68 beats |

The [qualification manifest](live-import-fixtures.json) records the original repository, revision, path and SHA-256 for each public test source. Obtain a local copy of a listed revision and run `node --import tsx scripts/verify-live-import.ts /path/to/file.als` from the project after `npm ci`. The distribution includes metadata and digests only. The audio, device files and musical contents remain with the original authors.
