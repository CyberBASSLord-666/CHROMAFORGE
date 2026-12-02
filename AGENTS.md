# CHROMAFORGE engineering instructions

## Continue from verified source

Read `docs/ENGINEERING.md`, `docs/PRODUCTION-ROADMAP.md`, and the relevant section of
`VERIFICATION.md` before changing a subsystem. Preserve existing user work and the
Site's current audience; inspect the actual access configuration before deployment
and do not change sharing as part of a release. Keep the production release distinct from a local
development checkpoint; do not attach old qualification results to changed code.

## Keep the approved product scope

Read `docs/PRODUCT-SCOPE.md`. The active product is an expressive instrument with
fast phrase capture and portable audio/MIDI handoff: **play → capture → export**.
The default experience should make those three tasks clear and dependable.

Full-featured DAW development and Live Suite parity are retired goals. Studio,
Timeline, native hosting and the historical comparison inventories remain a
legacy compatibility and maintenance track. Preserve access, recovery, playback
and export for existing projects; do not expand those systems from an old backlog
or comparison table. New user direction can change the scope; historical plans
alone cannot. Do not silently import a legacy song as a reduced instrument sketch.

Keep focused sketch saves and recovery separate from legacy session state.
Reuse the proven engine, MIDI path, phrase model, export codecs and learning
infrastructure instead of forking their behavior. Favor fixes that improve the
three core tasks over more workspaces, preset counts or processing families.

## Prefer established foundations

Before creating a parser, codec, transport, DSP subsystem, plug-in host, cache, or
framework utility, inspect the installed stack and established open-source
libraries, SDKs, and standard protocols. Reuse or adapt a suitable implementation.
Record the actual version, upstream source, license, shipping scope, tradeoffs,
and acceptance criteria in `docs/DEPENDENCY-DECISIONS.md`.

Custom implementation is appropriate when the available options fail a concrete
requirement. Document that requirement and keep the custom boundary small. Do not
adopt a dependency solely to reduce line count or replace a proven audio path
without compatibility and performance evidence. Do not describe a researched
candidate as an integrated feature.

## Work in measured iterations

Complete one coherent behavior change at a time. Establish the affected contract,
measure a relevant baseline, implement, refactor the touched boundary, verify it,
and update its documentation. Prefer the existing framework and platform tools
over new generic infrastructure. Keep high-frequency audio operations independent
of optional UI loading, unbounded allocation, and network activity.

Use focused local tests and the managed browser preview during development. Batch
changes before pushing a release candidate: GitHub Actions minutes are limited.
Do not repeatedly run full hosted matrices for routine iterations. Preserve all
required release gates; report a gate that was not run instead of implying it
passed. Retry a failed check only after diagnosing its failure or a documented
infrastructure cancellation.

## Keep source, learning, and evidence current

Update the README, handbook, roadmap, release notes, schema documentation,
dependency decisions, and verification record where behavior changes. User-facing
features need accurate tutorials and relevant action-checked lessons; preserve
existing lesson IDs and progress. Internal engineering work needs a reproducible
developer walkthrough rather than a fictional musician workflow.

Keep `package-lock.json` synchronized with dependency edits. Use npm's standard
CycloneDX SBOM command documented in `docs/ENGINEERING.md`; keep full license text
for distributed third-party code. Upgrade dependencies deliberately after checking
upstream compatibility, maintenance, security, and the affected tests. Avoid
unrelated major-version upgrades during a feature change.
