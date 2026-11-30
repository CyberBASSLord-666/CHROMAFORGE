# Browser audio diagnostics

`track-effects.html` measures the actual `TrackEffects` module with a stereo, 48 kHz `OfflineAudioContext`. Its generated sine fixtures check filter attenuation, effect order, dry/wet saturation phase, motion under a tempo ramp, matching phase in a selected range, and an edit that replaces an already scheduled graph. The page prints the measured values and thresholds as JSON.

With the source dependencies installed, use the project's existing Vite development preview. Open `/tests/browser/track-effects.html` at that preview's printed origin and select **Run audio checks**. If no development preview is running on your own computer, start one with `npm run dev`. The page needs the source modules served by Vite and is deliberately excluded from the built application's public directory.

The recorded run is in `docs/evidence/track-effects-response.json`. It includes the diagnostic and source hashes and identifies the browser precision captured during the run. These module measurements are separate from `e2e/track-effects.spec.ts`, which operates the application controls, saves and imports projects, freezes a track, and inspects exported or recorded audio. Run that spec against the production build using the normal Playwright configuration.

## Freeze source and channel layout

Open `/tests/browser/freeze-source.html` at the same existing development preview and select **Run freeze checks**. This page uses `StudioPlayback.renderArrangement`, creates a raw freeze, stores and reloads its actual WAV through the audio asset store, and renders the frozen arrangement. It compares every stereo frame, including the opening envelope. Its 12 checks cover mono sources with and without serial effects, bypass, true stereo, mixed mono/stereo clips at center and both hard-pan endpoints, the original mono equal-power level, and an untagged legacy cache.

The 44.1 kHz run is recorded in `docs/evidence/freeze-source-response.json`. This is a renderer and persistence integration check; it does not operate the application's UI or measure a live recording. The production-build UI regressions in `e2e/track-effects.spec.ts` separately exercise the Freeze control and compare exported PCM for mono, stereo, and mixed tracks. The original serial-effect test also checks the nonlinear third harmonic before and after freezing, so an input-level error cannot hide behind matching peak levels.

New raw caches retain their source channel layout separately from the stereo WAV container. A mono track remains mono before inserts and its track panner. A track containing stereo clips or panned drum pads uses a stable stereo source layout for all its clips; its mono intervals no longer depend on which future stereo node the scheduler has connected. Untagged older caches retain their stereo interpretation, and native insert prints always retain both output channels.
