# CHROMAFORGE verification

## Version 1.19.0 — focused instrument candidate

The default application now follows **play → capture → export**. Studio,
Timeline and native hosting remain available through **Legacy workspace**. The
focused sketch shelf, recovery namespace and learning view preserve the previous
workspace's saved state. No project codec, MIDI codec or DSP engine was replaced.

### Current local evidence

The integrated local candidate passed **698/698 tests**, with no failures,
skips, cancellations or TODOs, using Node **24.22.3**. The application TypeScript,
module-path checks and production build passed. The full suite includes 46 added
checks for focused sketch persistence/import, renderer lifecycle, sound discovery,
learning compatibility, routing and startup-graph accounting. The final model run
took 128.606 seconds. See [local evidence](docs/evidence/focused-1.19.0-local.json).

The six new focused browser scenarios collect and typecheck. Together with the
existing legacy suite, **288 scenarios in 131 files** collect without skipped
assertions or altered retries. Existing navigations explicitly choose the legacy
workspace; its feature assertions remain intact. The packaged Windows Edge and
macOS WebKit selection includes all six new focused cases, alongside its prior
133 cases. Collection and typechecking do not establish browser execution.

During candidate integration, actual managed Chrome UI checks completed:

- Clearing and replacing the editable sketch name without crashing the instrument.
- Audio start, computer-key phrase recording, replay and named sketch save.
- A three-note phrase rendered to stereo **44.1 kHz / 24-bit PCM**, **6.0 seconds**
  for one 120 BPM bar plus the four-second tail. The receipt's analysis reported
  **-22.1 LUFS**, **-10.4 dBTP** estimated true peak and **-10.4 dBFS** sample peak.
- Completed WAV, MIDI and portable-sketch download requests. The first file import
  check was interrupted; that observation is not counted as a completed import.
- All three focused lessons completed their actual play/record/replay/save/export
  actions, including **4 of 4** handoff steps and modal lesson guidance.
- An edited name and selected Subduction patch recovered into a second tab, saved,
  and survived reopening. This exercises the real persistence UI; it is not a
  claim that a browser can recover an uncommitted last live gesture.
- The legacy entrance opened Studio and Timeline controls at `?workspace=legacy`.
- A **390 × 844 CSS-pixel iframe** (375-pixel content width after the scrollbar)
  showed the narrow layout without horizontal document overflow. Its export cards
  stacked vertically and remained usable. This is a responsive-layout observation,
  not physical phone or touch-hardware qualification.

These observations were taken while integrating the candidate. Final checksum
and platform qualification are established by the release workflow, not inferred
from the earlier development preview or previous release results.

### Loading and reuse

The [schema-2 startup report](docs/evidence/startup-1.19.0.json) counts the complete
selected boot path, including required dynamic workspace/restoration imports.
The default instrument loads **894,243 raw JavaScript bytes / 297,459 per-file gzip
bytes**; legacy loads **1,100,014 / 366,592**. Default CSS is **76,035 / 18,847**.
Compared with the 1.18.1 default JavaScript graph, the focused route saves
**195,794 raw bytes (17.96%)** and **60,947 gzip bytes (17.01%)**. Fonts, audio
assets and deferred optional panels are excluded; startup time, total distribution
size, memory and physical audio latency were not newly benchmarked.

The dependency versions and all **86 dependency components** are unchanged. The
standard CycloneDX inventory identifies application version 1.19.0. This is not a
new advisory audit; the previous audit retains its own date and source scope.

### Release gates and limits

The [first 1.19.0 candidate](docs/evidence/1.19.0-rejected-candidate.json), commit
`244c59d7e8ca7b441fbe9d3631e019dc40695aba`, was rejected. Its
[workflow](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46952631596)
finished cancelled: the candidate archive build and Windows native VST3 job
passed, the Ubuntu native job failed, and eight remaining jobs were cancelled.
The Ubuntu failure occurred immediately after browser navigation, before Start
audio or the native controls: asynchronous loading of the native-session module
left the launcher credential fragment in the URL when the existing empty-hash
assertion ran. The corrected source consumes that fragment synchronously before
boot yields. The assertion is unchanged; this is a startup credential-handling
failure, not evidence of a vendor DSP regression.

Chrome completed **698/698 model tests** and rebuilt the submitted ZIP checksum,
then was cancelled during Playwright font setup before its browser suite. Edge
was cancelled during environment setup. Packaged Windows Edge passed its initial
smoke check and **16 of 139** feature cases before cancellation interrupted case
17; this is not a passed feature suite. Android installed and started the app
before cancellation without a completed acceptance result. The new focused
browser cases were not reached by this run. No release was published from it.

Separately, source inspection found that the candidate's startup wording,
“Loading your instrument and saved work,” did not match the existing
`opening-status` assertion's “Loading the instrument” text. The HTML now says
“Loading the instrument and saved work.” The assertion remains intact. This was
a static finding, not an executed browser-test failure in the cancelled run.

The corrected source passed the existing **4/4 workspace-routing tests**, full
application TypeScript and the production build locally. The **698/698** model
result above remains the integrated checkpoint taken before these corrections;
it is not relabeled as a new full-suite execution on the corrected source. These
narrow checks do not replace the unchanged hosted native or browser gates.

These corrections are batched for a successor candidate. Publication still
requires the two production-browser checks, candidate archive build, seven
platform jobs and final asset upload/download verification against that
successor's immutable source and checksum. Windows Edge and macOS WebKit include
the new focused scenarios alongside legacy behavior; Android and native fixtures
retain their explicit legacy route. All required gates remain enabled. GitHub's
actual successor results establish qualification; neither the rejected run's
partial successes nor this record predeclare a pass. The Site receipt is updated
only after the required gates succeed.

No physical controller, USB/audio-interface round-trip measurement or critical
listening evaluation was performed for this change. The curated front page reuses
existing factory patches; it is not evidence of newly improved sound quality.

## Version 1.18.1

The local patch checkpoint passed **652/652 model, scheduling, DSP, persistence
and lifecycle tests**, with no failures, skips, cancellations or TODOs. This adds
five independent MIDI interoperability cases and four literal-wire oracle guards
to the 1.18.0 suite. The focused MIDI set separately passed **73/73 tests across
15 files**; explicit strict TypeScript checks covered the test adapter and new
fixtures. Module-path checks, application TypeScript and the production build
passed.

The [local checkpoint](docs/evidence/1.18.1-engineering-checkpoint.json) retains
the affected runtime/test hashes and actual local results.

The new optional-panel fixture passed **4/4 checks in the actual managed Chrome
preview**. It uses the production Dialog and local error/loading boundary with
one deliberately rejected lazy module and one successful module. It verifies
the stateful sibling stays mounted and interactive, its timer continues, the
failure invokes only the local caught-error handler, successful loading remains
independent, and Close cleans up the timer. This is a generated UI failure test,
not a physical audio dropout measurement.

The [modal lifecycle fixture](tests/browser/dialog-focus.html) passed manual
checks with actual native keyboard input in managed Chrome, with React Strict
Mode enabled. Five Tab and five Shift+Tab presses each stayed inside a loading
shell with Refresh, a rejected body, a Close-only shell, a resolved body, a nested
Dialog and a nested raw native modal. Preferred autofocus targets received their
React callbacks. Escape, child buttons, direct native close and unmount returned
to the exact opener; the resumed parent also passed six presses in each
direction. A backdrop click closed the parent and restored its original opener.

That review found and corrected a second lifecycle issue: passive cleanup could
close a dialog after React had detached it. Layout-effect cleanup now closes it
before removal, preserving native nested-opener restoration without another
custom focus router.

The real development app was also exercised through Project and MIDI first-open
loading, Project keyboard focus/Escape, MIDI Close, and Phrase editor Add note,
Undo and close/reopen transient Snap reset. After the modal correction, actual
Project → Recordings keyboard navigation and exact return focus passed. An actual
generated WAV receipt initially focused Download WAV and returned to Record WAV;
Stage settings and Learning passed forward/reverse Tab and opener-return checks.
After the outside-click integration correction, actual Project JSON and portable
bundle downloads completed in managed Chrome. Five Tab and five Shift+Tab presses
after bundle export stayed in the open dialog, and Escape returned to Project.
An earlier bundle observation timed out; the unchanged retry completed and showed
the success notice. Its cause was not established, so the local observation is
retained separately from the required immutable-source browser gates.
Existing MIDI permission behavior is unchanged; the panel check does not qualify
a connected physical controller.

The production static JavaScript graph fell from **1,159,459 to 1,090,037 bytes**
(**5.99%**) and from **379,411 to 358,406 per-file gzip bytes** (**5.54%**). The
four optional components are dynamic manifest entries. These are payload counts,
not startup-time or full-package-size measurements. See the
[method and hashes](docs/BENCHMARKS.md#initial-javascript-payload-in-1181).

The reviewed npm graph contains 86 dependency components in the generated
CycloneDX 1.5 inventory. `npm audit` reported **zero known vulnerabilities** on
1 December 2026 across all scopes. That is a dated registry-advisory result, not
a general security guarantee. Pinned focus-trap 8.2.6 and locked tabbable 6.5.2
ship with exact MIT notices; pinned `midi-file` 1.2.4 is development-only. The
payload totals above include the focus adapter and its runtime dependencies.

The [first 1.18.1 candidate](docs/evidence/1.18.1-rejected-candidate.json) was
rejected: both Chrome and Edge passed 280 scenarios and failed the existing
five-Tab cold-loading Project desk assertion. Its platform jobs passed, but its
release job was skipped and no release or Site deployment was published from
that candidate. The corrected source retains the original assertion and adds
a withheld-chunk loading/nested-focus regression, plus error-shell keyboard
checks around the continuing-audio regression.

The [second candidate](docs/evidence/1.18.1-rejected-candidate-2.json) reproduced
its submitted ZIP but failed actual Project download boundaries in packaged
Windows Edge, macOS WebKit, virtual CoreMIDI and the Linux native-rack browser
scenario. The library's default outside-click guard cancelled the download
helper's body-mounted anchor. Its two native-only platform jobs passed; the main
Chrome/Edge suites, Android gate and release job were cancelled after diagnosis.
The packaged 133-case feature suites were not reached. No release was published.
The adapter now allows these synthetic clicks while native modality owns pointer
inertness. The original cold-load test remains unchanged, and the added regression
checks completed JSON and bundle contents plus repeated keyboard containment.

The [third candidate](docs/evidence/1.18.1-rejected-candidate-3.json) passed the
packaged Windows Edge gate, including all **133/133 feature scenarios**, and the
Windows native, Linux native/browser and Android gates. WebKit passed **132/133**
but failed the mixed mono/stereo raw-freeze PCM comparison with relative RMS
error **1.065880395570743**, against the unchanged **0.0001** ceiling. Both main
browser jobs had passed **652/652 model tests**; their browser suites and the
queued macOS native/CoreMIDI jobs were cancelled after the failure. The candidate
was not released. The failing WAVs were not retained, so the error cannot be
assigned to source rendering, the stored cache or replay from that run.

An [isolated WebKit diagnostic](docs/evidence/1.18.1-webkit-freeze-diagnostic.json)
served that exact rejected ZIP without rebuilding its runtime. Mono, stereo and
mixed-source cases each passed three untraced repetitions and three separately
traced repetitions: **18/18**, with zero retries or skips. Every retained
before/after WAV pair was byte-identical, with relative RMS error zero. The nine
bounded traces retained all **20,388 events**, with zero drops. This does not
establish the original failure's cause: the isolated repetitions used fresh
workers, whereas the original failed case followed more than nine minutes of
work in the full suite's browser worker. The regression now retains the actual
WAVs, input/frozen projects and channel/section measurements before asserting
PCM equality. No audio algorithm or assertion threshold changed.

An [independent cache review](docs/evidence/1.18.1-webkit-freeze-cache-review.json)
decoded the six retained mixed-source portable projects. All contained the same
44.1 kHz stereo float cache: six seconds of source followed by twelve seconds of
exact silence. The six source/replay pairs were byte-identical across the
untraced and traced runs. These are observations of successful diagnostic
captures; they do not reconstruct the missing failed capture.

The [complete packaged WebKit replay](docs/evidence/1.18.1-webkit-package-diagnostic.json)
then completed six smoke checks and **132/133 feature cases** on the same ZIP.
It failed a different boundary: after successful cable calibration, enabling the
input reported **“Importing a module script failed.”** instead of Input ready.
The original five-second assertion observed the caught rejection repeatedly;
increasing its timeout would not repair that error. The artifact did not retain
request or console evidence, so it cannot distinguish a failed fetch from native
worklet evaluation or context failure.

All three raw-freeze cases passed, and the
[separate cache review](docs/evidence/1.18.1-webkit-package-freeze-review.json)
found their WAVs and actual caches byte-identical to all six corresponding
isolated trials. The cable failure at case 4 restarted the browser worker, so
cases 5–133 ran in worker 1. This does not recreate the original uninterrupted
worker 0 history through case 119. Both causes remain unestablished from those
artifacts; the full replay is recorded as failed.

The production test configuration now uses Playwright's standard
`retain-on-failure` traces with requests, console messages, actions, DOM snapshots
and source references. Periodic trace screenshots are disabled; the existing
failure screenshot remains. Zero retries and all acceptance thresholds are
unchanged. The cable test separately attaches the input context, device-call and
track state after the original readiness assertion without wrapping native
promises or changing the input lifecycle.

A [focused module diagnostic](docs/evidence/1.18.1-webkit-module-diagnostic.json)
then ran the original first four feature cases in three separate invocations:
**12/12 passed**, with zero retries, skips or worker restarts within any sequence.
Each cable trace retained the actual recorder request: HTTP 200, JavaScript MIME,
`nosniff`, and a 4,697-byte response identical to the source asset. Each attachment
showed a running 48 kHz context and Input ready; the subsequent generated-cable
recording and WAV alignment assertions passed. The empty main-window resource
lists did not imply absent requests: the standard traces contained them. These
successful observations establish neither the earlier rejection's cause nor a
runtime fix, and do not substitute for the complete release gates.

The local results above are separate from the release workflow. The patch's
[release record](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/tag/v1.18.1)
and [workflow runs](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions)
record hosted gate outcomes. The 1.18.0 measurements below remain attributed to
their original source and environments; they are not silently reclassified as
new 1.18.1 runs. Audio processing, scheduling and portable formats are unchanged
by this patch.

## Version 1.18.0

The finished production source passed **643/643 model, scheduling, DSP, persistence and lifecycle tests**, with no failures, skips, cancellations or TODOs. TypeScript validation, module-path checks and the production build passed. The local Python run passed **eight native host/protocol contracts and three desktop-picker tests**. Those Python contracts use deterministic processor doubles; the packaged native workflow separately loads its actual platform plug-in fixtures.

All nine development-browser fixtures were rerun after the final channel/EQ ownership repair: **65/65 checks passed**. They used actual Web Audio, production AudioWorklets and React controls in the managed Chrome preview. The native-session fixture explicitly simulates the companion catalog and control return. These checks do not establish physical interface latency, third-party vendor compatibility, acoustic quality or long-session endurance. The exact runtime/fixture source digest and measurements are retained in [production audio evidence](docs/evidence/production-audio-checkpoints.json).

| Area | Actual browser result | What the result establishes |
| --- | --- | --- |
| Shared effects and racks | 17/17 | Nested parallel unity and bypass, stereo delay timing, stable room decay, deterministic chorus, linked compressor/gate, shared group and return processing, macros/variations, direct-lane precedence and source-relative control timing. Static macro and recall comparisons had zero PCM error. [Fixture](tests/browser/effect-graphs.html) |
| Per-pad processing | 4/4 | Overlapping hits feed one pad compressor; choke stops the source while the shared tail continues; raw freeze includes pad processing exactly once. Processed and reference pad/frozen PCM matched exactly. [Fixture](tests/browser/drum-pad-effects.html) |
| Studio insert alignment | 6/6 | Pad, native lead, track and bus stages align once. The combined impulse arrived on frame 3137 on both paths. Intentional echo spacing remained 6000 frames. Fractional selected-range output contained the expected 54394 frames and matched the full-render crop exactly. [Fixture](tests/browser/studio-latency.html) |
| Timeline processing and monitoring | 8/8 | Shared processors preserve comp/pan/fader order, chunk boundaries and dry capture. Live 48 kHz windows from 44.1 kHz sources matched whole rendering exactly. The 44100-frame streamed WAV matched the playback reference exactly. [Fixture](tests/browser/timeline-devices.html) |
| Stereo sampled instruments | 9/9 | Actual WAV import, trim/interior loops, guided actions, format 18/project, instrument 3/bank 4 exchange and repeated source transfers. Production worklet and reference output matched on both channels over 48000 frames, including MPE and release. Source buffers remained attached. [Fixture](tests/browser/stereo-sampler.html) |
| Four-operator FM | 6/6 | Production editor controls and saved operator settings; real worklet/reference PCM matched exactly over 48000 stereo frames with note expression and sustain. Legacy two-operator fingerprints are covered separately by the model suite. [Fixture](tests/browser/fm4.html) |
| Held Repeat | 4/4 | Sample/percussion cancellation preserves the current pass and an independently requested stop. Canceled and ordinary playback matched exactly; both matched an independently constructed envelope within 7.46e-9 peak error. [Fixture](tests/browser/session-repeat.html) |
| Persistent grooves | 3/3 | Assigned versus committed rendering, zero-amount versus original source, and raw freeze with seeded note decisions all matched exactly. [Fixture](tests/browser/studio-groove.html) |
| Native session controls | 8/8 | Actual selectors/editor, independent authorized chain identities, saved vendor-state envelopes, rejection of project-supplied paths, and identical 4096-frame live/offline control schedules. This fixture does not load a vendor binary. [Fixture](tests/browser/native-session.html) |

### Lifecycle and integration checks

The final model suite includes 13 channel/EQ lifecycle cases and five input-monitor cases. Fault injection covers each native allocation and connection stage, partial setup, retry with the same settings, disposal after cleanup errors, and preservation of external/dry routes. The first EQ insertion prepares disconnected output paths; only after the direct route is detached does activation schedule the complete 12 ms crossfade from the current audio time. Failed activation disposes the candidate and restores the direct route. Existing filter reuse and 8 ms parameter smoothing remain covered. [Channel/EQ cases](tests/channel-devices-lifecycle.test.ts) · [Input monitor cases](tests/input-monitor-lifecycle.test.ts)

Delay reservations cover active and retiring graphs, reject excess capacity before allocation and release on failure/disposal. The actual effect, pad, Timeline and Studio alignment fixtures also require zero outstanding delay bytes after disposal. App-level setup failures preserve the undoable document edit and report recovery guidance instead of escaping a React effect. This does not promise that every failed edit keeps transport running or rolls back project settings. [Budget cases](tests/delay-budget.test.ts) · [Timeline worker lifecycle](tests/timeline-stream-lifecycle.test.ts)

Through the production app, a named rack macro with a 200–6000 Hz mapping and two named variations was saved, reopened after a full reload, recalled, undone in one step and redone. Arrangement playback accepted macro/variation changes. Learn displays **67 lessons, 205 checked steps and eight courses**, including the 24 new workshops, while existing lesson IDs and progress remain intact.

### Measurement corrections and release gates

An early alignment fixture incorrectly assumed that a native compressor at ratio 1 was a unity wire. An independent 48 kHz probe showed that raw native nodes and CHROMAFORGE produce the same 0.06415152549743652 impulse from a 0.1 input at the same delayed frame. The corrected fixtures use independent native graphs; their timing, PCM and duration tolerances were not relaxed and the production compressor was not changed to fit the test. The stereo fixture also needed a transparent test filter so its 193 Hz source could exceed the existing signal floor; its worklet/reference PCM had already matched exactly. [Probe](tests/browser/native-compressor-probe.html) · [Measurement boundaries](tests/DEVICE-TEST-NOTES.md) · [Stereo measurements](docs/STEREO-SAMPLER.md)

Playwright discovery identifies **280 production-browser scenarios** and **133 packaged desktop scenarios**. The new rack-macro scenario compares downloaded float stems against an independent filter response, verifies full variation recall/Undo/Redo, and reimports the exported project. It retains seven WAVs, project JSON and partial measurements for failure diagnosis. Local browser installation was blocked by the environment's network policy, so discovery and compilation are not counted as local Playwright execution. The actual managed-browser checks above are separate evidence. [Rack scenario](e2e/rack-macros.spec.ts)

The [release workflow](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml) independently validates the checksum-pinned distribution with Chrome, Edge and the packaged desktop/native gates before publishing a GitHub release. The native package checks now include the new program/authorization/automation contracts. Inspect the published release's actual run for its final hosted results; this local verification record does not predeclare a CI outcome. The [release notes](docs/releases/1.18.0.md), [production roadmap](docs/PRODUCTION-ROADMAP.md), [workflow comparison](docs/SUITE-WORKFLOWS.md) and [device inventory](docs/SUITE-DEVICES.md) preserve the remaining software and physical qualification work.

The [first 1.18 candidate](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46617000199) reproduced the submitted ZIP checksum and passed the Windows/macOS native, CoreMIDI and Android gates. Release publication was withheld. Its terminal production and packaged browser results were:

| First-candidate gate | Passed | Failures retained for correction |
| --- | --- | --- |
| Chrome production | 276/280 | Repeat control lookup, a workshop's obsolete transport expectation, nested native-summary focus and nested return-summary lookup. |
| Edge production | 276/280 | The same four cases as Chrome. |
| Native Windows Edge package | 129/133 | The same four cases as Chrome. |
| Native macOS WebKit package | 127/133 | The four Windows cases, plus two live envelope probes that discarded the actual 48 kHz output. |

The Repeat controls now use their exact combobox roles. Finishing scene capture is explicitly required to leave transport stopped. The producer workshop now asserts the intentional stop and notice when enabling a latency-changing compressor, restarts the arrangement, verifies the processor remains enabled and retains its processed-WAV-only completion requirement. Its instructions explain that restart. Native and return panel selectors identify the direct summary child; the focus and audio requirements remain intact. The live envelope probes use the actual output sample rate, retain the original probe times, prepare only the dry reference source through the existing resampler and independently calculate gain or pan. Their six-decimal live comparisons, exact 44.1 kHz offline checks and stem/reopened-project byte comparisons are unchanged. The live envelope tests do not independently validate the resampler algorithm.

The installed Linux rack test retained three real CHOW Tape Model recordings with independent control behavior, pitch isolation and aligned detected onsets, then failed at the nested-summary focus locator. The retained WAVs were independently reread and matched their measurement JSON and hashes. Zero onset difference here is measured with approximately 5 ms RMS windows, not a physical sample-accurate interface claim. Later interactions in that failed scenario remain unverified by this first run. [Measured native rack checkpoint and incomplete-test boundary](docs/evidence/1.18-native-rack-checkpoint.json)

The complete rack-macro scenario passed on the native Windows package. All seven downloaded WAVs contained 88200 stereo frames at 44.1 kHz. Variation recall, Undo, Redo and project reopen produced zero peak and RMS difference against their saved references. The independently derived parallel-filter transfer differed by at most 4.40e-8. [Macro measurements and source/run identity](docs/evidence/1.18-rack-macro-checkpoint.json)

The 65-check development-browser digest above identifies the audio source actually measured. Subsequent runtime edits changed two workshop instruction strings only; the hosted-candidate corrections otherwise concern tests and verification evidence. The final release workflow must still validate the complete corrected package before publication; no earlier partial run is counted as a passed release.

## Version 1.17.0

The full model suite passed all 540 tests locally with no failures, skips or cancellations, including three new measurement regressions. The 40 focused playback/capture checks, including the shared-stop regression, also passed. TypeScript validation, module-path checks and the production build passed. Inspect the published release's run below for the final production-browser and platform results.

The new controls were exercised through the managed Chrome preview. The Circuit Bloom session launched and stopped a toggled slot, recorded a real keyboard-driven fader movement as a six-point take, applied it and exercised Undo/Redo. The mixer also added and reordered filter and motion inserts through their visible controls. A named save and full reload retained gate mode, immediate launch grid, a 1.5-beat follow delay, the alternate Stop action and seed 178. These checks establish UI behavior; they do not substitute for all downloaded-file acceptance scenarios.

| Workflow | Evidence |
| --- | --- |
| Perform independent clip launches | Scheduler tests exercise independent grids, gate cancellation during preparation and look-ahead, toggle stops, legato held-note chase, seeded group navigation and isolation from Arrangement playback. The capture tests check MIDI onset/release timing and future-action replacement. [Launch tests](tests/clip-launch.test.ts) · [Browser acceptance scenarios](e2e/clip-launch.spec.ts) |
| Record and retain mixer movement | Model tests cover all 20 lane types, Write/Latch, exact beat-clock capture, bounded simplification, preserved pre/post curves, one-step history, discard and Session append offsets. Browser scenarios measure a live capture and an exported master, verify project data, and undo a joint launch/mixer take. [Capture model](tests/mix-capture.test.ts) · [Browser scenarios](e2e/mix-capture.spec.ts) |
| Process track audio | Seven actual Web Audio checks passed in the managed preview: filter attenuation, harmonic changes under reordering, parallel saturation phase, tempo-ramp/range phase, stereo pan, tremolo and finite output during a live graph edit. The range comparison’s relative RMS error was 0.000195. The 8 kHz half-mix reinforcement ratio was 1.0000000001. [Measurements and scope](docs/evidence/track-effects-response.json) · [Reproduction](tests/browser/track-effects.html) |
| Freeze without changing effect input level | Twelve renderer/persistence checks passed at 44.1 kHz. Ten source-to-frozen PCM comparisons were sample-exact, covering mono, stereo, mixed sources, bypass, serial effects and both hard-pan endpoints. The independent mono center-level ratio was 1.000000974; an untagged legacy cache retained its old level with relative RMS error 0.0000000531. The three new UI regressions compare every exported frame. [Measurements and source hashes](docs/evidence/freeze-source-response.json) · [Reproduction](tests/browser/freeze-source.html) · [UI scenarios](e2e/track-effects.spec.ts) |
| Save and transfer the new settings | Project format 17 preserves clip launch preferences, ordered effects and new freeze channel metadata; legacy saves retain earlier format gates. Portable passage tests retain the effect order, and Session-only launch edits leave frozen Arrangement source signatures valid. Cache-only projects also require version 17, and untagged legacy caches remain stereo. [Effects persistence](tests/track-effects.test.ts) · [Launch persistence](tests/clip-launch.test.ts) · [Freeze checks](tests/track-freeze.test.ts) |

The [first candidate run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46516240360) passed 273 of 275 browser scenarios in both Chrome and Edge. Both caught the same exact-label locator failure and a real mono freeze level error; release publication was withheld. The corrected locator uses the control’s combobox role. Raw freeze now taps before the mixer and restores its tagged mono/stereo layout before channel processing. The original failing nonlinear-harmonic assertion is unchanged. Mixed-source tracks now keep a stable stereo layout instead of changing pan law when a future stereo clip is connected; the [release notes](docs/releases/1.17.0.md) explain the audible compatibility scope.

The [corrected candidate run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46523216423) passed all 536 model tests and all 278 browser scenarios in both Chrome and Edge. Its packaged WebKit run failed an intermittent keyboard-release UI deadline, and its two attempts also exposed a brief scene-label polling race and a sampler export-panel precondition. Release publication remained withheld. The scene check now observes the short final section every 25 ms; the sampler check opens the export panel only when needed and explicitly requires a visible, enabled render button.

A [focused macOS WebKit diagnostic](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46530402806) tested the original corrected ZIP without rebuilding its application. All four cases passed three repetitions each, with no retries or skips. The three startup traces recorded the native F3 key-down/key-up and exactly one matching synth attack/release; discarded pending attacks never reached the synth. Measured release durations were 1.109333–1.120000 seconds of audio time against a 1.45-second ceiling, and every final UI count was zero. Wall-clock receipt delays differed from audio time, but the original five-second timeout was not reproduced; these observations do not establish its sole cause. The release regression now keeps this event, worklet-clock and UI evidence instead of relying only on a wall-clock UI deadline. [Complete probe evidence and source hashes](docs/evidence/webkit-startup-response.json)

The [expanded packaged run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46531456527) included all ten new feature scenarios. Windows Edge passed all 131; WebKit passed 130 and caught a real joint-capture timing race. Finishing a Session and mixer take sampled the audio clock separately, allowing their ends to differ by one 128-frame render quantum. Playback now samples one stop beat before restoring the mix and passes it to both recorders. A regression that advances the clock on each read failed on the original implementation and now requires exact equality through the appended arrangement and automation. The browser tolerance is unchanged. All twelve freeze checks were repeated on the changed playback source and retained their prior measurements. [Shared-stop regression](tests/studio-playback.test.ts) · [Joint capture acceptance](e2e/mix-capture.spec.ts)

The [shared-stop candidate](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46535098889) then passed all seven platform gates, including 131/131 packaged scenarios in both WebKit and Windows Edge, and all 278 main Edge scenarios. Chrome passed 277/278, with a timeout in an older keyboard workshop test. Its failure snapshot showed Collections reopened after the test immediately advanced from closing that editor to keyboard Back up. Source inspection identified a pending focus-return callback that could redirect Enter; the original run did not capture an event trace to establish the exact ordering. The test now observes focus returning to the original Collections button before moving to Back up. It preserves the keyboard Enter action, actual backup download, WAV round trip and lesson checks, with no product-code change, fixed delay or relaxed assertion. [Keyboard workshop scenario](e2e/learning-workshops.spec.ts)

The [focus-synchronized candidate](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46540023424) passed all seven platform gates, including all 131 packaged cases on each desktop platform, and all 278 main Edge cases. Chrome passed 277/278 cases, including the corrected keyboard workshop, but its mixer-capture amplitude ratio was 1.0058709911 against the unchanged 1 ± 0.005 acceptance. The measurement used a 60 ms rectangular projection at 440 Hz: 26.4 cycles, for which the sine and cosine bases are not orthogonal. A constant-level PCM16 fixture reproduces a ratio of about 1.00587 solely from window phase; fitting the two coefficients instead recovers the unchanged gain. This establishes a measurement defect, but the original failed WAV was not retained, so it does not prove that run's audio was correct. The acceptance test now fits sine, cosine and DC over the same windows, retains its gain tolerances, and attaches the actual live/rendered WAVs, project and window measurements for direct diagnosis. The deterministic regression also proves that actual 1% gain errors remain detectable. Application audio code is unchanged. [Mixer capture acceptance](e2e/mix-capture.spec.ts) · [Measurement regressions](tests/tone-amplitude.test.ts)

A [focused production-Chrome diagnostic](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46544085909) then passed three fresh latch-capture performances with no retries or skips. Two independent calculations on the retained PCM agreed with all fifteen reported measurement windows. The rendered restored-gain ratios were 1.0000006284, 0.9999997671 and 1.0000013582. The former estimator reports 1.0060120871 on that third recording and would fail the same unchanged tolerance despite the fitted tone retaining its level. This confirms phase bias on actual app output without claiming to reconstruct the missing earlier WAV. The test now explicitly writes its WAV, project and measurement files before attaching them so the main failure upload can retain them as files. [PCM measurements, frame windows and source hashes](docs/evidence/mixer-capture-response.json)

The local Playwright runner could launch a test browser but could not reach the managed preview across its isolated localhost boundary, so local navigation failures are not counted as acceptance passes. The final suite contains 278 production-browser scenarios and 131 packaged desktop scenarios, including the ten new launch, mixer-capture and track-effects cases. The [release workflow](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml) runs the production-browser and platform gates against the checksum-pinned ZIP; inspect the published release's actual run for its final results. The Web Audio diagnostics used the managed cloud browser, whose exact build was not captured. No physical controller, audio-interface round trip or hardware endurance claim is added by this release.

## Version 1.16.0

The tests below exercise the released application's entry points and check the resulting audio or MIDI. Follow the GitHub release checks for the platform, browser and workflow results on a particular distribution.

| Workflow | Evidence |
| --- | --- |
| Layered instrument | A live performance WAV and a master rendered after importing the project contain both component pitches. The independent Linux LiquidSFZ check compared an overlapping instrument to the sum of its individual layers. [Browser scenario](e2e/user-multisample.spec.ts) |
| Per-pad control | The test compares the 4 kHz/250 Hz amplitude ratio on two independently panned drum samples. In a Linux Chromium master it was 0.018 on the filtered side and 0.960 on the other. The stem and frozen master reproduced those ratios. [Signal and measurements](e2e/drum-pad-tone.spec.ts) |
| Parametric EQ | A 48 kHz Web Audio impulse test compared the measured frequency response with the response graph across seven band types, an eight-band stack and bypass. The maximum discrepancy was 0.0031 dB. A separate browser workflow renders the live output, a mix, a stem and a frozen track. [Measured responses](docs/evidence/parametric-eq-response.json) · [Mixer workflow](e2e/channel-devices.spec.ts) |
| Move a chorus and restore a recording | Independent browser profiles exchange MIDI, recorded audio and sample maps, undo a paste, recover a named recording collection and compare exact downloaded WAV bytes. [Passage](e2e/portable-passage.spec.ts) · [Recording transfer](e2e/recordings-library.spec.ts) |
| Edit audio without losing the source | Reverse a selected interval, verify the stereo frame order, open the bundle and undo. Test clip panning in live and exported audio, and audition a muted, uncomped source. [Reversible processing](e2e/process-take.spec.ts) · [Clip pan](e2e/clip-volume-envelope.spec.ts) · [Take audition](e2e/take-audition.spec.ts) |
| Mix automation and Session performance | Read the exported PCM with new EQ, send and return curves. Measure hold, ramp, chase, whole-gesture undo and an independently stopped slot through arrangement MIDI. [Mixer](e2e/mixer-automation.spec.ts) · [Clip capture](e2e/scene-capture.spec.ts) |
| Recover recorded drum timing | On 20 held-out isolated acoustic kick, snare and closed-hat strikes, two stereo treatments returned 20/20 correct labels and no extra strikes with maximum onset error of 3.64 ms. This fixture does not measure overlapping instruments or generalization to other kits. [Measured fixture](tests/drum-transcription.test.ts) · [Studio import](e2e/drum-transcription.spec.ts) |
| Live MIDI interchange | An independent reader verifies 1,591 imported note strikes from a six-track Live 12.2 arrangement and 80 and 37 strikes from two Live-saved MIDI clips. [Qualification guide and source manifest](docs/LIVE-IMPORT.md) |
| Granular sample playback | A two-pitch source verifies independent grain pitch, preserved clip duration and a byte-identical bypass. The browser checks a live captured WAV, master, isolated stem and frozen mix. The local headless run used software-only browser playback. [PCM tests](tests/granular-playback.test.ts) · [Studio workflow](e2e/granular-samples.spec.ts) |
| Hardware recording compensation | The production worklet recovers a 1,437-frame simulated cable return. A 480-frame measurement at 48 kHz advances a matching rolling overdub by 10 ms. Rejection cases cover silent, noisy, clipped, ambiguous and unstable returns. Real analog loopback remains a physical acceptance task. [Cable calibration](tests/cable-calibration.test.ts) |
| Separate a finished mix | The optional desktop model estimates vocals, drums, bass and other. Known-source measurements and the upright-bass exception are reported in the [separation guide](docs/STEM-SEPARATION.md). The browser imports aligned float WAVs, exports them unchanged in a project and undoes their placement together. [Grouped import](e2e/aligned-stems.spec.ts) |
| Compatibility | The 1.15 readers reopen legacy instrument, preset-bank and project files. New instrument v2, preset bank v3 and project v16 guard settings older readers would otherwise discard. [Persistence tests](tests/project-v16-persistence.test.ts) |

A cross-rate playback test froze at 44.1 kHz and played through a 48 kHz output. The original frozen playback attenuated the 7 kHz component against the 80 Hz reference in macOS WebKit. Local Linux WebKit reproduced the live-to-render ratio of 1.084. After preparing the buffer at the device rate, the measured ratio was 0.99995, with a pass criterion of 1.000 ± 0.005. Same-rate playback remains sample-exact. [Cross-rate regression](e2e/channel-devices.spec.ts) · [Sample and timing checks](tests/track-freeze.test.ts)

The virtual-cable browser test exercises microphone denial, a disconnected cable, reconnection, and actual overdub placement in an exported WAV. At 44.1 kHz local WebKit measured 4,626 frames and aligned the independently recorded transients to within 2.77 ms. [Virtual cable and recorded PCM](e2e/cable-calibration.spec.ts)

## Version 1.15.0

Both six-track demo sessions reopened in fresh browser profiles. Their saved MIDI arrangements matched the app exports byte for byte. The stereo 44.1 kHz, 24-bit release masters measured −14.4 LUFS and −1.2 dBTP for Last Train Through Lehi, and −16.0 LUFS and −1.4 dBTP for The Long Way Back. Neither file contained clipped samples. These are offline signal measurements.

Chrome loaded, auditioned, recorded and downloaded sound from all three acoustic instrument packs. It reopened each saved compact ZIP with network requests for packs blocked. LiquidSFZ 0.4.2 on Linux rendered 111 test strikes across the full-resolution editions, verified alternate takes, sustain and hi-hat choke, and released every voice. The [recording notes](docs/RECORDING-ROOM.md) identify the source recordings and map formats.

## Version 1.13.0

The Studio live rack has two browser checks. The ordinary suite exercises assignment, project recall and copying live settings to the offline print controls with a simulated companion. With CHOW Tape Model installed, the companion check plays two differently pitched Studio tracks, measures the effect and bypass on each channel in three downloaded WAVs, checks reported buffering and channel timing, and verifies that the rack closes. [Studio rack scenario](e2e/live-track-rack.spec.ts) · [WAV measurements](e2e/live-rack-audio.ts) · [Real companion setup](docs/NATIVE-PLUGINS.md)

The offline track-print check sends a framed stereo WAV through the local HTTP endpoint. It compares independent prints, bypass, a selected range and a portable re-import with the exported master. The test server checks the request origin before accepting the audio. [HTTP fixture](e2e/native-print-server.ts) · [Two-track print scenario](e2e/native-track-insert.spec.ts)

## Version 1.12.0

Verify the unpacked candidate ZIP and retain its SHA-256 with each result. [Local desktop checker and physical controller procedure](docs/PLATFORM-CHECKS.md)

| Workflow | What the check measures |
| --- | --- |
| Reuse a passage across MIDI and audio | Recorded landmarks in a real downloaded WAV after cut and repeated paste, recovery from undo/redo, and isolation on project replacement. [Song-time tests](e2e/song-time.spec.ts) |
| Preserve a rising or falling tempo | The decoded float percussion stem follows the analytic tempo curve. Re-reading standard MIDI tempo events independently checks the elapsed time across the song. [Browser proof](e2e/conductor-acceptance.spec.ts) · [Recording and seek precision](tests/tempo-ramp.test.ts) |
| Move and reopen a five-track arrangement | An independent clean browser imports the practice score, renders the relocated final section, and inspects every stereo frame. [Late Crest](e2e/late-crest.spec.ts) |
| Consolidate a range | Failure leaves no partially committed tracks. The tests verify selected source duration and stereo sample placement exported from the saved project. [Domain checks](tests/consolidate-range.test.ts) |
| Recover a native insert | Two Studio tracks use independent native print data. The Linux companion checks reported plug-in latency against processed PCM; the browser checks bypass, range export and portable playback. [Track browser check](e2e/native-track-insert.spec.ts) · [Native backend](native/test_track_insert.py) |
| Identify real-device evidence | The guided MIDI report records selected-port events and states which hardware information the operator supplied. Simulated ports remain identified in automated evidence. [Controller checks](tests/controller-check.test.ts) |

The separate candidate evidence names the exact archive, hosts, first attempts and release status. Production promotion uses the existing platform workflow. Desktop Linux coverage alone leaves Windows, macOS, Android and physical controllers unverified on this version.

## Version 1.11.0

The arrangement tests exercise the same controls a musician uses. They read the downloaded WAV and the source files in the portable project. Counts from different browser runs can cover the same scenario.

| Workflow | Verification |
| --- | --- |
| Insert, delete and duplicate song time | A 120 BPM fixture combines a 440 Hz synth with an audio recording whose pitch changes on each beat. The 1.5–3.5 beat edit moves the two sources together. Undo reproduces the original stereo WAV byte for byte. A fresh browser at 320 px reopens the edited project and reproduces its master. [Cross-track recording test](e2e/song-time.spec.ts) |
| Edit across two tempo maps | The Timeline mixer places impulses at the expected individual PCM frames for insertion, deletion and duplication across a tempo change. The tests also cover linked takes, source gain curves and capacity errors. [Audio range tests](tests/timeline-song-time.test.ts) |
| Preserve MIDI and mix transitions | Tests inspect decoded MIDI note timing after a split across a loop boundary, scene placement, meter/tempo markers, and mix ramps with a discontinuity at a splice. [Studio range tests](tests/song-time-studio.test.ts) |
| Shape a recorded clip | The editor test exercises a held level, a linear ramp, stereo playback and WAV export on a small screen. The float master, isolated track and fresh-browser master agree byte for byte. [Clip gain test](e2e/clip-volume-envelope.spec.ts) |
| Vary a groove | A seeded variation preserves note gates and velocity at zero velocity influence. The browser compares the auditioned timing with the exported phrase. [Groove test](e2e/groove-pool.spec.ts) |
| Browse and edit | Browser cases cover collection backup, transfer, simultaneous edits and recovery from failed writes. Piano-roll cases cover sparse pitch sets, off-scale notes, keyboard entry, pointer edits and the 320 px layout. [Collection tests](e2e/content-collections.spec.ts) · [Pitch-row tests](e2e/piano-roll-rows.spec.ts) |
| Learn on a real score | A four-step lesson advances on successful song edits and can be replayed. A separate test extends the Crest section of Tidal Thread, reimports five edited tracks and renders seven sounding sections to a stereo PCM24 WAV. [Practice score](e2e/song-time.spec.ts) |

Local Linux browser runs, physical hardware checks and release publication have separate evidence. A previous release's hardware or operating system results do not certify this build. A packaged desktop run can be repeated using the [platform guide](docs/PLATFORM-CHECKS.md).

## Version 1.10.0

| Workflow | Direct evidence |
| --- | --- |
| Edit one pitch in a sustained chord | The Chrome test edits the phrase, saves and reopens the project and downloads its Studio WAV. It measures the moved A3 at A4 while the simultaneous E4 stays in tune. Separate tests measure raw PCM and drive the browser with simulated MPE messages. [Editor and WAV](e2e/mpe-clip.spec.ts) · [MIDI, touch and capture](e2e/mpe-input.spec.ts) |
| Punch in to replace one passage | A test imports a 220 Hz recording, supplies a Web Audio 440 Hz signal as input, punches beats 1–3 at 120 BPM and downloads the full stereo mix. PCM before and after the cut measures 220 Hz, the middle measures 440 Hz and the downloaded replacement is exactly one second. Worklet and tempo-map tests cover partial render quanta and matching lane boundaries. [Browser and downloaded audio](e2e/punch.spec.ts) · [Sample boundaries](tests/timeline-punch.test.ts) |
| Author and perform a MIDI device | Device tests compare actual output frequency and cover event identity, sustain, branch limits and parser validation. Browser checks exercise preview, application, undo, WAV recording and project transfer. [DSP and device tests](tests/device-workshop.test.ts) · [Workshop workflow](e2e/device-workshop.spec.ts) |
| Transfer a large session | The project test reopens all 32 Studio tracks, 64 Timeline tracks, a live device, fractional punch range and expressive events. Separate browser checks measure late-numbered parts in actual exports and recover a large portable project. [Project round trip](tests/project-expression-workspace.test.ts) · [Capacity and rendered audio](e2e/track-capacity.spec.ts) |
| Play an original expressive song | The built-in five-track Tidal Thread score reopened from the exported project and rendered 1,286,389 stereo frames at 44.1 kHz, 24-bit PCM. FFmpeg independently measured 29.17 seconds and a true peak of −5.1 dBTP. [Song and exported WAV checks](e2e/tidal-thread.spec.ts) |
| Record using a screen reader | A headed Chrome/Orca 46.1 test records using OS keyboard events, separately captures the screen reader's speech, downloads the WAV and compares the recovered file. The keyboard browser suite also verifies focus return after download. [Keyboard workflow](e2e/wav-commands.spec.ts) |
| Build a drum kit | The browser imported two distinct sample tones, placed them on separate MIDI notes, restored the project and measured each frequency in both the master and a drum stem. [Play and render the rack](e2e/drum-rack.spec.ts) |
| Monitor installed plug-ins | A local Dexed instrument and CHOW Tape Model effect processed continuous audio blocks. The browser recorded real stereo WAVs and exercised live control changes and return-path alignment. The browser reports individual misses and restores its internal route after sustained misses. The configured buffer and reported plug-in delay do not measure physical round-trip latency. [Live browser probe](scripts/verify-native-live.mjs) · [Native fixtures](native/test_live.py) |
| Measure a MIDI return | The diagnostic measures 16 uniquely identified MIDI probes, discards duplicates and unrelated events, and reports timing spread or loss. Browser tests use a simulated return and the macOS platform fixture exposes a separate operating-system MIDI echo path. [Timing test](tests/midi-round-trip.test.ts) · [Browser workflow](e2e/midi-round-trip.spec.ts) |
| Release resources after repeated WAV exports | Each Studio render owns a short-lived document. The regression exports the same master repeatedly, compares the files, and checks that the render documents are removed. In Chromium it also inspects retained native offline contexts, worklet nodes and worklet messaging objects. [Repeated export check](e2e/returns-and-display.spec.ts) |
| Reach controls on small and large screens | Play, Studio mixer, Timeline punch and MIDI fingerboard fit document widths of 280, 320, 390, 768, 1024, 1440 and 3440 CSS pixels in Chrome. A separate 320-pixel organizer test measures label alignment, track selection and exported audio. [Track organizer and exports](e2e/track-capacity.spec.ts) |

The generated audio input, simulated MIDI and desktop virtual ports support repeatable tests. Physical action-to-speaker latency, endurance on specific audio interfaces, and independent musician testing require separate measurements.

## Version 1.9.0

| Musician workflow | What was exercised |
| --- | --- |
| Arrange MIDI and recorded takes | The browser moved a 997 Hz take, edited a MIDI region and exported both from the song ruler. A fresh phone-sized browser restored the bundle. A separate rendered song contained its opening audio, silent gap and a later independently placed MIDI voice. Locators round-tripped through Standard MIDI Files. [Browser tests](e2e/linear-arrangement.spec.ts) |
| Author and exchange sample instruments | Browser tests recorded alternating and velocity-selected samples, analyzed the resulting frequencies, restored the program and read actual WAV files from the exported SFZ package. Studio rendered the expected pitches, transpositions and silence outside the key map. An independent sfizz 1.2.3 render of Kiln Bells switched samples at velocities 74 and 75, alternated both takes and fell silent outside MIDI notes 36–84. Six rendered attacks correlated with their source waveforms at 0.9999987 or higher. [Authoring tests](e2e/user-multisample.spec.ts) · [Studio PCM check](e2e/multisample-performance.spec.ts) |
| Browse a local sample collection | Tests selected duplicate filenames from different folders, played a WAV, replaced a mapped recording and verified its PCM data and zone settings. Keyboard navigation and a 320-pixel layout were exercised. [Sample browser tests](e2e/sample-browser.spec.ts) |
| Freeze and restore a part | The browser compared downloaded masters from a live, frozen and restored track. A separate test confirmed that a freeze-only project carries the exact float WAV and that a shared asset occupies one ZIP member. [Freeze test](e2e/track-freeze.spec.ts) · [Transfer test](tests/frozen-project.test.ts) |
| Print through native plug-ins | The desktop companion processed real Dexed and CHOW Tape Model binaries. On Linux, the browser sent an A-minor chord to Dexed, placed the print on Timeline and downloaded 88,200 stereo frames at 44.1 kHz, 24-bit PCM. A keyboard-only run of the desktop picker opened Dexed with CHOW Tape Model and printed 33,075 stereo frames. The native tests compare note energy, parameter output, serial effects and recalled vendor state. A separate regression holds the previous HTTP response open and verifies a completed render can be followed immediately by another. [Repeat the browser test](scripts/verify-native-print.mjs) · [Companion setup and checks](docs/NATIVE-PLUGINS.md) |
| Exchange a finished demo | The built-in Glasshouse at Dusk demo and its portable project rendered the same eight bars on four tracks. Independent decoding found four stems of 817,855 frames each, aligned with the master at zero lag. Its Type 1 MIDI contained 215 matched note pairs, four scene markers and the 132 BPM tempo. [Studio demo check](e2e/glasshouse.spec.ts) |
| Extract a recorded groove | Four drum attacks with leading silence, unequal accents and swung offbeats became an editable project groove. A phase-opposed stereo test recovered both channels’ transients. [Browser test](e2e/wav-groove.spec.ts) · [Timing and velocity](tests/audio-groove.test.ts) |
| Score a movie | The browser sought frame 12 at 24 fps, stepped one frame, followed live Timeline playback and relinked the original movie after a portable transfer at 360 px. FFmpeg independently decoded the scored movie. Every original video frame and every source score sample matched. Short-score padding was silent. [Picture and relink](e2e/reference-picture.spec.ts) · [Movie export](tests/picture-export.test.mjs) |
| Recall searches | Named preset and recording filters survived reload at a phone width. [Browser test](e2e/saved-searches.spec.ts) |

The instrument and effect checks used installed third-party software. The controller gates use simulated MIDI and a real operating-system virtual port. Physical Korg action-to-speaker latency, physical Push integration, screen-reader musician acceptance and direct comparisons on identical hardware remain unmeasured. The [43-chapter workflow inventory](docs/SUITE-WORKFLOWS.md) distinguishes implemented tasks from the open acceptance criteria.

## Version 1.8.0

| Workflow | Evidence |
| --- | --- |
| Session Steel | All 48 source recordings matched the publisher’s WAV checksums. Rebuilding the bank reproduced every distributed WAV byte for byte. The DSP tests measure pitch at 44.1 and 48 kHz, the three velocity boundaries, alternate takes, pitch bend, release, sustain, glide and voice stealing. The project tests preserve the prior 3,088 factory programs. [Recorded bank provenance](docs/SESSION-STEEL.md) |
| Real performance and file recovery | A Chrome browser produced audible PCM from live Session Steel input and a separately rendered Studio stem. In Chrome 158 at 320 × 568, 390 × 844, 768 × 1024 and 1440 × 900, four held voices produced a WAV. Each file downloaded byte-for-byte after reload and a long-name rename. The three smaller viewports used simulated touch. Storage tests cover upgrade from the earlier single-take database, overlapping writes, capacity and recovery. [Library test](e2e/recordings-library.spec.ts) |
| Meter accuracy | An independent FFmpeg scan matched integrated loudness and estimated true peak to one decimal place on two musical masters. A high-frequency test distinguishes inter-sample peaks from the stored sample peak. In Chrome, the receipt measured the finished downloaded bytes through a worker. [Measurements and method](docs/MASTERING.md) |
| Startup under delay | With the real instrument worklet deliberately held back, a key held across startup sounded once, a released key stayed silent, and simulated MIDI and pointer releases stayed independent. Panic, loss of focus and an injected failure cleared pending input. A separate test delayed a saved project’s IndexedDB read and issued the command shortcut during restoration, then typed directly into the opened search. [Audio and field test](e2e/returns-and-display.spec.ts) · [Keyboard shortcut test](e2e/startup-shortcuts.spec.ts) |
| Phone performance with dialogs open | On a 360 × 640 touch viewport at DPR 2, the visible field behind the WAV receipt previously painted 59–61 frames every two seconds. Pausing just the visual renderer while a dialog is open reduced that to zero and reduced renderer task time from approximately 1,483 ms to 16–70 ms in three local samples. A simulated MIDI performance still produced audible PCM, recording analysis completed, and painting resumed after the last nested dialog closed. [Regression](e2e/stage-modal.spec.ts) |
| Borrowed Daylight | A full Studio UI export decoded as 24-bit stereo PCM at 44.1 kHz, 3,112,200 frames (70.57 s) including a two-second tail. FFmpeg measured −16.8 LUFS, −0.9 dBTP and 11.5 LU of loudness range. The seven-section test also exports and inspects an isolated recorded-guitar stem. [Arrangement and WAV test](e2e/borrowed-daylight.spec.ts) |

The release workflow records results from the packaged ZIP, the operating systems used, private WebKit storage, the Android emulator, the virtual CoreMIDI source and a byte comparison of the published ZIP. See the run associated with the tag for its result. Hardware measurements from a physical Korg, analog audio interface or phone remain outside these checks. [Tagged release](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/tag/v1.8.0) · [Release workflow](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml)

## Native release testing

The v1.7.0 CI build passed 240 Node tests and all 160 production-browser scenarios on Linux in both Chrome 158 and Edge 158. Windows Edge launched the exact release ZIP and passed its recording, WAV recovery, demo and portable project checks. On macOS, WebKit produced audible 48 kHz audio, but its nonpersistent browser profile rejected the WAV’s Blob in IndexedDB. The Android job stopped before boot because the emulator’s host was missing its PulseAudio library. The release gate withheld the GitHub tag. The 1.7.2 work adds byte-backed recovery and provisions the Android audio libraries before starting the emulator. [Original run and native artifacts](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46007809970)

A separate macOS 15.8.2 job exercised branded Chrome 158 and the real CoreMIDI backend with an OS-created virtual source. CHROMAFORGE accepted the channel-3 velocities 39, 78 and 116, recorded three matched note releases and both pedal edges, and filtered channel 1. Removing the source cleared its sustained notes. The re-created endpoint retained its CC74 mapping across reload and produced a second audible 48 kHz recording. The two WAVs contained 155,648 and 96,000 stereo frames. This experiment exercised the operating-system MIDI path with a virtual endpoint. It did not measure a physical keyboard or USB transport. [CoreMIDI run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46010303640)

Corrected storage saved a 105,906,220-byte stereo WAV in 102 chunks inside a real nonpersistent Linux WPE WebKit 27.2 session. After navigation, every byte matched. In Chrome, exhausting a 65,536-byte test-origin quota preserved the previous WAV and increasing the quota allowed the next save. Linux WebKit also downloaded real live and Studio PCM24/float masters and all three Timeline pan stems. The original Timeline rejected the PCM24 input before it could be exported. [Native Mac recording regression](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46010597772)

Native macOS WebKit subsequently passed the packaged recovery flow and six precision checks. These included the downloadable float Timeline cancellation fixture, per-track pan, and 24-bit detail after import. The candidate also shows a reload action while the instrument script loads, and displays the startup error if rendering fails. [Corrected native mastering run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46011025570)

Seventeen adjacent Timeline and recovery workflows passed in Linux WebKit. A saved 12-minute, 8 kHz take retained its final PCM sample after reload, and a three-minute imported source survived a portable transfer to a fresh profile. WebKit supplied a stereo downmix when the test source advertised four or eight channels. The instrument exposed stereo capture and explained the limitation. The discrete-lane cases remained required in Chrome, where all eight recorder/multichannel scenarios passed.

## Version 1.7.1

The mastering update adds 24-bit PCM and 32-bit float files from live recording, Studio and Timeline. [Mastering workflow and measurement results](docs/MASTERING.md)

| Measurement | Observation |
| --- | --- |
| Live WAV | Chrome and Edge produced signed PCM24 and IEEE float WAVs containing musical signal below 16-bit resolution. Changing recording quality, downloading, reloading the tab and retrieving Last WAV preserved the selected precision and exact file bytes. |
| Studio master | FFmpeg decoded all three masters at 44.1 kHz, stereo, 132,300 frames. All first transients landed at frame 7,981. Maximum PCM24 rounding error against float was 0.000000059604645, half a 24-bit code. |
| Timeline mix | Raw float master exports preserved a −2.0 FS input and a +1.99999976 FS input. Packed PCM24 preserved individual positive and negative least-significant bits below the peak-protection knee. Eight simultaneous pairs of signed 24-bit sine or noise signals cancelled to zero over 705,600 examined float channel samples in four exports. |
| Pan and splits | Nine mono/stereo balance renders measured +3.0103 dB hard to each side relative to center, with exact silence opposite. Splitting the same stereo take and splitting two linked unity-warped takes each preserved the complete downloaded float WAV byte for byte. |
| Sustained playing on 1.7.0 | A 241.05-second Chrome performance delivered 5,992 simulated attacks, sustain, expression and preset changes. The resulting 243.92-second stereo file had zero clipped frames. Panic released the final sustained chord and the recording ended with 3.308 seconds of exact digital silence. This used simulated MIDI and virtual audio output. |

## Version 1.7.0

The [measurement report](docs/BENCHMARKS.md) contains raw keyboard-event and audio-frame timings, independent decoder results, a first-use walkthrough and the comparison conditions. [GitHub Actions](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml) records release-specific operating systems, browser versions, gate results and the published asset.

| Workflow | Release evidence |
| --- | --- |
| Physical string synthesis and new music | Eight new instruments preserve the first 3,080 factory programs, bringing the catalog to 3,088. Measured live and offline output responds to pitch, excitation, decay and modulation. Wire & Weather uses six original tracks, a 143 BPM conductor, four sections, two automation lanes and kick-keyed compression. [Model and listening tests](docs/STRING-MODEL.md) |
| Seeded note chance | Repeats yielded two attacks in the first pass and four in the second for a known seed. Live and offline worklet messages and independently decoded SMF matched all pitches and velocities. Both WAVs contained the expected six attacks. Undo, reseeding, saved projects and older phrases were exercised. |
| Automated mix | Draw, drag, type, undo, save/reload and seek were tested with hold and linear lanes. Across a 120→60 BPM marker, the rendered duration of a gate with fractional endpoints measured within one 44.1 kHz frame. Post-return automation silenced a ringing echo. Synth and percussion stems muted and reopened as authored. |
| Hardware MIDI parts | Named destinations and channel settings reopened disarmed. Simulated input/output ports covered late arming, state recovery, repeated notes, unplugging, re-arming, Panic, loopback isolation and offline rendering without triggering an external note. |
| Linked takes and file fidelity | Matched warp/comp decisions retained a common sample clock across generated microphone sources. Independent FFmpeg and SciPy decoding measured stem alignment, stereo preservation, edge fades, zero input leakage at pan endpoints and 16-bit transfer at unity. [Numeric results](docs/NEUTRALITY.md) |
| Demo listening | Monitor-only Listen starts from the library without overwriting the working arrangement. Tests exercised switching, cancellation, failed loads, isolated capture and regular track inspection. The optional Learn courses and handbook explain the related workflows. |

## Version 1.6.0

Both GitHub jobs passed 216 Node checks. Chrome 158 passed 137 of 139 browser scenarios. The render range showed its validation message twice, and a Studio meter edit failed to display 5/8. Edge 158 passed 138 of 139 scenarios and reproduced the duplicated range message. GitHub skipped the release, and v1.6.0 was left untagged. [v1.6.0 check run](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/runs/46005147599)

| Workflow | What was exercised |
| --- | --- |
| Play and save on different screens | At 320×568, 360×740, 390×844, 640×320, 768×1024, 1280×720 and 2560×1080, the browser reached the audio controls, played pads, made an audible WAV and recovered it, searched help and opened a demo. Measurements checked horizontal overflow, pointer hit locations and 44-pixel primary touch controls. Separate editor tests covered rotation, ultrawide layout and 200% CSS zoom. Testing used emulated viewports on desktop browser engines. |
| Factory programs and sound design | All 3,080 patches produced distinct level-independent PCM signatures. The original 520 programs retained their serialized hash and order. The 2,560 new sounds were calibrated on a reference phrase and stressed across registers. A periodic stereo WAV became two wavetable frames, and measured partials followed recorded position changes in live and offline audio. Scala keyboard maps produced the expected four frequencies and an intentionally silent key in both paths. |
| Twelve demo songs | Every bundled file was downloaded, imported and rendered. The imported part counts matched the source; every named section contained measurable audio. Section RMS ranged from 0.0221 to 0.0943 and the highest measured peak was 0.6165 of full scale. Render durations were within 1 ms of their stored conductor durations without effects tails. |
| Groove pool and sample kit | A/B preview measured second attacks at 250 and 312.5 ms before and after a groove. Apply/undo/redo, gate preservation, pedal events, recovery drafts and project transfer were checked. The sampler split a known four-tone source into four pads; hits, exported pattern pitch, silent gaps, one-shot extraction, undo and reopening were verified. |
| Scene capture and range output | A two-scene take retained its quarter-note positions, fractional stop, tempo and MIDI pitches. The WAV length matched the conductor within one frame. Selected-range export preserved a held note across the left locator and excluded later attacks from its tail. A rendered selection with linked Timeline and Studio content repeated and sought on the monitor output without entering a live master recording. |
| Groups, returns and crossfader | A short pulse produced a dotted-eighth echo at 375 ms and a measurable room tail. Muting its assigned group produced digital silence. A/B assignments gave the full selected side at each end and the expected equal-power midpoint. Routing and assignments survived project serialization. |
| Multichannel capture and recovery | Four generated media channels were routed into two stereo takes. Exported PCM had the expected channel frequencies and sample-aligned impulses. One undo/redo covered both tracks. Portable reimport in a fresh profile retained byte-identical audio. Cancellation, quota failure, grouped recovery and durable named-save acknowledgment were exercised. |
| Live analysis and transport | The tuner followed a phase-opposed stereo tone, a different reference A4 and a recorded 329.63 Hz Studio sample. Spectrum levels and sweep frequencies were measured on the master. External MIDI output tests checked 24-PPQN timing, transport bytes, seek and cancellation. Incoming simulated MIDI tested clock diagnostics, port changes and permission-denied fallback. |
| Learning and recovery | Lesson and handbook search, alias results, examples, five course paths, keyboard navigation, skip and replay were exercised. The preset explorer exercised user-bank transfer, duplicate imports, conflicts and malformed file rejection. |

These comparisons use generated or imported audio and simulated MIDI ports. Physical Korg controllers, multichannel USB interfaces, phone speakers and headphone latency require device testing. The framework records the remaining functional and hardware comparisons against the Live 12 reference. [Workflow inventory](docs/SUITE-WORKFLOWS.md) · [Device inventory](docs/SUITE-DEVICES.md)

## Version 1.5.0

The integrated test suite passed 172 automated model, scheduling, storage, DSP and file-format checks on Node 24. The release workflow runs the production application independently in desktop Chrome and Edge. [Browser run logs](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions/workflows/check.yml)

| Workflow | Measured result |
| --- | --- |
| Tempo, meter and note continuity | A multitrack MIDI fixture retained its tempo events, meters and beat-35.5 endpoint through import, project reload and MIDI export. Audio checks measured four attacks on the expected time map. A second fixture compared the sound of an uninterrupted note with the sound on each side of the eight-bar scene boundary. |
| Track processing and bounce | Tests measured shelf attenuation, stereo collapse, compressor gain reduction and makeup in rendered PCM. A track bounced into Timeline retained its isolated audio and began muted at beat zero. Undo, redo, named saves and portable audio were exercised. A project switch during an outstanding bounce left the replacement project's history intact. A two-second song still exported exactly 88,200 frames after adding a muted six-second print and after reopening it. |
| Long WAV and stems | With an opening signal, a silent middle and a late signal, a 490-second render produced exactly 21,609,000 stereo frames at 44.1 kHz. The 16-bit mix was 86,436,044 bytes. The 32-bit float stem was 172,872,058 bytes. Cancellation and retry also passed. Twenty minutes including effects tails is the offline song limit; the live performance recorder has separate limits. |
| Melody transcription and piano roll | Browser tests used a stereo test melody with opposing channel polarity and a stored Timeline asset. They checked detected pitches, relative velocities, rests, audition, cancellation, replacement and recovery from an invalid offset. Additional tests checked swing, scale fitting, time stretching and velocity ramps applied to selected notes. These fixtures do not measure accuracy on arbitrary music. |
| FM and Studio Stage | Tests measured sidebands in live-recorded and offline FM output, the spectrum under index decay and the attack interval across tempo changes. Studio Stage showed voices for a soloed synth, cleared them when muted, identified isolated drum hits, stopped with transport and responded to live keyboard input. |
| Custom tuning | Real Studio stems measured 240, 360 and 480 Hz for an octave-repeat scale and 240, 360 and 720 Hz for a 3:1 repeat, each within 1 Hz. The live keyboard recording reproduced the 3:1 result. Tests also exercised user preset and project reload, rejection of a malformed file and reset to 12-tone equal temperament. |
| Original example | Glass Voltage imported as four parts. Its rendered 44.1 kHz stereo PCM contained audio through all three meters and matched the score duration of 24.935 seconds to one sample with a zero-second tail. The exported MIDI retained a single lead note from beat 29.5 through beat 34.5. |
| External MIDI | A simulated OS output received the expected channel bytes for virtual performance. Tests exercised a disconnected device, reconnection and panic, and checked that input arriving from hardware did not echo to that output. |
| Backward compatibility | A project exported from the 1.4 release with five tracks and three scenes reopened with its original fields intact. FM controls received their neutral defaults. |

The [workflow benchmark](docs/SUITE-WORKFLOWS.md) links to repeatable scenarios and describes outstanding engineering and validation. Testing used virtual audio and MIDI inputs. Physical Korg operation, driver latency, long-session reliability on musicians’ computers, and comparative usability or listening results remain unmeasured.

## Version 1.4.0 multitrack song import

The musical fixture has a melody and timed drums, an opening program and bank, sustain and pitch bend, and notes beyond the eighth bar. Google Chrome and Microsoft Edge tests captured live Studio output, measured sound in the ninth bar of its offline WAV, parsed its arrangement MIDI, opened the saved project in a separate browser profile and checked the export again. Cancellation, malformed input, an over-length song, Undo and Redo were checked against an existing project containing Studio clips, a phrase, a Timeline and its own tempo.

At a 390-pixel touch viewport, the five-part example imported and played. On desktop, the guided workflow opened the original score, launched the arrangement, changed a note in the piano roll, wrote it back and verified that change in the exported MIDI. The unedited 24-bar example contains 652 note attacks. Its arrangement MIDI preserved their pitches, velocities and positions at 960 ticks per quarter note. These were browser and file-level checks. Hardware MIDI latency and Android audio output require measurements on a physical device.

The new percussion checks recorded off-grid hits through the live stereo master and rendered an isolated stem. Both retained distinct attack times and velocity levels. A separate browser test exercised opening and cancelling the real import worker, choosing a new file during an older read and selecting eight parts from a larger file.


An eight-track, 128-bar load check imported 8,064 note attacks. On the shared runner, Chrome for Testing reached the preview in 309 ms and the arrangement in another 279 ms from the commit click. Short master recordings covered the transition between the first two scenes and a passage in the last scene. Physical-controller latency requires a device measurement.

## WAV recording and download recovery

Google Chrome and Microsoft Edge each recorded a chord, downloaded stereo PCM, played the preview and retrieved the identical bytes and filename through **Project → Last WAV** after reload. A same-origin iframe without download permission blocked the automatic download. The recording still played inside the frame and could be downloaded from a standalone tab sharing its storage. A browser that partitions storage may keep a separate copy in each context.

Storage tests also covered quota or permission failures, corrupt data and overlapping writes. Actual Android share sheets and a physical MIDI controller were outside these checks.

## Earlier Timeline and session checks

Version 1.3.0 passed 118 Node checks and 58 production-browser scenarios in each desktop browser. [Instrument checks](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions)

| Area | Observed result |
| --- | --- |
| Take input and recovery | Input tests used a browser-generated 311 Hz signal. The production app handled permission denial and retry, device selection, level metering, worklet capture, a full-storage error followed by retry, nonzero PCM readback, audition, device release and a simulated disconnection. A separate synth-print check ran a 220 Hz backing take and measured silence in the new recording until the virtual instrument played. A fourth workflow closed a tab during capture, recovered its committed blocks in a new tab, auditioned the take and stopped it with Panic. All four recorder scenarios passed together. |
| Extended recording and import | The input worklet processed 12 minutes of stereo audio at 48 kHz and delivered all 34,560,033 test frames in blocks of at most 16,384 frames. Its monitor output stayed silent. A separate browser check imported a 12-minute mono WAV at 8 kHz, reloaded the stored asset and matched its duration and final sample. |
| Timeline editor | Eight model tests and two browser workflows in Chrome for Testing and the Microsoft Edge headless shell exercised 220 Hz and 440 Hz source takes, range replacement, splitting, undo/redo, warped timing and a stepped BPM. The downloaded bundle retained both source assets, the four expected sections, and exact warp and tempo values. Pointer dragging selected snapped beats 2–6. Keyboard input advanced one bar, and undo restored the earlier track list. |
| Timing, comp joins and render | Four DSP checks measured pitch and stereo phase under two local warp ratios and stepped tempo. They cover PCM transient placement, ranged reads, crossfades, track routing, headroom and resampling alias rejection. A production-browser check imported a 22.05 kHz tone. It measured 770 Hz in the live Studio capture, Timeline mix, song master and Timeline-track stem, with the tone absent from the drum stem. The corresponding offline exports contained exactly 176,400 frames. A ten-minute, 8 kHz mono source also rendered to exactly 26,460,000 stereo frames at 44.1 kHz (105,840,044 bytes). Its 223 Hz opening, silent seventh minute and 937 Hz tail at 599.4 seconds were preserved. |
| Learn and mobile access | Six progress-model tests passed, including upgrade from the earlier library. Seven guided browser scenarios plus the offline handbook scenario passed in Chromium 158.0.8127.0, Google Chrome for Testing 158.0.8127.88 and the Microsoft Edge 131.0.2903.147 headless shell. They exercised synth print, source audition, stem download, comp selection, warp and tempo edits. At 320 px, keyboard navigation reached the Timeline, restored focus on exit and retained lesson position across reload. A cold navigation with a delayed workspace chunk focused and scrolled to the timeline without horizontal document overflow. |
| Draft recovery | Six browser workflows covered competing tabs, a dirty working branch, per-tab session reopening, anonymous reload and explicit discard with IndexedDB blocked, exact restoration of a project with a WAV larger than 1 MiB, a concurrent edit during a delayed named save, and retry after an aborted write or simulated quota failure. A model regression also checked stale restore and deletion. |
| Portable audio projects | Five focused test groups exercised incremental digests, packed 24-bit stereo, ranged reads, retry/recovery, cancellation and atomic rejection of invalid audio or conflicting asset IDs. Cancelling during verification or database commit wrote zero imported assets. In Chrome and Edge shells a three-minute, 17,280,044-byte source transferred between clean browser contexts with an exact WAV byte match. A separate ten-minute, 105,840,044-byte stereo ingestion also passed. |
| Equipment | Mic and MIDI checks used simulated inputs. USB/audio-driver behavior, physical microphone quality, converter latency and the specific Korg model still call for a hands-on run. |

## Established instrument checks from version 1.2

| Area | Observed result |
| --- | --- |
| Integrated Node checks | 93 tests passed on Node 24.22.3. The integrated checkout also passed TypeScript validation. |
| Integrated browser suite | The 1.2 release workflow ran 40 end-to-end scenarios independently in Chrome and Edge. They exercised the built instrument from first sound and lessons through multitrack editing, capture, project recovery, and WAV, MIDI and stem downloads. The Instrument checks link below opens the browser jobs and their full results. |
| Piano roll in Chrome and Edge | Both desktop and narrow-screen touch editor workflows passed in Google Chrome for Testing 158.0.8127.88 and the Microsoft Edge 131.0.2903.147 headless shell. The built UI created a note, quantized and transposed it, then moved and resized it through actual pointer gestures. It duplicated/deleted the note, undid/redid edits, added a macro point, sounded the new pitch and exported the exact revised values in project JSON. A second scenario tapped a cell to create a note and entered an exact bipolar automation value on a 390-pixel touch viewport. |
| Learning | Five model tests and four production-browser workflows passed. They cover progress persistence, replay, skipped versus practiced actions, mobile keyboard focus, routing into a preset dialog, Studio practice and a downloaded arrangement MIDI file. |
| Retrospective capture and live arp | Three production Chromium scenarios recovered an earlier patch/phrase, preserved the working sound after cancellation, checked exported arpeggiated attacks/gates against 1/16 and 1/8 timing, and verified virtual pedal/pressure reset with the arpeggiator enabled. Six capture and six arp tests passed, including a reproducible scheduler stall that checks pitch phase, gate length, and corresponding audio and recorded timestamps. |
| Phrase editing and clock | Twenty-one focused Node checks passed across `editor.test.ts`, `loop.test.ts` and `smf.test.ts`. They verify paired note movement through release tails, untouched source/pressure data, pedal closure, edit undo/redo, playback from edited layers, count-in, sustain, overdub, tempo changes and MIDI bytes. |
| Factory sounds | The instrument DSP rendered all 520 factory programs using role-specific 1.75-second reference phrases at 24 kHz. Strongest 50 ms stereo RMS ranged from −29.64 to −22.16 dBFS, with a median of −24.00 dBFS. The maximum pre-limiter sample peak was 0.3152. These are controlled reference measurements. User chords, effects and macro settings change output. |
| Studio audio workflows | Four production Chromium scenarios passed. They measured a three-track WAV’s pitch, pan and solo, proved audible preset auditions stayed out of the recorder, checked a reversed/transposed float stem with a precise two-second silent intro, and cancelled a 120-second bounce before successfully rendering again. Two scheduler checks exercised bar-quantized clip replacement, section repeats, natural end and Panic. |
| Offline rendering | In Chromium, the four-second demo arrangement plus a half-second release tail rendered exactly 198,450 stereo frames at 44.1 kHz. The 16-bit master peak was 26,250. The corresponding float stem was nonzero and aligned. A separate preset audition produced digital silence in the performance recorder. |
| Microphone sampler | A browser-generated 330 Hz tone supplied the input stream. The browser check exercises explicit acquisition, denial, cancellation while permission is pending, recording, WAV encoding and project export. Each acquired test track reaches the ended state after cancellation, completion or leaving capture. The separate worklet test checks the exact 15-second limit, stereo-to-mono downmix and silent monitoring. |
| Physical equipment | Automated MIDI tests simulate OS input ports and messages. The particular Korg model, USB path, driver, actual output latency, pressure support, physical microphone input quality and feel of the controller require a hardware run. |

## Repeatable release checks

Use Node.js 22.12 or later. Use the same release tag and browser version when comparing results.

```sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite serves the built application and uses real browser audio worklets. MIDI tests inject messages at the Web MIDI input boundary. File tests inspect downloaded WAV PCM, MIDI events and project data. Channel and device simulations let reconnect behavior be tested reproducibly.

The repository workflow configures separate branded Google Chrome and Microsoft Edge Linux jobs on Node 24. The local Chromium measurements above cover the executable used for those runs. Check the release commit’s Actions jobs to identify the browsers exercised in CI. [Instrument checks](https://github.com/CyberBASSLord-666/CHROMAFORGE/actions) · [Release tags](https://github.com/CyberBASSLord-666/CHROMAFORGE/releases)

For browser-specific local verification, point Playwright at the installed executable.

```sh
npx playwright install --with-deps chrome msedge
CHROMAFORGE_BROWSER=/opt/google/chrome/chrome npm run test:e2e
CHROMAFORGE_BROWSER=/opt/microsoft/msedge/msedge npm run test:e2e
```

Set `CHROMAFORGE_URL` to exercise an existing deployment. Reproduce the factory-level measurements with `node --import tsx scripts/calibrate-bank.ts`. To check the portable build, extract `dist/CHROMAFORGE-1.17.0.zip` into an empty directory and run `node scripts/play.mjs` from the extracted root.

## Hands-on acceptance

1. In a standalone Chrome or Edge tab, start audio, choose the physical input name and channel, and play a chord. Hold the pedal, release all keys, then lift the pedal. Confirm all voices decay and that Panic cuts held sound and effect tails.
2. Repeat one note rapidly and disconnect while a note is held. Reconnect, send a new note, and confirm one response per strike. Teach a physical CC to Heat, adjust its range, save a project and reopen it. Cross the pickup position before turning the control through its range.
3. Capture four bars with a controller or virtual keys. Overdub a fader sweep, undo the overdub, and repeat it. Drag a note in the editor and verify its revised pitch, time and duration. Export MIDI and inspect the conductor loop marker and expression events in your DAW.
4. Load a short Studio sample, build an arrangement with a synth and drums, and adjust pan and solo. Compare the offline stereo mix to live playback, then place aligned stems at the same starting time in a DAW. Verify the intended level and separation on your normal output device.
5. For a project under 16 MiB, export the project JSON and import it into a different browser profile. Confirm the patch, active phrase, device mappings, virtual controls, rearranged scenes and sample playback. Test a long set at the intended visual quality, polyphony and audio output. Browser timing, USB hardware and Bluetooth buffering can change the result.
6. Record a microphone or line-input performance on the audio Timeline. Record another pass at the same cursor, audition both takes and choose alternating beat ranges for the comp. Listen across the joins on headphones. Add an interior warp marker and a later tempo change, then check the result against a familiar click or reference track.
7. Export a complete project bundle, import it in a fresh browser profile and compare the arrangement, source takes, warp markers and comp joins. Place the rendered audio stems at a common start in your DAW and check alignment. Test storage on the device you intend to use for extended recording.
