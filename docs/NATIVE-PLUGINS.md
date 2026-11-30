# Play and record a native instrument or effect

Open **Timeline → Native plug-in print** in the local studio to play an installed VST3 instrument with your keyboard, hear a mix through a VST3 effect, or print a MIDI part or WAV. On macOS, the companion also accepts installed Audio Unit components. The live signal returns to the browser before its protective limiter and WAV recorder.

## Start the local studio

1. Download and extract the complete CHROMAFORGE release ZIP on your music computer. In the extracted folder you should see `native`, `dist` and `README.md`. If working from a Git checkout, first run `npm ci` and `npm run build`.
2. Install 64-bit Python 3.11 or 3.12 matching the architecture of your plug-ins. Open the extracted **native** folder. On Windows, double-click **Open Studio.cmd**. On macOS, open **Open Studio.command**. On Linux, open a terminal in the extracted project folder and run `sh "native/Open Studio.command"`. Keep this terminal open while playing. If your file manager opens the launcher as text, use the terminal command for your system below.
3. On first launch, the picker shows two setup commands if the native audio dependency is missing. Open a terminal in the extracted project folder, paste both commands and let installation finish. Reopen **Open Studio**. The launcher uses the project's environment automatically.

   ```powershell
   py -3.12 -m venv .chroma-native
   .\.chroma-native\Scripts\python.exe -m pip install -r native/requirements.txt
   ```

   ```sh
   python3 -m venv .chroma-native
   .chroma-native/bin/python -m pip install -r native/requirements.txt
   ```

4. In **Instrument or effect**, choose an installed plug-in from the dropdown. You can paste its full path, select **Choose file** for a file, or select **Choose folder** for a directory ending in `.vst3` or `.component`. The list covers common installation folders and one vendor subfolder. Browsing works for other locations. Choose **Add insert effect** to include up to four more effects, then **Open studio**. Empty insert rows are skipped. Use Tab to move, the arrow keys to select, and Ctrl+Enter (⌘+Return on Mac) to open. A startup failure returns you to your selections with the reason.
5. The browser opens your local session. Open **Studio → Mixer → Live track effects** to monitor separate Studio parts. For a single instrument, master effect or print, open **Timeline → Native plug-in print**, expand **Live native monitoring** to play, or choose your MIDI or WAV source to print. Keep the launcher terminal open. If the browser stays closed, open the full private session link printed there. Press Ctrl+C in the terminal to finish. For an existing hosted project, export its project JSON from the hosted tab, then import it in this local tab.

### Start directly from a terminal

To open the picker, run `.\.chroma-native\Scripts\python.exe native/companion.py` on Windows or `.chroma-native/bin/python native/companion.py` on macOS or Linux. On machines without a graphical desktop or Python's Tk toolkit, pass a plug-in path directly. For example, Dexed can be opened with the command for your system.

   ```powershell
   .\.chroma-native\Scripts\python.exe native/companion.py --plugin "C:\Program Files\Common Files\VST3\Dexed.vst3"
   ```

   ```sh
   .chroma-native/bin/python native/companion.py --plugin "/Library/Audio/Plug-Ins/VST3/Dexed.vst3"
   ```

   On Linux, substitute your installed path, for example `"$HOME/.vst3/Dexed.vst3"`. On macOS you can also select a `.component` in `/Library/Audio/Plug-Ins/Components`. For a multi-plug-in bundle use `--name "Exact plug-in name"`. To begin with a saved native program, append `--preset "path/to/program.vstpreset"` or a matching `.aupreset`. The plug-in must support loading that preset.

## Play your first live part

1. Open the local studio with an instrument. Choose **Start audio**. For a hardware keyboard, choose **Connect MIDI**, select its input, and play a key to confirm MIDI activity. You can also use the computer or onscreen keys.
2. Open **Timeline → Native plug-in print → Live native monitoring**. Leave **MIDI layout** set to **Standard instrument** for an ordinary keyboard patch. Choose **Start live monitoring**. Return to the instrument or keep the panel open while you play.
3. Play a chord. The native instrument takes over the played synth. Its per-note MIDI events include velocity, bend, modulation, pressure and sustain. The backing mix stays audible and aligned. Expand **Plug-in parameters** and search for a control the vendor exposes, then adjust it while playing.
4. Choose **Record WAV**, play your part, let the release fade and choose **Finish WAV**. The studio downloads a stereo 16-bit PCM WAV from the master output. In **Your WAV recording**, choose **Download WAV** to retrieve the exact same performance again. Offline print below produces a 24-bit take you can place directly on a track.
5. **Mute native instrument** silences the native part while retaining the aligned backing. **Stop live monitoring** restores normal playing. **Panic** also ends monitoring and clears the live plug-in. Closing the studio releases the native session.

For an instrument with MPE enabled, choose **MPE lower zone · 15 members** before starting the monitor. The master is MIDI channel 1 and each note gets its own member channel, up to 15 simultaneous notes. Note pressure, CC74 slide and pitch travel independently. The host requests ±96 semitones of bend on each relevant channel. The vendor instrument must accept the requested range and zone. Older instruments often work best with the standard layout.

## Hear an effect while you play

1. Start the local studio with an audio effect as its first plug-in. Add any serial inserts in the launcher. Choose **Start audio** and open **Live native monitoring**.
2. Under **Effect input**, choose **Entire master mix** to process the played synth and all tracks, or **Played synth only · align backing tracks** to keep accompaniment dry. Choose **Start live monitoring**.
3. Play, adjust the exposed **Plug-in parameters**, or choose **Bypass native effects** to compare dry and processed sound at the same monitoring delay. Record the result using **Record WAV**. Stop the monitor before changing the input, buffer or chain.

### Read the timing display

The browser gathers stereo PCM into fixed blocks. A background browser worker streams blocks over an authenticated local WebSocket. A dedicated native worker runs one continuous plug-in instance per slot and sends each block back for playback at its predetermined audio-clock position. MIDI events carry sample offsets inside the block. Parameter changes arrive at block boundaries. The dry and backing paths are delayed by the selected buffer plus the sum of the plug-ins’ reported delays.

| Buffer | Buffered frames | Added time at 48 kHz, before plug-in delay |
| --- | ---: | ---: |
| Low latency | 768 | 16 ms |
| Responsive | 1,536 | 32 ms |
| Balanced | 4,096 | 85.3 ms |
| Large | 12,288 | 256 ms |

**Aligned monitoring delay** shows the total at your device’s current sample rate. Hardware input/output latency and any delay the vendor omits are additional. **Last block round trip** measures the time from sending a block to receiving its processed audio. **Missed blocks** counts responses that missed their playback deadline. A missing effects block plays aligned dry audio. A missing instrument block leaves the aligned backing audible. Repeated misses end monitoring and restore the browser mix. Try a larger buffer if the counter rises. If you change a setting that changes the reported delay, restart monitoring to realign the paths.

## Monitor up to four Studio tracks through native effects

Start the companion with an **effect** in its first picker row. The following insert rows run in their displayed order. Each selected Studio track owns an independent, persistent instance of this same chain, including its effect memory and exposed parameters. For example, drums and keys can use different tape-drive positions without sharing their audio or delay tails.

1. Open the local studio URL printed by the companion. With playback, recording and range audition stopped, go to **Studio → Mixer → Live track effects**. In **Tracks to monitor**, choose one to four internal tracks. Unfreeze a frozen track before selecting it. A track configured to send external MIDI must return to an internal instrument before its audio can enter the rack.
2. Choose **Monitoring buffer**, then **Start live track monitoring**. Start Studio playback. Use **Effect channel** to choose the part, then **Live parameter** and **Live parameter percent** to adjust one exposed control. Press Enter or leave the field to apply the value. **Bypass channel effect** crossfades that channel to its aligned dry signal. The other channels keep their settings.
3. Use **Record WAV → Finish WAV → Download WAV** to capture the live master, including changes you make during the performance. Use **Stop live track monitoring** to restore the ordinary signal path before changing the assigned tracks or buffer. A saved project retains the effect identity, per-channel parameter overrides and bypass choices. Select the matching installed chain and start the rack again when reopening the project. Projects with live monitor assignments use project format 15. A second installation needs support for that format to reopen the assignments. The desktop launcher’s vendor program supplies the original plug-in state. In a browser without the companion, **Live track effects** lists saved assignments and lets you remove individual ones.
4. For an offline master, stems or a portable session with the sound embedded, stop monitoring and use **Native track insert** on each desired Studio track. Choose **Use live channel settings** with the same companion chain, then choose **Print native insert** or **Replace printed insert**. This copies the saved parameter overrides into the print controls. The recording of a live knob gesture and a static offline print are different deliverables. Use the live master WAV when the timing of those gestures is part of the performance. To transfer the editable arrangement and its printed WAVs together, choose **Project → Export project bundle**.

### Read the monitoring delay

At startup the companion asks every instance for the total delay reported by its chain. The rack aligns the parallel tracks to the longest returned latency, plus the selected streaming lead. At the browser’s audio rate, the aligned delay in frames is **block size × lead blocks + maximum plug-in latency**.

| Monitoring buffer | Block size | Lead blocks | Lead at 48 kHz before plug-in delay |
| --- | ---: | ---: | ---: |
| Responsive | 512 | 3 | 32 ms |
| Balanced | 1,024 | 4 | 85.3 ms |
| Roomy | 2,048 | 6 | 256 ms |

A shorter native return gets the difference between its reported latency and the longest one. Sample and drum previews on a monitored Studio track feed that track’s insert. Dry Studio tracks and backing audio take the corresponding delay before they meet the compensated returns. The mixer then applies its channel controls, sends, groups and master processing. **Aligned monitoring delay** displays frames and milliseconds at the current rate. Select **Effect channel → Channel measurements** to view its **Plug-in delay**, **Last block round trip**, **Missed blocks** and **Effect output peak**. Round trip measures one block’s software transport time. The aligned delay excludes interface, speaker and driver latency. A plug-in’s intentional echoes and any unreported latency remain audible.

Only one native monitoring mode can own the companion at a time. Stop the single live instrument/master effect before opening the multitrack rack. A rack startup error releases partially opened streams. Stopping, using **Panic**, leaving the page, losing a required stream or encountering interrupted browser audio restores the ordinary mix. After recovery, start the rack again. If packets miss their playback deadlines, use a longer buffer. A setting that changes an instance’s reported latency requires a restart to calculate the new delay.

Live inserts here serve the Studio’s internal source tracks. A Timeline recording, send, group or external hardware return cannot host a separate rack instance. All channels in this rack share the selected chain identity; individual tracks can instead retain different **printed** chains for arrangement playback. External audio-driver loopback calibration, native plug-in sidechain pin routing, automation of native controls as a song envelope, and recall of arbitrary vendor state beyond the selected program and exposed controls require separate workflows.

## Print a synth part

1. Start the companion with an instrument. Record a phrase in CHROMAFORGE, or prepare a Standard MIDI File.
2. In the native panel, choose the phrase or MIDI source. Keep a short release after the final notes so reverberation and envelopes can fade.
3. Change any of the exposed controls and render. For a first test, use a single held note so it is easy to hear the result.
4. Audition the print. Download its WAV to keep a separate audio file, or place it on a timeline track and save the project. Once audio is printed you can play that audio on a device without the plug-in.

## Process a WAV

1. Stop the previous companion with **Ctrl+C**. Launch it again with the installed effect you want to use.
2. Choose the source WAV in the local panel. Start with a short, dry recording. For a delay or reverb, allow up to 15 seconds of tail to hear its decay.
3. Set the controls, render, and audition. Download the WAV or add it to the timeline. The input file stays intact.
4. To print an insert chain in one pass, launch with `--plugin "Dexed.vst3" --insert "Chorus.vst3" --insert "Delay.vst3"`, substituting actual installed paths. The first plug-in selects the source type (MIDI or audio). The following slots process audio in the order shown. Search the numbered controls in the panel and reprint. Up to four additional effects share the 512-control total. You can also feed any printed WAV into a different chain later.

## Open the vendor editor and keep the complete program

Add `--edit` to a launcher command to open the vendor’s native window on your desktop. Choose sounds, change plug-in-specific settings, and close the window when you are ready. If you selected inserts, their windows open in signal order. The companion captures each slot’s internal state and uses a fresh copy for every print. A plug-in needs to supply a working editor for this option.

Add `--save-program "My pads.cfprogram"` to keep those settings across sessions. Next time, launch with the same plug-ins and insert order and add `--load-program "My pads.cfprogram"`. The file contains the vendor state for every slot. It can include vendor-specific settings that the browser’s parameter list cannot represent. Only restore program files you trust. Sample-based plug-ins can still require their samples at their original locations.

A saved project carries the rendered take and its exposed print settings. Keep the separate native program with your project when it needs a vendor preset, library selection or hidden parameter. Reopen the program and recall the take’s exposed settings before reprinting.

## File and performance limits

- The companion can monitor the played synth, the master, or one to four individual Studio tracks. The Studio rack gives each selected track an independent stereo instance of the launcher’s chain. For offline playback on another machine, print the track or record the live return and include its audio in a project bundle. Native sidechain pins, surround buses, sample-accurate native-control automation and hardware latency calibration remain outside these monitoring modes.
- WAV inputs can be mono or stereo, 8–96 kHz, 16/24/32-bit integer PCM or 32-bit IEEE float. Output is PCM24 at the source rate and channel count for effects, stereo for instruments. Positive and negative full scale bound the encoded result. Reduce hot settings inside your plug-in if the print clips.
- One render supports up to 120 seconds including tails. WAV uploads have a 64 MiB limit. Split longer arrangements and print sections, leaving room for decay. MIDI programs accept up to 65,536 channel voice events in a 4 MiB request. SysEx is outside this workflow.
- Up to 512 advertised plug-in parameters are supported. Initial defaults come from the loaded native program. Parameter IDs and normalized control values may change with a plug-in update. Vendors can require a license, factory content or an account on your computer.
- The companion serves the studio and API from one loopback address with a per-launch key. It accepts no browser-supplied plug-in path. It only loads the native binary you selected in the desktop picker or specified on the command line. A plug-in executes with the permissions of your local user account. The worker isolates ordinary crashes from the server.

## Troubleshooting

| What you see or hear | What to do |
| --- | --- |
| The panel asks for a companion | Open the full session link from the terminal. The companion uses the private session link for live monitoring and printing. |
| The local port is already in use | Close the earlier process or launch with `--port 0`. The terminal will print the new address. Keep your usual port when you want to reuse browser-local projects. |
| The bundle will not load | Confirm the path, architecture, installation and license. A Windows DLL, CLAP, LV2 or VST2 plug-in requires another host. Multi-plug-in bundles may require `--name`. |
| The result is silent | Confirm that a synth received note-on events with nonzero velocity and that its preset generates sound. For an effect, audition the input WAV, check bypass/mix and output gain, and try a short dry source. |
| Live audio breaks up or the worker stops | Check **Missed blocks**. Stop, select a larger buffer, and restart. A crashed or stalled plug-in ends monitoring. An abandoned session expires after eight seconds of inactivity. |
| A render fails or times out | Read the terminal for the vendor error. Try a shorter source or a different supported plug-in. The companion terminates a worker after three minutes and accepts another render. |
| You need vendor-specific sample settings | Start the companion with `--edit` and `--save-program`, or load a compatible native preset with `--preset`. |

## Reproduce the native checks

From the source root, with the companion's Python environment active, run `python native/test_companion.py --fetch-fixtures`. This downloads the pinned upstream Dexed and CHOW Tape Model test plug-ins into a temporary folder, runs the real HTTP-to-native audio path, checks note onsets, tail length, parameter response, serial native inserts, opaque program recall, cancellation, continuous native block processing, live gain changes, reported delay and stereo output, then removes the fixtures. For a copy of the measured WAVs and JSON report, set `CHROMAFORGE_NATIVE_EVIDENCE` to a local output directory first. On macOS the test also temporarily installs the CHOW Tape Model Audio Unit in the user’s Components directory, validates it with auval and measures its rendered PCM. Existing fixture bundles can be supplied with `--fixtures /path/to/fixtures`.

To test the complete browser workflow on Linux, run `npm ci`, `npm run build` and `npx playwright install chromium`. With the companion’s Python environment active, run `python native/test_live_browser.py --dist dist --script scripts/verify-native-live.mjs --evidence native-evidence`. The probe starts real plug-ins, plays a keyboard chord through the studio, exercises live controls and bypass, and checks the downloaded WAV against its recording receipt. Set `CHROMAFORGE_LIVE_TEST_BUFFER=512:3` to test the Responsive buffer. This exercise uses keyboard events and browser audio capture. Physical MIDI and loudspeaker latency require a hardware session.

The optional runtime uses [Spotify Pedalboard](https://github.com/spotify/pedalboard) and the [websockets protocol implementation](https://websockets.readthedocs.io/en/16.0/). The release tests obtain [Dexed](https://github.com/asb2m10/dexed/releases/tag/v1.1.1) and [CHOW Tape Model](https://github.com/Chowdhury-DSP/CHOWTapeModel) from their pinned upstream distributions. Neither plug-in is part of CHROMAFORGE's factory library.

## Print a desktop effect on an individual Studio track

1. Open the desktop companion and choose an **effect** first. Optional serial effects follow that first slot. Open the instrument from the local link the companion prints.
2. Arrange a Studio synth, drum or sample part. In **Studio → Arrange → Song clip editor**, choose its clip from **Selected song region** and open **Native track insert**.
3. Choose an **Effect parameter** and set its **Parameter position (%)**. This is the normalized position of the vendor control. Each track keeps its own settings. Choose **Print native insert**.
4. Play the arrangement or render a master, group, track stem or beat selection. The printed audio enters the same mixer strip as the original instrument. Its track devices, automation, pan, fader, sends and group processing follow the print. The other Studio and Timeline tracks keep their own signals.
5. A/B the result using **Bypass printed insert** and **Use printed insert**. **Remove printed insert** restores the source. Studio undo restores a removed print. After changing notes, samples, instrument settings, tempo or arrangement length, **Replace printed insert** refreshes a stale result. The source plays until the refresh completes.
6. Choose **Project → Export project bundle**. It includes every printed WAV and the editable sources. Reopen that bundle in a different browser and the prints will play without the companion. A JSON project alone references locally stored audio. To change the sound of a print, reopen the corresponding desktop effect chain and original vendor program.

Each track can have a different printed chain. To switch the set of installed effects, save a portable bundle and reopen it under the desired companion. Rendering a replacement is explicit. The desktop host streams stereo 44.1 kHz audio through the serial chain, discards its reported sample delay once, and uses extra silent input to recover the final samples. The result is stereo float32. The panel displays the compensated frames. Dynamic latency changes and a mismatched plug-in selection abort the print. Intentional echo, filter phase and room onset remain part of the sound.

The limit is 108 seconds of arrangement plus 12 seconds of source and effect decay, with 96 MiB for shared frozen/printed audio. Beat-range exports crop interior printed audio at the right locator, so later source notes stay out of the selected range. Lengthening a selection to the song end retains its available recorded decay. Session clip launches and live keyboard performance play the original instrument. External MIDI output on a printed track must be disabled.

To reproduce the native track verification with CHOW Tape Model installed, use:
```sh
python native/test_track_browser.py --dist dist --effect /path/to/CHOWTapeModel.vst3 --evidence native-track-evidence
```
For the live rack, run `python native/test_rack_browser.py --dist dist --effect /path/to/CHOWTapeModel.vst3 --evidence live-rack-evidence`. It records two simultaneous parts with independent parameters and bypass, measures both channels in the downloaded WAVs, reopens the exported settings and checks that the companion released its workers.

The per-track print test uses the project's Playwright dependencies and its Chromium browser. Set `CHROMAFORGE_BROWSER` to select an installed Chromium executable. The test prints two differently adjusted effect returns, compares stereo channels, checks bypass and a beat-range render, then imports the bundle into an unauthenticated clean browser and compares the master WAV byte for byte.
