# Workshop: reuse a foundation and measure the result

This developer workshop explains the 1.18.1 loading and MIDI verification changes.
It uses the project's actual React, Vite, npm and MIDI codec integrations. It does
not add a musician lesson or alter existing learning progress.

## 1. Identify the boundary before choosing a dependency

Read `src/App.tsx` and `src/editor/PhraseEditor.tsx`. The main workspaces already
used React's `lazy`. The remaining opportunity was optional panels whose modules
were imported eagerly, including a Phrase editor whose body was hidden until
opened. Hiding the body did not defer downloading its code.

Keep the small Phrase editor disclosure and its `open` state mounted. Load the
extracted `PhraseEditorBody` only when `open` is true. Declare the lazy component
at module scope so normal renders do not create a new component identity. The
editor body still unmounts on close, preserving the previous behavior of transient
selection and grid controls.

Open the real app, expand **Phrase editor**, select **Add note**, then use **Undo
phrase edit**. Change **Snap**, collapse and reopen the editor. The temporary
Snap selection resets as before, while musical edits are owned by the phrase
history. This confirms the extraction did not move musical state into the loader.

## 2. Use the framework's loading and failure controls

`OptionalPanelBoundary` combines React's error-boundary lifecycle with Suspense.
It sits around optional content, inside the existing dialog shell or Studio
workspace. A loading panel therefore retains its Close button and surrounding
controls. A rejected load produces a local alert rather than reaching the global
startup handler, which disposes the instrument after an uncaught failure.

In the managed development preview, open:

```text
/tests/browser/optional-panels.html
```

The fixture deliberately rejects one lazy module and resolves another. Its four
checks verify that a stateful sibling remains mounted, keeps ticking and accepts
input; keyboard focus and the original dialog Close action remain available; and
successful loading still works after the independent failure. The fixture's
expected error is caught locally. Its final `#results` reports the actual checks.

This is failure containment, not an automatic retry mechanism. React caches a
lazy component's rejected promise. The interface offers reload guidance without
reloading or discarding work automatically.

## 3. Preserve keyboard access while content changes

The first release candidate caught a gap that a click-through review missed:
Tab left the Project desk while its body was loading. Native modality prevented
background interaction, but did not keep every Tab stop in the document's dialog.
The existing keyboard test failed in both Chrome and Edge, so the candidate was
not published.

Read `src/ui/modalVisibility.ts`. Its small adapter uses pinned `focus-trap` and
`tabbable` for Tab navigation and nested focus scopes. All native modal callers
use this helper, including Learn and Stage settings. Native `showModal()` and
`close()` continue to manage modality, initial focus and return focus. The trap
must not independently consume Escape or move focus back to a second target.

The modal lifecycle uses `useLayoutEffect`. Its cleanup closes the native dialog
before React removes the element. A passive effect had run too late during a
nested close: the child was already detached, so native opener restoration was
lost and the resumed parent trap focused its first control. Closing before
detachment repairs that lifecycle using the framework rather than adding another
custom return-focus router.

Open the manual development fixture:

```text
/tests/browser/dialog-focus.html
```

Choose **Open loading dialog**. The stable Refresh control matches the Project
recovery shell; uncheck it before opening to test a Close-only shell. Use **F8**
to resolve the delayed body or **F9** to reject it. These fixture-only shortcuts
leave the loading shell free of extra test buttons. In a resolved body, open
**Open nested Dialog** and **Open nested native modal**. The preferred link and
native input must receive initial focus, and the visible React autofocus counters
must increment. Exercise **Call native close directly** as well as
**Close by unmounting**. Strict Mode also exercises immediate cleanup and
reopening of the same element.

Verify the shell while its content is still loading, after a rejection, and after
controls appear. Press Tab and Shift+Tab repeatedly; focus must remain inside
the current dialog. Open a nested dialog, close it, and verify the underlying
dialog resumes keyboard navigation before closing it and returning to the
original opener. Use actual browser keyboard input: dispatched DOM key events
cannot prove the browser's default focus traversal works.

Keep the original failing assertion. Fixing a loading-state defect by waiting
until loading finishes would remove the behavior the test is meant to protect.
The [dependency decision](../DEPENDENCY-DECISIONS.md#adopted-modal-keyboard-containment-through-focus-trap)
records the integration boundary and alternatives.

The production regression in `e2e/optional-panels.spec.ts` withholds the actual
Project desk module request until after its keyboard checks. It then resolves the
request, edits the session name, opens Project → Recordings and checks nested
return focus. Its separate failed-load test checks the error shell while an
already-playing phrase remains audible. The established keyboard and WAV receipt
tests stay unchanged.

The second candidate exposed a different integration boundary: the library's
default outside-click guard cancelled the export helper's temporary download
anchors, which are appended to `document.body`. The WAV receipt passed because
its download link lives inside the dialog. Read `allowOutsideClick` in the modal
adapter: native modality still owns background pointer targeting, while this
option permits synthetic download activation without releasing the keyboard
trap. No custom anchor whitelist or replacement downloader is needed.

Open **Project**, choose **Export JSON**, then **Export project bundle**. Confirm
each browser download completes and the downloaded project has the expected name
and format. The bundle path also exercises asynchronous packaging. After each
download, keep the dialog open and repeat Tab and Shift+Tab, then press Escape
and confirm focus returns to **Project**. The production regression performs
these checks and decodes the bundle with the already-installed `fflate` library.
Record a failed or cancelled release against its own commit; keep required gates
for the corrected candidate and cancel remaining known-bad work to conserve CI
minutes.

## 4. Measure the whole initial JavaScript set

From a source checkout with locked dependencies installed:

```sh
npm run build
npm run measure:startup
```

The measurement uses Vite's standard manifest to follow the entry's recursive
static imports. Shared dependencies are counted once; dynamic entries are listed
separately. Compare the totals, not only the main entry file:

| Static JavaScript | 1.18.0 baseline | 1.18.1 | Reduction |
| --- | ---: | ---: | ---: |
| Raw bytes | 1,159,459 | 1,090,037 | 69,422 / 5.99% |
| Per-file gzip bytes | 379,411 | 358,406 | 21,005 / 5.54% |

The [baseline](../evidence/startup-1.18.0.json) and
[after measurement](../evidence/startup-1.18.1.json) retain asset SHA-256 values and
the measurement method. The after report's `workspacePackageVersion` describes
the checkout running the command; the manifest/asset hashes identify the measured
build, including when an alternate output directory is supplied.

Opening a deferred panel still downloads and executes that panel. These figures
do not measure first-open responsiveness, total application size, mobile CPU or
real network compression. A startup-time benchmark needs a fixed browser,
device, profile, cache/network conditions, repetitions and a defined event to
measure. Do not turn a byte reduction into an unsupported time claim.

## 5. Check a standard format with an independent codec

Read `tests/read-midi.ts` and `tests/midi-interop.test.ts`. The test adapter now
delegates binary event parsing to pinned `midi-file` 1.2.4. It only maps the
library's decoded events into the existing assertion interface. The production
SMF importer retains its input limits and application-specific metadata handling.

Run the focused interoperability checks:

```sh
node --import tsx --test tests/midi-interop.test.ts tests/smf.test.ts tests/songMidi.test.ts
```

The new inputs come from upstream `writeMidi`, independently of CHROMAFORGE's
writer. They cover running status, type 0/type 1 files, conductor changes,
bank/program changes, overlapping notes, sustain, upper-zone MPE and MIDI ports.
The adapter preserves zero-velocity note-on wire status and existing UTF-8
metadata bytes rather than silently normalizing the assertions.

The production importer still rejects unsupported formats, invalid channel bytes,
oversized input and truncated files. A widely used codec is useful evidence of
interoperability, but its presence does not replace application input validation.

## 6. Record the dependency and keep the evidence current

Use the [engineering guide](../ENGINEERING.md#dependency-inventory-and-updates) to
regenerate npm's standard CycloneDX inventory when the lockfile changes. Review
the exact version, upstream maintenance, license and deployment scope in the
[decision ledger](../DEPENDENCY-DECISIONS.md).

The MIDI codec is a development-only dependency. React and Vite were already
installed; deferred loading itself adds no runtime package. The corrected modal
behavior adds `focus-trap` and its `tabbable` dependency, whose notices and measured
payload cost are included. The broader audio libraries listed in the ledger
remain candidates until their adapters, measured behavior and platform checks
exist.

At each iteration, update the measured evidence and relevant tutorial alongside
the implementation. Retain the released results separately from checks performed
on a new development candidate, and batch hosted checks to conserve CI minutes.

## 7. Retain the evidence before an audio assertion fails

A later candidate exposed a different problem: one packaged WebKit mixed-source
freeze comparison reported relative RMS error `1.065880395570743` against the
unchanged `0.0001` ceiling. The test had checked every frame, but wrote its JSON
only after the assertion and left the WAVs in temporary download storage. The
failure therefore established a real mismatch without preserving enough evidence
to locate it. A screenshot of the correct project controls could not explain the
audio.

Read the raw-freeze cases in `e2e/track-effects.spec.ts`. They now write both WAVs,
the input project and global, channel and two-second section measurements before
the PCM assertions. They then use **Project → Export JSON** to retain the actual
frozen project. Its portable archive includes the cache WAV, which can be compared
with the source and replay using the existing archive tools. No runtime export
format or PCM tolerance changed.

Serve the checksum-verified ZIP under investigation on port 4181, then run the
installed Playwright WebKit build from the source checkout:

```sh
CHROMAFORGE_URL=http://127.0.0.1:4181 npx --no-install playwright test e2e/track-effects.spec.ts --browser webkit --grep 'raw freeze preserves' --workers=1 --retries=0 --output test-results/freeze-untraced
```

Each case retains `freeze-before.wav`, `freeze-after.wav`,
`freeze-input-project.json`, `freeze-source-measurements.json` and
`freeze-frozen-project.chromaforge.json` in its Playwright result directory.
Compare sample rates, frame counts, finite samples, energy and channel/section
errors before forming a theory. A global error number alone cannot tell whether
source rendering, the saved cache or replay changed.
The [retained cache review](../evidence/1.18.1-webkit-freeze-cache-review.json)
shows this distinction on the six successful mixed-source captures, separating
bitwise PCM comparisons from approximate frequency and gain measurements.

For a separate timing observation, enable the observer and use a different output
directory. Playwright clears its selected output directory at the start of a
run; reusing it would discard the untraced evidence.

```sh
CHROMAFORGE_TRACE_FREEZE=1 CHROMAFORGE_URL=http://127.0.0.1:4181 npx --no-install playwright test e2e/track-effects.spec.ts --browser webkit --grep 'raw freeze preserves' --workers=1 --retries=0 --output test-results/freeze-traced
```

The test-only helper in `e2e/freeze-trace.ts` records native source
start/stop/end/disconnect events and offline suspend/resume/render calls and
settlements. It uses audio clocks as well as wall-clock times, preserves original
arguments and return values, and caps the event store at 8,192 records. Inspect
the dropped-event count. Attaching a rejection observer marks the native promise
handled, so traced runs cannot qualify unhandled-rejection reporting. Awaiting
the original promise still receives the original rejection. An application's
existing `onended` callback may run
before the observer's listener, so a disconnect logged before an end event at the
same audio time does not establish premature cleanup.

Keep untraced and traced observations separate, and preserve the exact archive
hash. If a failure does not reproduce, report that limit explicitly. Do not
invent a cause, add a speculative audio change, relax the assertion or turn a
passing diagnostic into release qualification. Investigate relevant differences
in the real suite before submitting another candidate.

## 8. Use standard browser traces at a module-loading boundary

The complete packaged replay reached all three freeze comparisons successfully,
but an earlier cable-calibration case failed while opening its recorder input.
Calibration had saved a valid measurement; the input status then repeatedly
reported “Importing a module script failed.” Waiting longer for Input ready would
not resolve that caught rejection. The screenshot alone could not establish why
the recorder worklet module failed.

Use the installed Playwright runner's trace facility instead of writing a new
network or console recorder. `playwright.config.ts` now uses
`retain-on-failure` with zero retries. It records the failed attempt's actions,
console, requests, DOM snapshots and source references. Periodic trace screenshots
are disabled to avoid that additional capture work; a failure still retains its
ordinary screenshot. Open the downloaded trace locally:

```sh
npx --no-install playwright show-trace path/to/trace.zip
```

Inspect the failing action, the module request's status and headers, related
console messages and the source that requested it. The cable scenario also
attaches `virtual-interface-input-opening.json` after its original readiness
assertion. That attachment reads the test interface's context state, audio clock,
device call count, track lifecycle and available resource timing. It does not
replace native promises or alter the audio path. A worklet's request need not
appear in the main window's resource list; use the trace as complementary evidence.

For a focused investigation, `--trace on` keeps successful observations as well.
Use separate output directories for separate runs. When prior work may matter,
run the entire relevant multi-file sequence in each invocation rather than using
per-test repetition as a substitute for that sequence. Read the report's actual
worker indices: a preceding failed test restarts Playwright's worker and changes
the later browser history. Record that limitation even when a later audio
comparison passes.

## Follow-up: preserve strictness around a permissive codec

A separate development review found that the independent codec normalizes two
malformed encodings: a pitch-bend data byte outside seven bits, and a five-byte
zero delta. Current production output is already bounded, but an export oracle
should still catch a future regression that emits those bytes.

The development helper now bounds every decoded delta to `0..0x0fffffff` before
calling the codec's writer. After the existing container, message and end-of-track
checks, `writeMidi(decoded)` must reproduce the original bytes exactly. Its
default options preserve parsed running status and note-on-zero wire decisions.
This restores the lost checks using the established codec, without another
handwritten binary event reader.

The comparison is deliberately specific to canonical CHROMAFORGE exports. It
rejects nonminimal variable-length fields and time-signature encodings that the
codec normalizes. It does not make the production importer less tolerant of valid
external files. The numeric bound must precede encoding because the upstream
signed-shift writer is not safe for arbitrary unbounded values.

Four literal-wire regression cases were run against the old helper: three failed
as expected, while the production writer's existing bound passed. After the
guard, all 73 focused MIDI tests across 15 files and the explicit strict type
check passed. [Checkpoint evidence](../evidence/midi-oracle-guard-checkpoint.json)
retains the commands, before/after result and hashes. The guard was first verified
on a separate development branch and then included
in the corrected 1.18.1 candidate. The checkpoint records that original
before/after experiment; the main verification record reports integration results.

