// Rebuild the example sample instrument with Node alone. All sounds are original
// digital performances synthesized here. No microphone recording or external library is used.
import { mkdirSync, writeFileSync } from 'node:fs';
const folder = new URL('../public/instruments/', import.meta.url);
const rate = 24000;
const samples = [],
  zones = [];
const roots = [48, 55, 64, 72];
const pitches = ['C3', 'G3', 'E4', 'C5'];
const duration = [1.07, 0.95, 0.81, 0.7];

function strike(rootIndex, firm, alternate) {
  const note = roots[rootIndex];
  const hz = 440 * 2 ** ((note - 69) / 12);
  const seconds = duration[rootIndex] + (firm ? 0.05 : 0);
  const n = Math.ceil(seconds * rate);
  const raw = new Float64Array(n);
  const pitch = 2 ** ((alternate ? 0.65 : -0.45) / 1200);
  const brightness = firm ? 1 : 0.52;
  const strikePoint = alternate ? 0.39 : 0.3;
  const ratios = [1, 1.0028, 2.725, 4.018, 5.464, 7.083, 9.692, 12.18];
  const gains = [0.66, 0.19, 0.19, 0.3, 0.11, 0.065, 0.047, 0.019];
  const tails = [0.27, 0.21, 0.11, 0.14, 0.085, 0.058, 0.039, 0.021];
  for (let mode = 0; mode < ratios.length; mode++) {
    const frequency = hz * pitch * ratios[mode];
    if (frequency >= rate * 0.44) continue;
    const gain =
      gains[mode] *
      (mode > 1 ? brightness : 1) *
      (mode ? 0.73 + 0.27 * Math.cos(strikePoint * mode * Math.PI) : 1);
    const decay = tails[mode] * seconds * (firm ? 1.05 : 0.91);
    const phase = mode * (alternate ? 0.61 : 0.47);
    for (let i = 0; i < n; ++i) {
      const t = i / rate;
      // A newly struck body starts slightly sharp, then settles. Near-unison
      // resonances beat slowly throughout the tail.
      const angle = 2 * Math.PI * frequency * (t + 0.00008 * (1 - Math.exp(-t / 0.012)));
      raw[i] += gain * Math.sin(angle + phase) * Math.exp(-t / decay);
    }
  }
  let noise = (note * 1031 + (firm ? 7919 : 1013) + alternate) >>> 0,
    last = 0,
    peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    const random = noise / 0x80000000 - 1;
    last += 0.38 * (random - last);
    const tap = last * (firm ? 0.11 : 0.038) * Math.exp(-t / 0.008);
    const attack = 1 - Math.exp(-t / (firm ? 0.0012 : 0.0035));
    const fade = Math.min(1, (n - 1 - i) / (0.07 * rate));
    raw[i] = (raw[i] + tap) * attack * fade * fade;
    peak = Math.max(peak, Math.abs(raw[i]));
  }
  const bytes = Buffer.alloc(2 * n);
  const level = (firm ? 0.79 : 0.54) * (alternate ? 0.97 : 1);
  for (let i = 0; i < n; i++)
    bytes.writeInt16LE(Math.round((raw[i] * level * 32767) / peak), i * 2);
  const id = pitches[rootIndex] + '-' + (firm ? 'firm' : 'soft') + '-' + (alternate + 1);
  samples.push({ id, name: id + '.wav', rate, frames: n, pcm: bytes.toString('base64') });
  return id;
}
for (let i = 0; i < roots.length; i++)
  for (const firm of [false, true]) {
    zones.push({
      root: roots[i],
      lowKey: i ? 1 + Math.floor((roots[i - 1] + roots[i]) / 2) : 36,
      highKey: i === roots.length - 1 ? 84 : Math.floor((roots[i] + roots[i + 1]) / 2),
      lowVelocity: firm ? 75 : 1,
      highVelocity: firm ? 127 : 74,
      sampleIds: [strike(i, firm, 0), strike(i, firm, 1)],
    });
  }
mkdirSync(folder, { recursive: true });
writeFileSync(
  new URL('kiln-bells.chromainstrument.json', folder),
  JSON.stringify({
    format: 'chromaforge.sample-instrument',
    version: 1,
    instrument: { name: 'Kiln Bells', samples, zones },
  }) + '\n',
);
