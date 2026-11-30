import { readFileSync } from 'node:fs';
import { recordedBankInfo } from '../src/model/recorded';
import { decodeRecordedPCM } from '../src/audio/recorded';
import { registerRecordedBank, InstrumentDSP } from '../src/audio/instrument.js';
import { getPresetInfo, type Patch } from '../src/model';
const installed = new Set<string>();
export function installRecordedProgram(p: Patch) {
  if (!p.recordedBank || installed.has(p.recordedBank)) return;
  const bank = recordedBankInfo(p.recordedBank)!;
  registerRecordedBank({
    id: bank.id,
    zones: bank.zones.map(({ files, ...region }) => ({
      ...region,
      takes: files.map((path) =>
        decodeRecordedPCM(readFileSync(new URL('../public/' + path, import.meta.url))),
      ),
    })),
  });
  installed.add(bank.id);
}

/** A short two-note phrase plus a third/fifth for keyboard instruments.
 * 24 kHz keeps full-bank regression runs inexpensive. Levels are measured before the limiter. */
export function referenceLevel(p: Patch) {
  installRecordedProgram(p);
  const rate = 24000,
    dsp = new InstrumentDSP(rate),
    role = getPresetInfo(p.id)!.role;
  const note = role === 'Bass' ? 54 : role === 'Percussion' ? 62 : 60;
  dsp.enqueue({ type: 'patch', values: p, instant: true }, 0);
  function strike(id: string, n: number, time: number, length: number) {
    dsp.enqueue(
      { type: 'noteOn', source: 'reference', id, note: n, velocity: 0.84 },
      Math.round(rate * time),
    );
    dsp.enqueue(
      { type: 'noteOff', source: 'reference', id, note: n },
      Math.round(rate * (time + length)),
    );
  }
  if (p.recordedBank && role === 'Percussion') {
    for (const [i, key] of [36, 38, 42, 51].entries()) strike('kit-' + key, key, i * 0.26, 0.5);
  } else {
    strike('a', note, 0, 0.24);
    strike('b', note + 5, 0.32, 1.16);
  }
  if (role === 'Pad' || role === 'Keys') strike('c', note + 12, 0.61, 0.83);
  const l = new Float32Array(128),
    r = new Float32Array(128);
  const outputGain = p.volume * 10 ** ((p.trimDb ?? 0) / 20);
  const energies: number[] = [];
  let sum = 0,
    count = 0,
    peak = 0,
    signature = 16777619;
  for (let frame = 0; frame < rate * 1.75; frame += l.length) {
    dsp.render(l, r, frame);
    for (let k = 0; k < l.length; k++) {
      peak = Math.max(peak, Math.abs(l[k]), Math.abs(r[k]));
      sum += (l[k] ** 2 + r[k] ** 2) / 2;
      if (++count === 1200) {
        energies.push(sum / count);
        sum = 0;
        count = 0;
      }
    }
    signature = Math.imul(signature ^ Math.round(((l[50] + r[40]) * 1e6) / outputGain), 16777619);
  }
  energies.sort((a, b) => a - b);
  return { db: 10 * Math.log10(energies[energies.length - 1]), peak, signature };
}

/** Full-velocity accents step through bass, middle and upper octaves. Sustain
 * several notes together to catch resonances absent from the calibration line. */
export function registerPeak(p: Patch) {
  installRecordedProgram(p);
  const rate = 16000,
    dsp = new InstrumentDSP(rate);
  dsp.enqueue({ type: 'patch', values: p, instant: true }, 0);
  for (const [i, n] of [38, 45, 57, 64, 73, 84].entries()) {
    const start = Math.round(i * 0.105 * rate),
      id = 'probe-' + i;
    dsp.enqueue({ type: 'noteOn', source: 'stress', note: n, id, velocity: 1 }, start);
    dsp.enqueue(
      { type: 'noteOff', source: 'stress', note: n, id },
      start + Math.round(0.49 * rate),
    );
  }
  const l = new Float32Array(128),
    r = new Float32Array(128);
  let peak = 0;
  for (let i = 0; i < rate * 1.08; i += l.length) {
    dsp.render(l, r, i);
    for (let j = 0; j < l.length; j++) peak = Math.max(peak, Math.abs(l[j]), Math.abs(r[j]));
  }
  return peak;
}
