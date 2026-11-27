// node --import tsx scripts/render-string-study.ts /path/to/string-study.wav
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { InstrumentDSP } from '../src/audio/instrument.js';
import { encodeWav } from '../src/audio/wav';
import { FACTORY_PRESETS } from '../src/model/presets';
import { STRING_EXCITERS } from '../src/model/types';

const destination = process.argv[2];
if (!destination) throw Error('Pass the destination WAV filename.');
const sampleRate = 48000,
  spacing = 1.15,
  notes = [36, 60, 84];
const dsp = new InstrumentDSP(sampleRate);
const baseline = FACTORY_PRESETS.find((p) => p.name === 'Cedar Fingerstyle')!;
dsp.enqueue(
  {
    type: 'patch',
    instant: true,
    values: {
      ...baseline,
      mix: 0,
      cutoff: 13000,
      filterAmount: 0,
      drive: 0,
      delay: 0,
      reverb: 0,
      chorus: 0,
      release: 0.11,
      stringPosition: 0.19,
      stringDecay: 2.4,
      stringDamping: 0.32,
      stringSympathy: 0,
    },
  },
  0,
);
let i = 0;
for (const exciter of STRING_EXCITERS) {
  for (const note of notes) {
    const start = Math.round(i * spacing * sampleRate),
      id = 'note-' + i;
    dsp.enqueue({ type: 'patch', values: { stringExciter: exciter } }, start);
    dsp.enqueue({ type: 'noteOn', source: 'study', id, note, velocity: 0.85 }, start);
    dsp.enqueue(
      { type: 'noteOff', source: 'study', id, note },
      start + Math.round(0.89 * sampleRate),
    );
    i++;
  }
}
const frames = Math.round(i * spacing * sampleRate),
  pcm = new Int16Array(frames * 2);
const left = new Float32Array(128),
  right = new Float32Array(128);
for (let start = 0; start < frames; start += 128) {
  dsp.render(left, right, start);
  for (let j = 0; j < 128 && start + j < frames; j++) {
    pcm[2 * (start + j)] = Math.round(Math.max(-1, Math.min(1, left[j])) * 32767);
    pcm[2 * (start + j) + 1] = Math.round(Math.max(-1, Math.min(1, right[j])) * 32767);
  }
}
const wav = encodeWav([pcm.buffer], sampleRate);
await writeFile(destination, new Uint8Array(await wav.arrayBuffer()));
console.log(
  resolve(destination) + ' · 48 kHz stereo PCM16 · ' + (frames / sampleRate).toFixed(2) + ' s',
);
console.log('Finger at 0.00 s, plectrum at 3.45 s, hammer at 6.90 s. Each plays C2, C4, C6.');
