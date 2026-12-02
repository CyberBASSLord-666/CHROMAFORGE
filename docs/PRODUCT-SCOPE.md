# Product scope: play, capture and export

Approved direction, **1 December 2026**. This document replaces the earlier goal
of becoming a full-featured DAW or matching Ableton Live Suite. The comparison
documents remain historical references; they are not the active backlog.

## Product promise

CHROMAFORGE is an expressive instrument that helps a musician play a compelling
sound, keep an idea before it disappears, and continue working with that idea in
another music application. Its default experience follows one journey:
**play → capture → export**.

The primary musician uses a MIDI controller, computer keys or touch to write
instrumental phrases. They need responsive playing, useful sounds, a small amount
of phrase editing, dependable saving, and straightforward audio/MIDI export.
Completing a full arrangement, recording a band or mastering a record belongs in
their production application.

## Three useful capabilities

| Capability | Active scope | Quality to improve |
| --- | --- | --- |
| Expressive instrument | Existing synthesis and sampled sounds, preset discovery, virtual keys/pads, MIDI/MPE input, performance macros and sound-linked visuals. | Predictable notes and releases, helpful sound selection, meaningful mappings, device recovery and clear audio state. |
| Musical idea capture | Existing phrase recording, recent-performance capture, essential note editing, local sketches and recovery. | Keep what was played, distinguish recording from playback, make replacement explicit, and preserve a recoverable editable idea. |
| Portable handoff | Phrase WAV, Standard MIDI File and editable sketch export. | Complete files, correct timing and tails, understandable names, cancellation/error handling and independent reimport checks. |

The focused experience uses the existing audio engine, controllers, phrase model
and export foundations. It does not introduce a second synthesis engine or a new
general-purpose project format. Its sketch shelf and recovery records are
separate from the legacy session shelf.

The first focused screen uses one current sound and its phrase. It does not add a
new four-track groove workspace. Existing phrase overdubs remain available; a
future groove feature needs a concrete capture problem and a bounded design.

## What is no longer active development

- Full song arrangement, multitrack audio recording/comping and Timeline expansion.
- General native plug-in hosting, additional native insert locations and complex
  studio routing.
- Mastering suites, specialist restoration, broad new synthesis families and
  large sample-library hosting.
- Live Set reconstruction, Max-style extensibility and Suite feature parity.
- New demo-song or preset quotas, collaboration platforms and production-agent
  systems unrelated to the three core tasks.

These are scope decisions, not claims that existing features have disappeared.
The implementation already includes many of them. Preserve useful existing work
through the legacy workspace and repair important compatibility, data-loss,
security and accessibility problems there. Avoid new feature expansion unless
the user changes the product direction.

## Existing projects remain usable

**Legacy workspace** explicitly opens the previous application at
`?workspace=legacy`. It retains the Studio, Timeline, native companion controls,
project formats, recordings and full lesson library for existing work.

Opening the focused instrument must not overwrite a legacy last-session pointer,
recovery draft or saved song. A legacy song supplied to the sketch importer must
be rejected with an explanation and a route to the legacy workspace. Never drop
tracks, audio, timing maps or other unsupported state to make the import appear
successful. Existing lesson IDs and practice credit remain valid in either
learning view.

The default interface and the legacy workspace share the current Site audience.
Changing the product scope does not authorize a sharing-policy change.

## Acceptance demonstrations

These are release criteria, not claims of completed hardware or performance
qualification. Actual results and source identity belong in
[VERIFICATION.md](../VERIFICATION.md).

1. **Play a sound.** Start audio, choose a sound, play and release notes, shape a
   control, and exercise Panic/resume. Test real keyboard and touch controls. A
   hardware claim also requires the named physical controller and audio route.
2. **Keep an idea.** Record and replay a phrase, recall a recent performance,
   save a named sketch, close/reopen it, and check recovery after interruption.
   Verify the sound, notes, settings and existing legacy saves remain intact.
3. **Continue elsewhere.** Render the phrase WAV, export MIDI and export its
   sketch. Independently inspect/reimport the files. Check timing, channels,
   note-off/sustain, tails and supported expression. MIDI does not include the
   instrument sound; keep the audio reference with it.

Each changed workflow needs a current help section and an action-checked lesson.
Use focused local checks while iterating. Preserve the required release gates
and batch hosted runs because CI minutes are limited. A passed simulation does
not establish physical controller compatibility, audible latency or listening
quality.

## Decide what comes next

A change earns a place when it removes a serious obstacle to playing, retaining
or exporting an idea, improves a shared foundation for those tasks, or shows a
useful performance advantage in musician testing. Prefer established libraries,
SDKs and protocols behind small adapters. Record dependency choices and measured
limits before describing an integration as shipped.

Prioritize reliable controller interaction, capture fidelity, safe sketches,
audible sound quality and clear handoff. Additional workspaces or larger feature
counts are not evidence of progress against this product promise.

[Active roadmap](PRODUCTION-ROADMAP.md) · [Engineering practice](ENGINEERING.md) ·
[Musician’s handbook](HANDBOOK.md) · [Learning controls](learning.md)
