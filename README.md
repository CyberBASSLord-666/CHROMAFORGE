# CHROMAFORGE

**Play a sound. Keep an idea. Take it with you.**

CHROMAFORGE is an expressive browser instrument for MIDI controllers, computer
keys and touch. The default experience concentrates on playing and shaping a
sound, recording or recovering a phrase, and exporting audio, MIDI and an
editable sketch. Synthesis, scheduling and recording run on your device.

[Open CHROMAFORGE](https://chromaforge-instrument.cyberbasslord-666.chatgpt.site) ·
[Download a release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest) ·
[Musician’s handbook](docs/HANDBOOK.md) · [Product scope](docs/PRODUCT-SCOPE.md)

## Play, capture and export

1. Choose **Start audio**. Play the onscreen piano, use the displayed computer
   keys, or choose **Connect MIDI** and select your controller. Release a note
   and listen to its tail. **Panic** clears held notes and effect tails.
2. Choose a sound, play it and shape the performance controls. The XY field and
   macro labels show which sound parameters move. **Sound design** opens the
   existing instrument editor when you want more detail.
3. In **Phrase looper**, choose the tempo and length, then **Record**. Play and
   release your notes, stop the take, and choose **Play**. If you played before
   recording, **Capture last take** previews a recent performance for recall.
4. Open **Sketches**, name the idea and choose **Save sketch**. The sketch keeps
   the sound, phrase and supported instrument/controller settings in this
   browser. Use **Export sketch** for a portable JSON backup.
5. Choose **Render phrase WAV** to make an audio file, or **Export MIDI** for
   editable notes and supported controller data. Listen in the recording window
   and choose **Download WAV**. Continue arranging and mixing in your DAW.

Open **Learn** for three short lessons: **Play your first note**, **Record a
phrase**, and **Keep and export your idea**. Their eight checked steps advance
when the relevant operation succeeds. Pause, skip or replay them at any time.
The original lesson identities and earlier practice credit are preserved.
[Focused walkthrough](docs/HANDBOOK.md#play-capture-and-export-an-idea) ·
[Learning controls](docs/learning.md)

## Choose the right file

| File | What it keeps | Where to use it |
| --- | --- | --- |
| Phrase WAV | The rendered audio, including the selected sound and supported processing. | A media player, an audio track, or an audio reference for your sketch. |
| Standard MIDI File | Notes, timing and supported controller/expression events. It does not contain the instrument sound. | A MIDI instrument track in another music application. Keep the WAV for comparison. |
| Sketch JSON | The editable phrase, patch and supported instrument settings. | Reopen in CHROMAFORGE’s focused instrument. Keep a downloaded backup alongside the audio and MIDI. |

Exports serve different purposes. A receiving MIDI instrument may interpret
expression differently. A successful browser download request does not confirm
where the operating system saved the file; check its downloads list.

## Existing songs and recordings

Choose **Legacy workspace** to open the previous application at
`?workspace=legacy`. Studio, Timeline, native companion controls, full project
import/export, recordings and the original 67-lesson/eight-course library remain
available for existing work. Legacy projects use their existing storage and
recovery paths. The focused sketch shelf is separate.

The focused importer rejects projects that contain Studio, Timeline or legacy
device-workspace content instead of silently losing tracks or settings. Open
those projects in the legacy workspace. Portable `.chromaforge` bundles also
belong there. Opening the instrument does not convert a song into a sketch.

Full-featured DAW development and Live Suite parity are retired goals. Legacy
systems receive compatibility and important fixes; they are not the active
feature-expansion roadmap. [Scope and compatibility policy](docs/PRODUCT-SCOPE.md) ·
[Open the legacy workspace](https://chromaforge-instrument.cyberbasslord-666.chatgpt.site/?workspace=legacy)

## Connect a Korg or another controller

Connect USB MIDI or route MIDI OUT into the interface’s MIDI IN. The device selector shows ports provided by the browser. Notes, velocity-zero note-offs, sustain, modulation, pitch bend, channel pressure and polyphonic pressure are supported. Open **MIDI Learn**, select a software control, then move an absolute CC knob or fader. Set the range, inversion and pickup. Assignments belong to the OS port ID and channel. Proprietary DAW modes and relative encoders require separate controller-specific support.

For hardware input, use the standalone HTTPS app or the local launcher. Permission denial, a missing device, disconnection, and a connected idle input have distinct status messages. When an embedded preview blocks MIDI, open the standalone page. Hosts that embed the app must allow the origin through Permissions-Policy and include MIDI delegation on the iframe. Onscreen and computer-key playing use the local audio engine independently. **Resume audio** recovers an interrupted context. **Panic** clears sounding notes, sustain and effects tails. [Connection guide](docs/HANDBOOK.md#connect-a-keyboard-or-korg-controller) · [Web MIDI access](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) · [MIDI permissions policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/midi)

## Sound and performance boundaries

The focused view reuses the existing 16-voice live instrument and sound library.
It includes synthesis, recorded instruments, controller expression, macros and
phrase overdubs; it does not add a new multitrack groove or song workspace.
Sound choices are starting points, not a guarantee of finished-record quality.

Keep the browser in the foreground while performing. Physical controller and
interface compatibility, end-to-end latency and sustained workloads require
checks on the actual devices. Browser emulation and software loopbacks do not
qualify a particular keyboard or interface. See the [verification record](VERIFICATION.md)
for the tested source, platform and scope; earlier release measurements do not
become new results merely because the interface changes.

## Install or serve the app

Download the CHROMAFORGE ZIP asset from [the latest GitHub release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest) and extract it. With Node.js 22.12 or later installed, double-click **Open CHROMAFORGE.cmd** on Windows or **Open CHROMAFORGE.command** on macOS. Keep the launcher window open while playing. You can also run the following in the extracted directory on Windows, macOS or Linux.

```sh
node scripts/play.mjs
```

Open [the local instrument](http://127.0.0.1:4173). The package includes the built application, source, documentation and tests. Its launcher uses Node’s standard library. Keep the same localhost port across upgrades to retain access to the same local saves.

For a source checkout, install the locked dependencies and build first.

```sh
npm ci
npm run build
npm start
```

Use `npm run dev` during development. For static hosting, serve the contents of `dist/` over HTTPS with the asset directory structure intact. Audio starts from an explicit user gesture. Keep the app in the foreground for performance because browsers may suspend background audio.

### Contributing and continuing development

Follow [the engineering guide](docs/ENGINEERING.md) and [repository instructions](AGENTS.md): prefer established libraries, SDKs and standard protocols; measure the affected behavior; implement and refactor in bounded iterations; update tests, documentation and relevant tutorials together. [Dependency decisions](docs/DEPENDENCY-DECISIONS.md) distinguish adopted packages from candidates that still require qualification. The [developer workshop](docs/lessons/engineering-iteration.md) explains the optional-panel refactor, modal keyboard lifecycle, strict independent MIDI checks, startup measurements and retention of WAV/cache evidence for audio regressions. `npm run measure:startup` reports the production build's static JavaScript/CSS payload using Vite's manifest.

## Sketch storage and project compatibility

Sketches reuse the existing validated project format while keeping their local
shelf, last-opened pointer and recovery drafts separate from legacy sessions.
Local saves belong to the current browser profile and origin. Private browsing,
cleared site data and unavailable storage can make them temporary; use
**Export sketch** for a copy outside the browser.

The legacy workspace retains project format 18 and the earlier compatible
formats, including sampled instruments and portable audio bundles. Its storage
limits and routing behavior are documented in the
[legacy project reference](docs/HANDBOOK.md#continue-an-existing-studio-or-timeline-project).
Existing projects are not rewritten just by entering the focused view.

An AudioWorklet generates the instrument sound. The live note path sends input
immediately, while phrase playback schedules against the audio clock. Canvas 2D
renders color from audible voice envelopes and measured output. Worklets, fonts
and bundled sound assets remain part of the standalone application.

## Development and release references

The [active roadmap](docs/PRODUCTION-ROADMAP.md) follows play → capture → export.
The [workflow comparison](docs/SUITE-WORKFLOWS.md) and
[device inventory](docs/SUITE-DEVICES.md) document the retired DAW comparison;
their unimplemented rows do not authorize new product scope.

Earlier releases and their evidence remain available:
[1.18.1 loading and interoperability](docs/releases/1.18.1.md),
[1.18 production tools](docs/releases/1.18.0.md), and
[1.15 songs and acoustic sources](docs/releases/1.15.0.md).
Use the [current release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/latest)
and [verification record](VERIFICATION.md) to distinguish published builds from
development work.

[Native compatibility guide](docs/NATIVE-PLUGINS.md) ·
[Platform checks](docs/PLATFORM-CHECKS.md) ·
[GitHub Actions](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) ·
[Third-party notices](public/licenses)
