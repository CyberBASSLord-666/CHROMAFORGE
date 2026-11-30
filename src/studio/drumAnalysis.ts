import { openWavBlob } from '../timeline/assets';
import type { TimedDrumClip } from './model';

const FRAME_SECONDS = .005;
export const MAX_REVIEW_HITS = 512;
type Bands = [number, number, number, number];
type EnergyFrame = { bands: Bands };

function lowPass(rate: number, hz: number) {
  const w = 2 * Math.PI * hz / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const b0 = (1 - Math.cos(w)) / (2 * (1 + alpha));
  const a1 = -2 * Math.cos(w) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
  let z1 = 0, z2 = 0;
  return (x: number) => {
    const y = b0 * x + z1;
    z1 = 2 * b0 * x - a1 * y + z2;
    z2 = b0 * x - a2 * y;
    return y;
  };
}

function classify(frames: EnergyFrame[], first: number, end: number) {
  const energy: Bands = [0, 0, 0, 0];
  const floor: Bands = [0, 0, 0, 0];
  for (let i = Math.max(0, first - 10); i < first; i++)
    for (let b = 0; b < 4; b++) floor[b] = Math.max(floor[b], frames[i].bands[b]);
  let peak = 0;
  for (let i = first; i < Math.min(end, first + 13); i++) {
    const frame = frames[i];
    let attackEnergy = 0;
    for (let b = 0; b < 4; b++) {
      const background = first > 1 ? floor[b] ** 2 : 0;
      const power = Math.max(0, frame.bands[b] ** 2 - background);
      energy[b] += power; attackEnergy += power;
    }
    peak = Math.max(peak, Math.sqrt(attackEnergy));
  }
  const total = Math.max(1e-12, energy.reduce((a, b) => a + b));
  const bass = energy[0] / total, air = energy[3] / total;
  const note = bass > .32 && bass > air * 1.5 ? 36 : air > .43 && bass < .18 ? 42 : 38;
  return { note, peak };
}

/** Analyse each channel before combining powers so stereo panning and polarity survive. */
export async function transcribeDrums(
  blob: Blob, bpm: number, beats: number, startSeconds: number,
  progress: (fraction: number) => void = () => {},
): Promise<{ clip: TimedDrumClip; seconds: number }> {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300 || ![4, 8, 16, 32].includes(beats) ||
      !Number.isFinite(startSeconds) || startSeconds < 0)
    throw Error('Check the scene tempo, length and excerpt start.');
  const reader = await openWavBlob(blob);
  const first = Math.round(startSeconds * reader.sampleRate);
  const count = Math.min(reader.frames - first, Math.ceil(beats * 60 / bpm * reader.sampleRate));
  if (count < .04 * reader.sampleRate) throw Error('Choose a WAV excerpt with at least 40 ms of audio.');
  const hop = Math.max(1, Math.round(reader.sampleRate * FRAME_SECONDS));
  const hopSeconds = hop / reader.sampleRate;
  const filters = Array.from({length: reader.channels}, () => [140, 700, 3200].map(hz => lowPass(reader.sampleRate, hz)));
  const frames: EnergyFrame[] = [], maxima: Bands = [0, 0, 0, 0];
  const blockFrames = hop * 64;
  for (let p = 0; p < count; p += blockFrames) {
    const channels = await reader.readFrames(first + p, Math.min(blockFrames, count - p));
    for (let j = 0; j < channels[0].length; j += hop) {
      const n = Math.min(hop, channels[0].length - j);
      const energy: Bands = [0, 0, 0, 0];
      for (let c = 0; c < channels.length; c++) {
        const [low, body, presence] = filters[c];
        for (let k = j; k < j + n; k++) {
          const raw = channels[c][k], a = low(raw), b = body(raw), d = presence(raw);
          energy[0] += a * a; energy[1] += (b - a) ** 2; energy[2] += (d - b) ** 2; energy[3] += (raw - d) ** 2;
        }
      }
      for (let b = 0; b < 4; b++) {
        energy[b] = Math.sqrt(energy[b] / (n * reader.channels));
        maxima[b] = Math.max(maxima[b], energy[b]);
      }
      frames.push({ bands: energy });
    }
    progress(.9 * Math.min(1, (p + blockFrames) / count));
  }

  const global = Math.max(...maxima);
  const baseline: Bands = [0, 0, 0, 0], starts: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    let attack = false;
    for (let b = 0; b < 4; b++) {
      const level = frames[i].bands[b], floor = Math.max(.00009, global * .015, maxima[b] * .055);
      let recent = 0;
      for (let j = Math.max(0, i - 9); j < i; j++) recent = Math.max(recent, frames[j].bands[b]);
      if (level > Math.max(floor, Math.min(baseline[b], recent * 1.15) * 1.45 + floor * .32)) attack = true;
      // Slow peak release suppresses repeated triggers from a ringing cymbal.
      baseline[b] = Math.max(level, baseline[b] * .965);
    }
    if (attack && (!starts.length || (i - starts.at(-1)!) * hopSeconds >= .052)) starts.push(i);
  }
  if (!starts.length) throw Error('No clear drum attacks found. Try a closer recording or another excerpt.');
  if (starts.length > MAX_REVIEW_HITS) throw Error('More than 512 attacks found. Try a shorter scene or a cleaner drum recording.');
  const hits = starts.map((frame, i) => ({
    beat: Math.min(beats - 1e-6, frame * hopSeconds * bpm / 60),
    ...classify(frames, frame, starts[i + 1] ?? frames.length),
  }));
  const loudest = Math.max(1e-9, ...hits.map((h) => h.peak));
  progress(1);
  return { clip: { kind: 'drums', beats,
    hits: hits.map(({ beat, note, peak }) => ({
      beat, note, velocity: Math.max(1, Math.min(127, Math.round(123 * (peak / loudest) ** .64))),
    })),
  }, seconds: count / reader.sampleRate };
}
