# Print a native instrument or effect

The **Timeline → Native plug-in print** panel can turn a MIDI performance into stereo audio with a VST3 instrument or process an existing WAV through a VST3 effect. On macOS it also accepts an installed Audio Unit component. The plug-in runs on your computer in an optional companion. The result is a 24-bit PCM WAV you can audition, download and place on an audio track.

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
5. The browser opens your local session. Open **Timeline → Native plug-in print**, choose your MIDI or WAV source and render. Keep the launcher terminal open. If the browser stays closed, open the full private session link printed there. Press Ctrl+C in the terminal to finish. For an existing hosted project, export its project JSON from the hosted tab, then import it in this local tab.

### Start directly from a terminal

To open the picker, run `.\.chroma-native\Scripts\python.exe native/companion.py` on Windows or `.chroma-native/bin/python native/companion.py` on macOS or Linux. On machines without a graphical desktop or Python's Tk toolkit, pass a plug-in path directly. For example, Dexed can be opened with the command for your system.

   ```powershell
   .\.chroma-native\Scripts\python.exe native/companion.py --plugin "C:\Program Files\Common Files\VST3\Dexed.vst3"
   ```

   ```sh
   .chroma-native/bin/python native/companion.py --plugin "/Library/Audio/Plug-Ins/VST3/Dexed.vst3"
   ```

   On Linux, substitute your installed path, for example `"$HOME/.vst3/Dexed.vst3"`. On macOS you can also select a `.component` in `/Library/Audio/Plug-Ins/Components`. For a multi-plug-in bundle use `--name "Exact plug-in name"`. To begin with a saved native program, append `--preset "path/to/program.vstpreset"` or a matching `.aupreset`. The plug-in must support loading that preset.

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

- Each render loads the selected native instrument or effect and its optional serial inserts in a fresh worker process. CHROMAFORGE supports offline native printing with exposed parameters. Live native monitoring, sidechains, surround buses and sample-accurate native parameter automation require further host work.
- WAV inputs can be mono or stereo, 8–96 kHz, 16/24/32-bit integer PCM or 32-bit IEEE float. Output is PCM24 at the source rate and channel count for effects, stereo for instruments. Positive and negative full scale bound the encoded result. Reduce hot settings inside your plug-in if the print clips.
- One render supports up to 120 seconds including tails. WAV uploads have a 64 MiB limit. Split longer arrangements and print sections, leaving room for decay. MIDI programs accept up to 65,536 channel voice events in a 4 MiB request. SysEx is outside this workflow.
- Up to 512 advertised plug-in parameters are supported. Initial defaults come from the loaded native program. Parameter IDs and normalized control values may change with a plug-in update. Vendors can require a license, factory content or an account on your computer.
- The companion serves the studio and API from one loopback address with a per-launch key. It accepts no browser-supplied plug-in path. It only loads the native binary you selected in the desktop picker or specified on the command line. A plug-in executes with the permissions of your local user account. The worker isolates ordinary crashes from the server.

## Troubleshooting

| What you see or hear | What to do |
| --- | --- |
| The panel asks for a companion | Open the full session link from the terminal. A hosted tab or a loopback tab lacking the session key cannot render. |
| The local port is already in use | Close the earlier process or launch with `--port 0`. The terminal will print the new address. Keep your usual port when you want to reuse browser-local projects. |
| The bundle will not load | Confirm the path, architecture, installation and license. A Windows DLL, CLAP, LV2 or VST2 plug-in requires another host. Multi-plug-in bundles may require `--name`. |
| The result is silent | Confirm that a synth received note-on events with nonzero velocity and that its preset generates sound. For an effect, audition the input WAV, check bypass/mix and output gain, and try a short dry source. |
| A render fails or times out | Read the terminal for the vendor error. Try a shorter source or a different supported plug-in. The companion terminates a worker after three minutes and accepts another render. |
| You need vendor-specific sample settings | Start the companion with `--edit` and `--save-program`, or load a compatible native preset with `--preset`. |

## Reproduce the native checks

From the source root, with the companion's Python environment active, run `python native/test_companion.py --fetch-fixtures`. This downloads the pinned upstream Dexed and CHOW Tape Model test plug-ins into a temporary folder, runs the real HTTP-to-native audio path, checks note onsets, tail length, parameter response, serial native inserts, opaque program recall and cancellation, then removes the fixtures. For a copy of the measured WAVs and JSON report, set `CHROMAFORGE_NATIVE_EVIDENCE` to a local output directory first. On macOS the test also temporarily installs the CHOW Tape Model Audio Unit in the user’s Components directory, validates it with auval and measures its rendered PCM. Existing fixture bundles can be supplied with `--fixtures /path/to/fixtures`.

The optional runtime uses [Spotify Pedalboard](https://github.com/spotify/pedalboard). The release tests obtain [Dexed](https://github.com/asb2m10/dexed/releases/tag/v1.1.1) and [CHOW Tape Model](https://github.com/Chowdhury-DSP/CHOWTapeModel) from their pinned upstream distributions. Neither plug-in is part of CHROMAFORGE's factory library.
