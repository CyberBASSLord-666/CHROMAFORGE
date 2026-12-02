# From a played idea to a portable sketch

This exercise follows CHROMAFORGE's focused workflow: choose a sound, capture a
short phrase, then keep the audio, editable notes and instrument settings. The
last section explains the engineering boundaries that make this smaller workflow
compatible with existing work.

Start in the default instrument. If you are continuing a Studio or Timeline song,
choose **Legacy workspace** and open it there. A focused sketch contains one
current sound and its phrase; the sketch importer rejects song content rather
than dropping tracks or recordings. [Product scope](../PRODUCT-SCOPE.md)

## Play a sound worth keeping

1. Choose **Start audio**. Play and release a displayed piano key, or use the
   computer key written on it. **Connect MIDI** opens the existing controller
   controls when you want to use a MIDI device. Start with a comfortable output
   level and check that notes end when released.
2. Choose **Browse sounds**. **Start here** offers a small selection from the
   existing library across bass, lead, pads, keys and organic sounds. Use the
   preview control to compare a sound, then select it. **Favorites** and
   **All sounds** keep the broader library available.
3. Return to the instrument and play a short musical idea. Move one of the four
   macros while listening, or drag the color field. The axis labels show which
   sound controls the field changes. **Edit sound** opens the existing detailed
   editor when the phrase needs a specific change.

Listen for the part's role: a clear attack for rhythm, enough sustain for a
melody, or a tail that leaves room before the next chord. The selected sound list
is a route into existing sounds; selecting it does not imply a new synthesis
algorithm or a new listening qualification. [Sound selection](../../src/focus/sounds.ts)

If audio was interrupted, use **Resume audio**. **Panic** releases held notes and
clears playback/effect tails. Neither a lit key nor a successful simulated MIDI
test establishes the latency of a physical controller and audio interface.

## Capture a phrase

1. In **Capture**, choose a tempo and a short **Loop length**: 1, 2, 4 or 8 bars.
   For this exercise, one bar at 120 BPM gives a brief phrase that is easy to
   compare. Choose **Count-in** if you want four audible beats before recording,
   and **Click** if you want a metronome.
2. Choose **Record**, play several notes, and release them. Choose **Stop phrase**
   to finish; a completed full pass can also enter playback automatically. Check
   that the phrase display contains the notes you intended.
3. Choose **Play phrase** and listen once. Use **Stop phrase** when finished.
   An **Overdub** adds another layer to this phrase. Keep the first exercise
   small enough that each layer has a clear purpose.
4. If one note needs correction, open **Phrase editor**. Make the smallest
   change that fixes the phrase, then replay it. Close the editor when you return
   to playing.

Forgot to record? Choose **Capture last take**. Review the recent playing window
and its sound before choosing **Open captured take**. Opening it replaces the
current sound and phrase. **Save copy and open take** retains a named copy first
when you want to keep the earlier idea. The recent-performance history begins
with live playing; it is not an archive of everything played in a previous tab.
[Capture behavior](../../src/capture/CapturePanel.tsx)

## Save the editable idea

Give the sketch a name you will recognize later, such as “Amber melody 120”, then
choose **Save sketch**. Open **Sketches** to find named saves, make a copy, import
a sketch or export it. A name can be edited before saving; read the success or
error message before closing the app.

A local save belongs to this browser profile and site origin. **Export sketch**
requests a JSON file containing the sound, phrase and supported controller/MIDI
and arpeggiator settings, including an embedded custom instrument when used.
Confirm the file in the browser's downloads list and keep it outside browser
storage. [Sketch file boundary](../../src/focus/sketch.ts)

The recovery status describes the last committed draft. A pending draft is not
yet durable. When a recovery banner appears, **Restore draft** returns to that
unfinished idea; save the recovered work to keep it as a named sketch. Do not
discard a draft you still need. If local storage fails, keep the open work and
export a sketch before leaving. Recovery supplements an intentional save and a
downloaded backup.

Opening a different sketch with unsaved changes offers **Keep editing**,
**Save and open**, or **Open without saving**. The choice is about replacing the
current editable idea. It does not delete another named save from the shelf.

## Take the idea into another music app

Stop phrase recording, then use the three controls in **Export**:

| File | Action | What to keep and check |
| --- | --- | --- |
| WAV | **Render phrase WAV**, then **Download WAV** in the recording window | The rendered sound: stereo 44.1 kHz, 24-bit PCM, one phrase pass and a four-second tail. Play the preview and check attacks, releases, effects and the final fade. |
| MIDI | **Export MIDI** | Editable note timing and supported expression/controller events. Import onto a MIDI instrument track, choose a sound there and compare it with the WAV reference. |
| Sketch JSON | **Export sketch** | Editable CHROMAFORGE state. Reopen with **Sketches → Import sketch** to continue with the same sound and phrase. |

MIDI carries performance information, not the CHROMAFORGE audio. Another
instrument's mapping and expression support can change the result. Keep the WAV
alongside the MIDI so the intended sound remains available. Keep the sketch when
you want to return to the original controls. [MIDI encoder](../../src/loop/midiFile.ts)

The phrase renderer uses a fixed four-second tail. Listen to its ending when a
sound has a long release or feedback. For an unconstrained played passage, use
**Record live WAV**, perform the part, allow its ending to fade and choose
**Stop WAV recording**. This uses the existing live-recording limits. A finished
WAV appears in the receipt and, when local storage succeeds, in **Recordings**.
Check the download separately from the local copy.

Rendering can be cancelled. Wait for a completed recording window before treating
the render as available; an error message or cancelled operation is not a file
handoff. The app does not publish or transfer these files to another DAW for you.
Import them in the receiving application's normal file workflow.

## Practice with the coach

Choose **Learn** for the three focused lessons:

| Lesson | Successful actions checked by the coach |
| --- | --- |
| Play your first note | Start audio, then play a note. |
| Record a phrase | Finish a recorded phrase, then play it. |
| Keep and export your idea | Save a sketch, finish a WAV render/recording, request MIDI export, then request sketch export. |

The WAV step observes the completed audio operation. Listening, downloading and
checking the final file location remain explicit parts of the exercise. A MIDI
or sketch export action means a download was requested; the browser determines
its final location. **Skip step** moves on without earning practice credit.
Earlier credit for the first-note and phrase lessons is retained, and the legacy
workspace keeps the full lesson browsing view. [Learning controls](../learning.md)

## Engineering walkthrough: preserve the foundations

The smaller interface does not need a second audio stack. These boundaries keep
the work focused while retaining existing behavior:

1. **Choose the workspace before loading its interface.** The bootstrap selects
   the focused view by default and legacy at `?workspace=legacy`. Native-launch
   credentials establish the legacy route before their fragment is consumed;
   recovery links preserve the workspace without forwarding the credential.
   Consume the credential synchronously before awaiting saved work or a dynamic
   interface import. A smaller startup graph must retain the existing guarantee
   that the launcher credential is gone from the address at document load.
   [Bootstrap](../../src/main.tsx) · [Routing](../../src/workspace.ts)
2. **Keep the music model; isolate the shelf.** Sketches use the existing
   `chromaforge.project` format. `parseSketch` rejects legacy tracks, recordings
   and device state before writes. Named-save and draft keys are separate from
   legacy sessions. Large payloads reuse the existing IndexedDB revision
   transaction with disjoint identifiers. A save can complete without stealing
   a newer selection, and a stale clear cannot erase a newer draft revision.
   [Persistence](../../src/focus/sketch.ts)
3. **Adapt the existing renderer.** `phraseRenderSession` builds a private
   one-track/one-scene/one-pass plan at the phrase tempo, preserving its sound
   and performance. Unity track/master gain and centered pan make this plan's
   routing explicit. `renderPhraseWav` delegates to the existing offline engine,
   forwards abort/progress and disposes resources in `finally`. The temporary
   plan is not written to a legacy song. [Adapter](../../src/focus/handoff.ts)
4. **Keep one progress registry.** The visible lesson list changes, while the
   combined registry retains earlier IDs and progress. Opening focused mode must
   not erase a paused legacy lesson, and returning to legacy must not erase a
   partially completed focused handoff. [Scoped catalog](../../src/learn/instrumentLessons.ts)
5. **Measure the screen the musician actually opens.** Startup schema 2 includes
   the selected dynamic workspace and required restoration modules with their
   static import closure. The report's top-level totals describe the default
   instrument. A small loader by itself cannot establish an equivalent startup
   reduction. [Measurement method](../ENGINEERING.md#local-checks-and-startup-measurement)

Run the relevant storage, render-adapter, MIDI, learning and routing tests while
changing those boundaries. At integration, run the complete model suite and
production build, then exercise actual browser controls and downloaded files.
Renderer lifecycle tests with a mocked offline method cannot establish audible
PCM correctness. Storage tests cannot establish a completed browser download.
An independent MIDI codec avoids relying only on a local writer/reader pair.
[Dependency decisions](../DEPENDENCY-DECISIONS.md)

Use the [verification record](../../VERIFICATION.md) for actual results, source
identity and remaining qualification limits. This walkthrough explains the
workflow and its implementation; it does not add a platform, hardware, latency
or listening-quality claim.
