/** Reproducible CPU measurements on the actual model, main-thread controller and worklet DSP.
 * Run with: node --import tsx scripts/measure-sampler.ts
 */
import { performance } from 'node:perf_hooks';
import { SynthEngine } from '../src/audio';
import { InstrumentDSP, registerRecordedBank } from '../src/audio/instrument.js';
import { loadRecordedBank } from '../src/audio/recorded';
import { FACTORY_PRESETS, makeProject, serializeProject, setControl } from '../src/model';
import {
  applyUserInstrument,
  parseUserInstrument,
  userInstrumentId,
} from '../src/model/userInstrument';

import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { maximumSamplerFixture } from '../tests/maximum-sampler-fixture';
const { input, sampleRate, count, frames } = maximumSamplerFixture();
function elapsed<T>(fn: () => T) {
  const begin = performance.now();
  const value = fn();
  return { ms: performance.now() - begin, value };
}
const { ms: coldValidation, value: bank } = elapsed(() => parseUserInstrument(input));
const id = userInstrumentId(bank);
const setupStart = performance.now();
const loaded = await loadRecordedBank(id, bank);
const decodeMs = performance.now() - setupStart;
const { ms: zoneRevision, value: revised } = elapsed(() =>
  parseUserInstrument({ ...bank, zones: bank.zones.map((z, i) => (i ? z : { ...z, gainDb: -6 })) }),
);
const revisionStart = performance.now();
const loadedRevision = await loadRecordedBank(userInstrumentId(revised), revised);
const revisionDecode = performance.now() - revisionStart;
const sharedSample = loaded.zones[0].takes[0] === loadedRevision.zones[0].takes[0];
const { ms: identity } = elapsed(() => {
  for (let i = 0; i < 10000; i++)
    if (userInstrumentId(bank) !== id) throw Error('Unstable identity');
});
const patch = applyUserInstrument({ ...FACTORY_PRESETS[0], release: 0.015 }, bank);
const project = makeProject('Edited instrument', patch, emptyPhrase(), defaultMidiSettings());
const firstSnapshot = serializeProject(project);
const { ms: snapshots } = elapsed(() => {
  for (let i = 0; i < 24; i++) {
    const json = serializeProject({
      ...project,
      patch: setControl(patch, 'cutoff', (i % 21) / 20),
    });
    if (json.length < firstSnapshot.length - 1000) throw Error('Incomplete snapshot.');
  }
});
const wire = elapsed(() => new TextEncoder().encode(serializeProject(project)).length);
const engine = new SynthEngine();
engine.setPatch(patch);
const { ms: controls } = elapsed(() => {
  for (let i = 0; i < 10000; i++) {
    const next = setControl(patch, 'heat', (i % 128) / 127);
    engine.setPatch(next);
    if (next.userInstrument !== bank) throw Error('Macro copied the sample data.');
  }
});
const { ms: cc } = elapsed(() => {
  for (let i = 0; i < 10000; i++)
    engine.dispatch(
      { type: 'automation', source: 'cc', target: 'heat', value: (i % 128) / 127 },
      0,
    );
});
registerRecordedBank(loaded);
const dsp = new InstrumentDSP(sampleRate);
dsp.apply({ type: 'patch', values: patch, instant: true });
const left = new Float32Array(128),
  right = new Float32Array(128);
const blockTimes: number[] = [];
let cursor = 0,
  peak = 0,
  voices = 0;
for (let chord = 0; chord < 420; chord++) {
  for (let voice = 0; voice < 16; voice++) {
    const note = 44 + voice;
    if (chord) dsp.apply({ type: 'noteOff', source: 'midi', id: String(voice), note });
    dsp.apply({
      type: 'noteOn',
      source: 'midi',
      id: String(voice),
      note,
      velocity: (((chord * 3 + voice) % 127) + 1) / 127,
    });
  }
  voices = Math.max(voices, dsp.voices.filter((v: { held: boolean }) => v.held).length);
  for (let block = 0; block < 8; block++) {
    const t = performance.now();
    dsp.render(left, right, cursor);
    if (chord >= 20) blockTimes.push(performance.now() - t);
    for (const x of left) peak = Math.max(peak, Math.abs(x));
    cursor += 128;
  }
}
dsp.apply({ type: 'panic' });
for (let i = 0; i < 50; i++) {
  dsp.render(left, right, cursor);
  cursor += 128;
}
blockTimes.sort((a, b) => a - b);
const quantile = (q: number) => blockTimes[Math.floor(q * (blockTimes.length - 1))];
const mean = blockTimes.reduce((a, b) => a + b, 0) / blockTimes.length;
const ms = (n: number) => +n.toFixed(3);
console.log(
  JSON.stringify(
    {
      runtime: process.version,
      arch: process.arch,
      platform: process.platform,
      pcmBytes: count * frames * 2,
      zones: 64,
      twentyFourSnapshotAssembliesMs: ms(snapshots),
      singleSnapshotUtf8Bytes: wire.value,
      singleSnapshotUtf8Ms: ms(wire.ms),
      initialValidationMs: ms(coldValidation),
      initialDecodeMs: ms(decodeMs),
      mappingRevisionValidationMs: ms(zoneRevision),
      mappingRevisionDecodeMs: ms(revisionDecode),
      mappingRevisionReusesPCM: sharedSample,
      tenThousandBankIdentityReadsMs: ms(identity),
      tenThousandSetControlAndSetPatchMs: ms(controls),
      tenThousandLiveMacroEventsMs: ms(cc),
      noteOns: 420 * 16,
      maxHeldVoices: voices,
      sampleRate,
      blockDurationMs: ms(128000 / sampleRate),
      measuredBlocks: blockTimes.length,
      meanDSPBlockMs: ms(mean),
      p95DSPBlockMs: ms(quantile(0.95)),
      p99DSPBlockMs: ms(quantile(0.99)),
      largestAbsSample: ms(peak),
      finitePCM: Number.isFinite(peak),
      voicesAfterPanic: dsp.voices.length,
    },
    null,
    2,
  ),
);
