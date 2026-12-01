# Independent native chains, programs and automation

This walkthrough uses the local desktop companion and two installed VST3 effects, or Audio Unit components on macOS. Its goal is a two-track arrangement whose different native chains, complete programs and editable automation can be reopened and printed as portable audio. It does not require a particular vendor. Choose a gain, filter or other clearly audible exposed control for the automation example.

## Before the lesson

Open the desktop launcher from the extracted app package. If the launcher displays setup commands, complete those using the package's pinned native requirements. Prepare a short Studio arrangement with two internal tracks, such as drums and keys. Keep the arrangement under 108 seconds for the current native track-print workflow, which reserves a further 12 seconds for tails.

Native monitoring needs installed plug-ins and their licenses. Printed audio can travel to a computer without those plug-ins. A project stores vendor program data but does not copy plug-in binaries, licenses or referenced sample libraries.

## Lesson 1: give two tracks different live chains

1. In the desktop picker, select an effect in **Instrument or effect**. Add any serial effects with **Add insert effect**. This is the first chain.
2. Choose **Add independent track chain**. On the new tab, choose a different first effect and its optional inserts. You can authorize up to four chain identities, each containing one initial plug-in and up to four serial effects. Remove an unused extra tab with **Remove selected track chain**.
3. For vendor-specific presets or hidden settings, enable **Open vendor editors before starting**. Choose **Open studio**, make the settings in each vendor window and close that window to continue. The companion takes a complete program snapshot after the editor closes.
4. In the local browser tab, open **Studio → Mixer → Live track effects**. Stop playback before assigning tracks. Choose the first chain in **Chain for newly assigned tracks**, then check the first track.
5. Check the second track. Change **Effect chain for [second track]** to the second chain. Each checked track now shows its own chain selector.
6. Choose **Monitoring buffer**, then **Start live track monitoring**. Start the Studio arrangement. In **Effect channel**, choose one track and move an exposed control. Choose the other track and confirm its base settings remain independent.
7. Use **Bypass channel effect** to compare one channel's aligned dry and wet sound. The other channel remains active. **Channel measurements** displays the reported plug-in delay, software round trip, missed blocks and output peak for the selected channel.

**Expected result:** the two track assignments contain different chain identities; every track has its own persistent native instances and settings. The shared alignment accounts for the longest reported chain latency plus the streaming lead. Start with the Responsive buffer; the smaller Low latency option is a setting to evaluate on your computer, not a measured physical-latency guarantee.

**If a chain is missing:** a saved assignment displays **authorize in launcher**. Stop the companion and explicitly select that installed chain in the desktop picker. Importing a project cannot authorize a new native library path.

## Lesson 2: keep the complete vendor program

1. With monitoring stopped, choose an **Effect channel** and check **Keep full native program with project**. Newly assigned chains include the launcher's snapshot when it fits the supported limits.
2. Change an exposed parameter. The project keeps that override alongside the complete vendor bytes, including hidden settings that the browser cannot represent as sliders.
3. Save the project. Export a project bundle after printing if the original processed sound must play on a computer without the plug-ins.
4. Close the studio. Reopen the companion with the same installed chain identities and import the project. The restored assignment retains its saved vendor state, even if the launcher's current preset is different. Start monitoring explicitly to restore it into the authorized plug-ins.
5. To deliberately adopt the current launcher preset for one track, stop monitoring and choose **Use current desktop program** on that channel. This replaces that track's snapshot; the other track's saved program remains intact.

**Expected result:** a save/reopen preserves the complete opaque vendor state and exposed overrides. A recalled Timeline native print also restores its program for reprinting or single-instrument/master monitoring. Merely opening the project does not load native code.

Embedded programs support **2 MiB of decoded vendor state per chain**. The project permits **8 MiB across all serialized occurrences**, counting a program again when it appears in another assignment or print. The existing project metadata budget still applies. Oversized or malformed programs are reported, and data is not truncated. Keep a separate local `.cfprogram` and a printed WAV for programs that exceed the embedded allowance. Sample-based vendors may also need their sample files relinked in the vendor's own editor.

If a device cannot serialize its program within the separate 32 MiB local file limit, an ordinary launch still offers its desktop default and reports the missing snapshot. Explicit vendor-editor, load-program and save-program workflows stop on that error so configured state is never silently discarded.

## Lesson 3: automate a native control and hear it again

1. Under the selected **Channel effect**, open **Native parameter automation**.
2. Choose **Automated native parameter**. Use a control whose effect you can hear clearly, such as output level or filter position.
3. Enter beat `0`, percent `25` and **Linear to next point**. Choose **Add or replace native point**.
4. Add beat `4`, percent `70` and **Hold until next point**. Add beat `8`, percent `40` and **Hold until next point**.
5. Start native monitoring and play the **Studio arrangement**. The control moves from 25% to 70% between the first two points, stays there until beat 8 and then changes to 40%. Percent is the vendor's normalized control position; it is not necessarily a volume percentage or a decibel value.
6. Stop the arrangement while leaving the rack open. The base control is restored. Start again or seek to another song position. The scheduler chases the appropriate source-frame value and replaces future events from the previous transport position.
7. Choose **Edit** beside a point to copy it back into the editor fields, then **Add or replace native point** at the same beat to change it. **Remove** removes one point. **Remove native automation lane** removes the selected parameter's lane and restores its base control.

**Expected result:** the automation remains editable and survives a project save/reopen. It runs against Arrangement song time. Session clip launching does not run these song lanes. The normal parameter field holds the base value used before the first point and after the song stops.

Hold changes occur at their source sample. Linear interpolation runs in sample time between the mapped beat positions at a 128-frame resolution, about 2.67 ms at 48 kHz. Each chain supports up to 32 parameter lanes and 4,096 points. These are explicit scheduling limits; sample-accurate continuous vendor modulation is not claimed.

## Lesson 4: print the same program and curves

1. Stop live monitoring. Open **Native track insert** on the first track.
2. Choose its **Printed effect chain**, then **Use live channel settings**. This copies the full program, exposed controls and editable automation.
3. Choose **Print native insert**. The app renders the source track, maps its beat points through the arrangement tempo map, processes the native chain and compensates its reported delay once. The resulting stereo float WAV becomes the track's portable insert.
4. Repeat for the second track. Each print can use its own authorized chain.
5. Export a song master or stems. Export a **project bundle** to keep the editable sources, native settings and printed audio together. Open the bundle without the companion and play the printed arrangement.
6. If you change a source, native program, control or automation later, replace the affected print. The export notice identifies a print that no longer matches the live assignment. The original source remains available when a print is bypassed or removed.

**Expected result:** the live arrangement and native print use the same saved source-frame control schedule. The portable print preserves the resulting sound. Manual knob gestures that were never written as editable points belong only to a recorded live master WAV; copying the final knob value cannot recreate their timing. Some vendor devices include random state, free-running oscillators or other behavior that prevents byte-identical playback across fresh instances, so the control-schedule guarantee does not imply universal vendor PCM identity.

## Recovery and supported routes

- A lost stream, interrupted browser audio, failed startup or changed reported native latency ends monitoring and restores the internal route. Fix the cause and restart the rack; the saved assignments remain available.
- Increase the monitoring buffer if **Missed blocks** keeps increasing. The displayed software round trip excludes the physical interface, converters and speaker path.
- The current native rack processes up to four internal Studio source tracks. Native instances on Timeline recordings, group buses, sends or external hardware returns remain unavailable.
- The companion reports a stereo main input/output route. Native sidechain pins, auxiliary output buses and surround layouts are not implemented by this host. Browser-native routing capabilities elsewhere in the app do not add those vendor pins automatically.
- Single played-instrument/master monitoring and the multitrack native rack still have exclusive ownership of the companion. Stop one before opening the other.
- A companion without the required program or automation protocol is reported explicitly. Open the companion bundled with the matching app version before attempting those features.

## Reproduce the implementation checks

From the repository root, run the focused model tests:

```sh
node --import tsx --test tests/native-program-automation.test.ts tests/native-monitor-persistence.test.ts tests/native-live.test.ts tests/live-track-rack.test.ts tests/native-export.test.ts tests/native-performance.test.ts
```

From the `native` directory, run the isolated host contracts:

```sh
python -m unittest test_native_contracts test_picker
```

The Python contract suite uses an explicit deterministic gain/delay stand-in. It verifies complete binary-state fidelity, independent authorized selections, partial-startup cleanup, source-sample control events, changed-latency failure and exact live/offline PCM agreement for the fixture. It does not certify a third-party vendor binary or physical interface.

The development preview includes `/tests/browser/native-session.html`. **Run UI and state checks** exercises the production React selectors and native automation editor, version-18 save/reopen, path rejection, independent identities, block-size parity and transport stop behavior. The fixture catalog is labeled and does not connect to a real companion. The managed browser run passed all eight checks.

Actual installed-plugin regression tools remain in `native/test_companion.py`, `native/test_live_browser.py` and `native/test_rack_browser.py`. Run those separately on the intended platform. Physical controller, converter, round-trip latency and long-session endurance measurements require their own hardware acceptance session.
