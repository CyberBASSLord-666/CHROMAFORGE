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

## 3. Measure the whole initial JavaScript set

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
| Raw bytes | 1,159,459 | 1,068,619 | 90,840 / 7.83% |
| Per-file gzip bytes | 379,411 | 351,136 | 28,275 / 7.45% |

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

## 4. Check a standard format with an independent codec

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

## 5. Record the dependency and keep the evidence current

Use the [engineering guide](../ENGINEERING.md#dependency-inventory-and-updates) to
regenerate npm's standard CycloneDX inventory when the lockfile changes. Review
the exact version, upstream maintenance, license and deployment scope in the
[decision ledger](../DEPENDENCY-DECISIONS.md).

The MIDI codec is a development-only dependency. React and Vite were already
installed; this loading improvement added no runtime package. The broader audio
libraries listed in the ledger remain candidates until their adapters, measured
behavior and platform checks exist.

At each iteration, update the measured evidence and relevant tutorial alongside
the implementation. Retain the released results separately from checks performed
on a new development candidate, and batch hosted checks to conserve CI minutes.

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
retains the commands, before/after result and hashes. These results belong to the
separate development checkpoint and are not part of the 1.18.1 released ZIP.
