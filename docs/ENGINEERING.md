# Engineering approach and iteration guide

Updated **1 December 2026**.

CHROMAFORGE prioritizes established open-source libraries, SDKs, and standard
protocols wherever they satisfy the product's musical, reliability, portability,
performance, and licensing requirements. Integration includes careful adaptation,
measurement, documentation, and maintenance. Reusing a library is not evidence
that a workflow or device has been qualified.

## Decide what to reuse

Start with the existing stack. React provides component loading, rendering and
error boundaries; Vite provides the build graph; Web Audio and Web MIDI provide
browser device APIs; fflate and saxes already provide archive and XML parsing;
the optional native companion uses Pedalboard and websockets. Extend those
foundations before adding an overlapping framework or protocol.

For a new dependency, record a short decision in
[Dependency decisions](DEPENDENCY-DECISIONS.md): the problem, alternatives,
upstream source, exact evaluated version, license, deployed scope, maintenance
evidence, adapter boundary, tests, and rollback. Prefer a small adapter that keeps
application models independent of the library's internal object graph. Evaluate
runtime dependencies and development-only references separately.

For audio integrations, measure sample rate, channels, latency, seek and loop
behavior, note-off and sustain, live/offline parity, cancellation, tail ownership,
memory, and cleanup. Version a changed sonic algorithm when old projects would
otherwise sound different. Retain a proven path while qualifying an optional
replacement. File importers must retain explicit byte, event, duration, and
allocation limits, even when a decoder comes from a library.

For protocol work, use the published protocol and an independent peer or codec.
A self-round-trip only proves that two local implementations agree. A successful
virtual device check does not qualify physical hardware or arbitrary vendors.

## Complete one useful iteration

1. State the observed problem and affected behavior. Read its existing tests,
   limits, and release evidence.
2. Capture a reproducible baseline: bytes, allocation, timing, output error,
   latency, or another measure that corresponds to the problem.
3. Integrate the selected foundation behind a small boundary. Refactor duplicate
   logic only in the affected area; preserve musical state and file compatibility.
4. Exercise success, failure, cancellation, and cleanup where the change affects
   them. Use independent expected values or an external implementation for
   interoperability checks.
5. Record the actual result and its limits. Update the user guide and lessons for
   changed workflows, or the developer walkthrough for internal work.
6. Batch a coherent release candidate. Run the required release gates once the
   local evidence is clean; inspect failures before spending more hosted minutes.

## Local checks and startup measurement

Use the locked dependency graph:

```sh
npm ci
npm test
npm run build
npm run measure:startup
```

During implementation, run only the tests that exercise the affected contract;
the complete model suite and production build belong at the integration
checkpoint. UI changes require the real browser controls where the environment
supports them. Follow the managed preview instructions instead of starting a
second development server.

`measure:startup` reads Vite's generated `.vite/manifest.json`. It follows static
imports from `index.html`, counts each JavaScript and CSS asset once, and reports
raw and per-file gzip bytes with SHA-256 identifiers. Dynamic entries are listed
separately. This is a static payload measurement: it does not establish first
paint time, interaction latency, real server compression, or a reduction in the
complete installed application. Fonts, audio assets, and dynamically opened
workspaces are outside its totals.

Use React's module-level `lazy` with a nearby `Suspense` boundary for optional
panels. A collapsed editor must defer its body, not merely hide it with CSS.
Keep the shell, dialog close control, audio engine and unrelated workspaces
mounted while a panel loads. Contain failed optional loads with a local React
error boundary; never reload the page or dispose the instrument automatically.

## Dependency inventory and updates

npm already generates the standard CycloneDX format. Regenerate the committed
inventory after changing the lockfile:

```sh
mkdir -p docs/dependencies
npm sbom --sbom-format=cyclonedx --sbom-type=application --package-lock-only --include=dev --include=optional --include=peer > docs/dependencies/npm.cdx.json
```

The explicit include flags retain development, optional and peer components even
when the local npm configuration normally omits them. The lockfile inventory
includes development tools and platform-specific optional packages. It is not a
claim that every listed package ships in the browser. The initial inventory was
generated with npm 11.19.1 in CycloneDX 1.5 format and contains 84 components.
The deployment scopes and upstream licenses are summarized in
[Dependency decisions](DEPENDENCY-DECISIONS.md). Runtime notices live in
`public/licenses`; development-only notices live in `docs/licenses`.

The inventory does not include the user's separately installed native plug-ins,
Python environment, downloaded separation models, or original/third-party media
assets. Those retain their native setup and asset attribution records. Do not
label an npm inventory as a complete machine or native distribution SBOM.

Check upstream release notes, browser/runtime compatibility, license changes and
advisories before upgrades. Keep exact lockfile integrity hashes. Apply targeted
updates with relevant tests; avoid a broad `npm audit fix --force` or unrelated
major upgrades. The native requirement files have their own supported Python and
binary compatibility constraints.

Do not regenerate the SBOM during every build: npm includes a generation timestamp
and serial number. Commit it with the reviewed dependency change so the standalone
release archive remains reproducible.

## Learning and evidence

User-facing capabilities need an accurate, usable lesson that teaches a musical
outcome. Internal refactors need a developer explanation of what changed, why,
how to reproduce the measurement, and what remains unqualified. Neither category
should inflate the other category's lesson counts.

The [reuse and performance walkthrough](lessons/engineering-iteration.md) covers
the first implementation of this approach. The
[production roadmap](PRODUCTION-ROADMAP.md) tracks remaining product work; the
[verification record](../VERIFICATION.md) separates development results from
released cross-platform evidence.

## Primary references

- [React lazy](https://react.dev/reference/react/lazy)
- [React Suspense](https://react.dev/reference/react/Suspense)
- [Vite build manifest](https://vite.dev/guide/backend-integration)
- [npm SBOM command](https://docs.npmjs.com/cli/v11/commands/npm-sbom/)
