import assert from 'node:assert/strict';
import test from 'node:test';
import { InstrumentDSP, previewTableSample } from '../src/audio/instrument.js';
import { encodeWav } from '../src/audio/wav';
import { FACTORY_PRESETS, getControl, parsePatch, setControl, type Patch } from '../src/model';
import { parseWaveFrames, TABLE_NAMES, type WaveFrames } from '../src/model/wavetable';
import { importCycleWav } from '../src/design/waveImport';
import { makeProject, parseProject } from '../src/model/project';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

function cycleFile(length = 256, frames = 2, dc = false) {
  const pcm = new Int16Array(length * frames * 2);
  for (let i = 0; i < length * frames; i++) {
    const phase = (2 * Math.PI * (i % length)) / length;
    const y = dc
      ? 0.28
      : i < length
        ? 0.52 * Math.sin(phase)
        : 0.37 * Math.sin(phase) + 0.42 * Math.cos(3 * phase);
    pcm[2 * i] = pcm[2 * i + 1] = Math.round(y * 32767);
  }
  return encodeWav([pcm.buffer], 48000);
}
const rate = 24000;
function render(config: Partial<Patch>, note = 69, scan = false) {
  const dsp = new InstrumentDSP(rate);
  dsp.enqueue(
    {
      type: 'patch',
      instant: true,
      values: {
        ...FACTORY_PRESETS[0],
        osc1: 'wavetable',
        osc2: 'sine',
        mix: 0,
        tune1: 0,
        tune2: 0,
        detune: 0,
        drive: 0,
        delay: 0,
        reverb: 0,
        chorus: 0,
        sub: 0,
        noise: 0,
        cutoff: 11500,
        resonance: 0.71,
        lfoDepth: 0,
        filterAmount: 0,
        attack: 0.002,
        sustain: 1,
        volume: 0.8,
        ...config,
      },
    },
    0,
  );
  dsp.enqueue({ type: 'noteOn', source: 'probe', id: '1', note, velocity: 1 }, 0);
  if (scan) dsp.enqueue({ type: 'patch', values: { wavePosition: 1 } }, rate / 2);
  const l = new Float32Array(rate),
    r = new Float32Array(rate);
  dsp.render(l, r, 0);
  return l;
}
function amplitude(w: Float32Array, hz: number, start = 0.18, end = 0.45) {
  const a = Math.round(rate * start),
    b = Math.round(rate * end);
  let cos = 0,
    sin = 0;
  for (let i = a; i < b; i++) {
    const k = (2 * Math.PI * hz * i) / rate,
      window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
    cos += w[i] * window * Math.cos(k);
    sin += w[i] * window * Math.sin(k);
  }
  return (4 * Math.hypot(cos, sin)) / (b - a);
}
test('32-harmonic import preserves sine and cosine phase, verifies transfer, and rejects invalid cycles', async () => {
  const data = await importCycleWav(cycleFile(), 'Drawn cycles.wav', 256);
  assert.equal(data.name, 'Drawn cycles');
  assert.ok(Math.abs(data.frames[0][1] - 0.52) < 0.0001);
  assert.ok(Math.abs(data.frames[1][4] - 0.42) < 0.0001);
  const p = parsePatch({
    ...FACTORY_PRESETS[0],
    osc2: 'wavetable',
    waveTable: 'custom',
    waveFrames: data,
    wavePosition: 0.34,
    trimDb: 3,
  });
  assert.equal(getControl(setControl(p, 'wavePosition', 0.681), 'wavePosition'), 0.681);
  const project = makeProject('Custom waves', p, emptyPhrase(), defaultMidiSettings());
  assert.equal(project.version, 7);
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).patch, p);
  await assert.rejects(importCycleWav(cycleFile(256, 9), 'long.wav', 256), /1 to 8/);
  await assert.rejects(importCycleWav(cycleFile(230, 1), 'partial.wav', 256), /complete cycles/);
  await assert.rejects(importCycleWav(cycleFile(256, 2, true), 'dc.wav', 256), /audible harmonic/);
  assert.throws(() => parsePatch({ ...p, waveFrames: undefined }), /data is missing/);
  assert.throws(() => parseWaveFrames({ name: 'Broken', frames: [Array(64).fill(Infinity)] }));
});
test('both oscillator slots follow continuous morph automation and keep tuned harmonic spectra', async () => {
  const table = await importCycleWav(cycleFile(), 'Source.wav', 256);
  for (const mix of [0, 1]) {
    const pcm = render(
      {
        osc1: mix === 0 ? 'wavetable' : 'sine',
        osc2: mix === 1 ? 'wavetable' : 'sine',
        waveTable: 'custom',
        waveFrames: table,
        wavePosition: 0,
        mix,
      },
      69,
      true,
    );
    assert.ok(amplitude(pcm, 440) > 0.038);
    assert.ok(amplitude(pcm, 1320) < 0.0001);
    assert.ok(amplitude(pcm, 1320, 0.68, 0.9) > 0.026);
    assert.ok(amplitude(pcm, 440, 0.68, 0.9) > 0.025);
    assert.ok(amplitude(pcm, 1001, 0.68, 0.9) < 0.0002);
  }
  const position = (wavePosition: number, t: number) =>
    previewTableSample({ waveTable: 'custom', waveFrames: table, wavePosition }, t);
  for (let i = 0; i < 32; i++)
    assert.ok(
      Math.abs(position(0.5, i / 32) - (position(0, i / 32) + position(1, i / 32)) / 2) < 1e-7,
    );
});
test('six factory tables have distinct source shapes, modulate from a real LFO and suppress high-note aliases', () => {
  const hashes = TABLE_NAMES.filter((n) => n !== 'custom').map((n) =>
    Array.from({ length: 96 }, (_, i) =>
      Math.round(1e4 * previewTableSample({ waveTable: n, wavePosition: 0.65 }, i / 96)),
    ).join(','),
  );
  assert.equal(new Set(hashes).size, 6);
  const table: WaveFrames = { name: 'High partial', frames: [Array(64).fill(0)] };
  table.frames[0][1] = 0.45;
  table.frames[0][15] = 0.6;
  const low = render({ waveTable: 'custom', waveFrames: table }),
    high = render({ waveTable: 'custom', waveFrames: table }, 105);
  assert.ok(amplitude(low, 3520) > 0.03);
  assert.ok(amplitude(high, 3520) > 0.03);
  // MIDI 105 is 3,520 Hz. The eighth harmonic would fold to 4,160 Hz at 24 kHz.
  assert.ok(amplitude(high, 4160) < amplitude(high, 3520) / 200);
  const scan = render({
    waveTable: 'vowel',
    wavePosition: 0.5,
    lfoTarget: 'wavePosition',
    lfoSync: false,
    lfoRate: 1,
    lfoDepth: 0.95,
  });
  const a = amplitude(scan, 1760, 0.18, 0.31),
    b = amplitude(scan, 1760, 0.68, 0.81);
  assert.ok(Math.min(a, b) * 1.8 < Math.max(a, b));
});
