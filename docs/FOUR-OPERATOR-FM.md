# Four-operator FM

The sound designer now offers **Four-operator FM** as a separate oscillator shape. Every operator has a frequency ratio, level and its own attack, decay, sustain and release envelope. Four selectable algorithms connect the operators, and operator 4 has bounded feedback delayed by one sample. The existing **Two-operator FM** shape keeps its original synthesis path and sounds.

## Start with an original sound

1. Open **Design → Oscillators**. If a recorded instrument is selected, choose the internal synthesizer source first.
2. In **Oscillator A → Wave shape**, choose **Four-operator FM**. The four operator panels appear beneath the oscillator controls.
3. Choose **Four-op tine**. Play a short chord and hold it. Two independent pairs combine a bright attack with a softer sustained tone.
4. Click the displayed value beside **Operator 2 → Frequency ratio**. Enter `3`, then choose **Apply**. This changes that modulator to three times the played oscillator frequency. Try `3.5` for an inharmonic texture.
5. Set operator 2’s **Level** to approximately 45%, then shorten its **Decay** to `0.2 s` and its **Sustain** to 0%. The initial strike becomes brighter and then settles toward the carrier tone.

The ratio applies after oscillator A/B tuning, glide and per-note pitch expression. A carrier is an operator that reaches the source mix. A modulator changes another operator’s phase; its level controls modulation depth. Full modulator level provides up to eight radians before the high-register taper. A carrier’s level changes its amplitude.

## Hear how routing changes the sound

Choose **Operator routing** and compare these four algorithms with the same operator settings:

| Algorithm | Modulation path | Audible carriers |
| --- | --- | --- |
| One stack | 4 feeds 3, 3 feeds 2, 2 feeds 1 | 1 |
| Two pairs | 2 feeds 1; 4 feeds 3 | 1 and 3 |
| Three modulators | 2, 3 and 4 independently feed 1 | 1 |
| Four carriers | No cross-operator modulation | 1, 2, 3 and 4 |

The operator headings update their **Carrier** and **Modulator** labels when you change the algorithm. In the two-pair algorithm, changing operator 4 affects the pair containing operator 3; it does not affect the operator 2-to-1 pair. Muting operator 3 stops that pair’s output.

Select **Four drawbars** to hear additive synthesis within the same engine. Its ratios are 1, 2, 3 and 4. Turn individual operator levels down to remove harmonics. The engine normalizes the selected carrier mix by the number of carriers; it does not renormalize when you move a level. Reducing a level therefore reduces its contribution predictably.

## Shape each operator’s envelope

Each operator begins its own attack when the voice starts. After reaching full amplitude, it decays toward its sustain level. When the actual voice releases, each operator falls from its current envelope value over its own release time. The sustain pedal keeps those envelopes held after the physical key is lifted. Per-note pitch and pressure remain independent between simultaneous voices.

The main amplitude envelope still shapes the final sound. To hear a long operator release, give the main envelope enough release time too. Changing an operator’s release while a note is already releasing applies to the next release. Mono legato follows the existing voice’s envelope instead of retriggering every operator for each overlapping key.

Try the **Bloom pad** starting sound. Operators 2, 3 and 4 have different attack times, so the timbre develops while the chord is held. Change operator 3’s attack to `0.1 s`, listen again, and then restore it to `1.3 s`. The carrier’s envelope can remain steady while the modulators change the harmonic content.

## Add feedback and a second oscillator

1. Load **Glass cascade**. Play a low or middle note.
2. Move **Operator 4 feedback** upward gradually. The feedback uses the preceding output sample, with a bounded transfer function. It can create more complex upper content without an instantaneous recursive loop.
3. In **Oscillator B**, choose **Four-operator FM**. Set **Fine detune** to around 5 cents and move **Blend A → B** toward the middle.
4. Play several overlapping notes, then try per-note pitch expression or the sustain pedal.

A and B share the visible operator settings but own separate phases, operator envelopes and feedback memory. Every played voice also owns its own operator state. The other oscillators, sub oscillator, noise, filter and effects remain available around the FM4 source.

Ratios, levels, feedback and algorithm routing are smoothed during edits. Envelopes update per sample. The high-register safety treatment reduces modulation when sidebands approach the current rendering rate’s Nyquist limit and fades out operators whose requested frequencies approach that limit. Bright low-register settings therefore become less bright in very high registers. This is a bounded synthesis treatment; it is not a claim that every possible feedback spectrum is alias-free.

## Original starting sounds

| Sound | Algorithm | Intended starting point |
| --- | --- | --- |
| Four-op tine | Two pairs | Short bright strike, warmer sustained keys |
| Glass cascade | One stack | Inharmonic bell with a descending brightness envelope |
| Bloom pad | Three modulators | Gradually changing sustained harmony |
| Four drawbars | Four carriers | Harmonic additive tone with independent levels |

The starting sounds replace the oscillator, amplitude, filter and effect settings needed for that voice. Personal macro and visual mappings stay with the patch. Their assigned legacy FM ratio/index controls still address the two-operator oscillator; four-operator ratios and levels are edited in this panel.

## Save, reopen and use the sound in Studio

Save the edited patch or project, then reopen it. All four operator envelopes, ratios, levels, feedback and routing remain editable. A project with FM4 in either the played patch or a Studio track uses **project format 18**. A project without new settings continues to use the lowest format required by its existing features.

Add the sound to a Studio track and use it in an arrangement. Live playback and offline exports run the same synthesis implementation. A full patch replacement resets omitted FM4 settings to their defaults, so a newly chosen sound cannot inherit a previous patch’s custom algorithm. Ordinary parameter automation changes only the addressed parameter and keeps the operator program intact.

Four-operator settings are currently patch controls. Dedicated automation targets for every nested operator parameter, additional operator waveforms, arbitrary user-drawn algorithms and per-operator filter stages are not part of this implementation. Existing overall cutoff, gain, expression and other supported automation targets remain available.

## Bounds and verification

| Control | Supported range |
| --- | --- |
| Frequency ratio | 0.125–16 times the oscillator frequency |
| Operator level and sustain | 0–100% |
| Operator attack | 1 ms–10 s |
| Operator decay and release | 5 ms–20 s |
| Operator 4 feedback | 0–95% |
| Algorithms | Four fixed acyclic cross-operator routings, plus delayed operator-4 feedback |

`tests/fm4.test.ts` covers a captured pre-change two-operator stereo PCM fingerprint, expected carrier/sideband spectra, separated pair routing, different operator releases, independent A/B state, MPE pitch and pressure, sustain, patch reset transitions, project transfer and malformed data. It compares 128-frame and 512-frame rendering with a complete offline buffer across exact note events and timed operator edits. The compared buffers are sample-identical.

The high-register probe verifies finite bounded output at 24, 44.1 and 96 kHz. In a separate 24 kHz probe, 16× modulators on a 3 kHz carrier become out of band and are muted: the resulting signal matches the unmodulated reference, with measured 6 kHz and 9 kHz components below 0.00001 amplitude. Those measurements describe these probes and do not certify arbitrary feedback settings.

Run the focused checks from the repository root:

```sh
node --import tsx --test tests/fm4.test.ts tests/fm.test.ts
```

The development route `/tests/browser/fm4.html` exposes **Run FM4 checks**. It uses the production sound designer for edits and save/reopen, then compares a production AudioWorklet’s stereo output with the same DSP rendered offline. Its event sequence includes two notes, independent pitch and pressure, sustain, note releases and a timed routing/feedback change. **Play checked phrase** auditions the resulting browser-rendered buffer. Physical controllers, interface latency and long-session performance require separate acceptance checks.

The managed browser run passed all **six checks**. Both stereo planes matched exactly across 48,000 frames at 48 kHz (maximum PCM difference 0); the finite rendered signal had RMS 0.02048 and peak 0.16068. The affected synthesis, model, preset, tuning, sampled-instrument, MPE and transport regression run passed **94 tests**, including the complete 3,092-program factory render check.
