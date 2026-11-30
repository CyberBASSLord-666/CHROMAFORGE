# Browser audio diagnostics

`track-effects.html` measures the actual `TrackEffects` module with a stereo, 48 kHz `OfflineAudioContext`. Its generated sine fixtures check filter attenuation, effect order, dry/wet saturation phase, motion under a tempo ramp, matching phase in a selected range, and an edit that replaces an already scheduled graph. The page prints the measured values and thresholds as JSON.

With the source dependencies installed, use the project's existing Vite development preview. Open `/tests/browser/track-effects.html` at that preview's printed origin and select **Run audio checks**. If no development preview is running on your own computer, start one with `npm run dev`. The page needs the source modules served by Vite and is deliberately excluded from the built application's public directory.

The recorded run is in `docs/evidence/track-effects-response.json`. It includes the diagnostic and source hashes and identifies the browser precision captured during the run. These module measurements are separate from `e2e/track-effects.spec.ts`, which operates the application controls, saves and imports projects, freezes a track, and inspects exported or recorded audio. Run that spec against the production build using the normal Playwright configuration.
