import { encodeWav } from '../audio/wav';
import { emptyPhrase, type Bars, type Phrase, type TimedEvent } from '../loop/phrase';

export interface MelodyNote {
  note: number;
  start: number;
  end: number;
  velocity: number;
  confidence: number;
}
export interface Transcription {
  phrase: Phrase;
  notes: MelodyNote[];
  confidence: number;
  seconds: number;
}
export function analyzeMelody(
  samples: Float32Array,
  rate: number,
  bpm: number,
  bars: Bars,
  progress: (n: number) => void = () => {},
): Transcription {
  if (
    !Number.isFinite(rate) ||
    rate < 8000 ||
    rate > 16000 ||
    !Number.isInteger(bpm) ||
    bpm < 30 ||
    bpm > 300 ||
    ![1, 2, 4, 8].includes(bars)
  )
    throw Error('Invalid transcription settings.');
  const seconds = Math.min(samples.length / rate, (bars * 4 * 60) / bpm);
  if (seconds < 0.08) throw Error('Choose an excerpt with at least 80 milliseconds of audio.');
  if (samples.length / rate > 64.1) throw Error('Choose up to eight bars of audio.');
  const hop = Math.round(rate * 0.01),
    minLag = Math.max(3, Math.floor(rate / 1800)),
    maxLag = Math.ceil(rate / 64);
  const window = Math.ceil(rate * 0.028),
    span = window + maxLag,
    half = Math.floor(span / 2),
    rmsHalf = Math.floor(rate * 0.007);
  const total = Math.ceil((seconds * rate) / hop),
    rms = new Float32Array(total),
    notes = new Int16Array(total).fill(-1),
    quality = new Float32Array(total);
  const differences = new Float32Array(maxLag + 1);
  let loudest = 0;
  for (let t = 0; t < total; t++) {
    const center = t * hop,
      lo = Math.max(0, center - rmsHalf),
      hi = Math.min(samples.length, center + rmsHalf);
    let sum = 0;
    for (let k = lo; k < hi; k++) sum += samples[k] * samples[k];
    rms[t] = Math.sqrt(sum / Math.max(1, hi - lo));
    loudest = Math.max(loudest, rms[t]);
  }
  const floor = Math.max(0.003, loudest * 0.026);
  for (let t = 0; t < total; t++) {
    if (t % 32 === 0) progress(t / total);
    if (rms[t] < floor) continue;
    const start = Math.max(0, Math.min(samples.length - span, t * hop - half));
    let accumulated = 0,
      best = 1,
      lag = 0;
    // YIN's cumulative mean normalized difference: the first convincing
    // period avoids choosing a lower subharmonic simply because it also fits.
    for (let d = 1; d <= maxLag; d++) {
      let sum = 0;
      for (let i = 0; i < window; i++) {
        const delta = samples[start + i] - samples[start + i + d];
        sum += delta * delta;
      }
      accumulated += sum;
      const value = accumulated > 1e-12 ? (sum * d) / accumulated : 1;
      differences[d] = value;
      if (d > minLag) {
        const prev = differences[d - 1];
        if (prev < 0.18 && value >= prev && prev <= differences[d - 2]) {
          lag = d - 1;
          break;
        }
        if (value < best) {
          best = value;
          lag = d;
        }
      }
    }
    if (!lag || differences[lag] > 0.24) continue;
    let refined = lag;
    if (lag > 1 && lag < maxLag) {
      const a = differences[lag - 1],
        b = differences[lag],
        c = differences[lag + 1],
        curvature = 2 * (2 * b - a - c);
      if (curvature) refined += Math.max(-0.5, Math.min(0.5, (c - a) / curvature));
    }
    const midi = Math.round(69 + 12 * Math.log2(rate / (refined * 440)));
    if (midi < 36 || midi > 93) continue;
    notes[t] = midi;
    quality[t] = 1 - differences[lag];
  }
  // A single unstable 10 ms pitch estimate does not split a sustained note.
  const smooth = new Int16Array(notes);
  for (let i = 1; i < total - 1; i++)
    if (notes[i - 1] >= 0 && notes[i - 1] === notes[i + 1] && rms[i] >= floor * 0.75)
      smooth[i] = notes[i - 1];
  const detected: MelodyNote[] = [];
  for (let start = 0; start < total; ) {
    const pitch = smooth[start];
    let end = start + 1;
    while (end < total && smooth[end] === pitch) end++;
    if (pitch >= 0 && end - start >= 5) {
      let energy = 0,
        confidence = 0;
      for (let i = start; i < end; i++) {
        energy += rms[i] * rms[i];
        confidence += quality[i];
      }
      const level = Math.sqrt(energy / (end - start));
      detected.push({
        note: pitch,
        start: Math.max(0, ((start - 0.5) * hop) / rate),
        end: Math.min(seconds, ((end - 0.5) * hop) / rate),
        velocity: Math.min(1, Math.max(0.07, Math.sqrt(Math.min(1, level * 2.5)))),
        confidence: confidence / (end - start),
      });
    }
    start = end;
  }
  if (!detected.length)
    throw Error(
      'No stable melody notes were found. Try a clean single-note voice or instrument, or choose a different excerpt.',
    );
  const events: TimedEvent[] = [];
  detected.forEach((n, i) => {
    const common = { id: 'n' + i, source: 'audio-melody', note: n.note };
    events.push(
      { beat: (n.start * bpm) / 60, event: { type: 'noteOn', ...common, velocity: n.velocity } },
      { beat: Math.min(bars * 4, (n.end * bpm) / 60), event: { type: 'noteOff', ...common } },
    );
  });
  progress(1);
  return {
    phrase: { ...emptyPhrase(), bpm, bars, layers: [{ id: 'transcription', events }] },
    notes: detected,
    seconds,
    confidence: detected.reduce((s, n) => s + n.confidence, 0) / detected.length,
  };
}

/** Audition the inferred notes as a clean sine at their original offsets. */
export function melodyPreview(result: Transcription): Blob {
  const rate = 11025,
    n = Math.ceil(result.seconds * rate),
    samples = new Int16Array(n * 2);
  for (const note of result.notes) {
    const first = Math.round(note.start * rate),
      end = Math.min(n, Math.round(note.end * rate)),
      step = (2 * Math.PI * 440 * Math.pow(2, (note.note - 69) / 12)) / rate;
    for (let i = first; i < end; i++) {
      const env = Math.min(1, (i - first) / 72, (end - i) / 140);
      const v = Math.round(Math.sin((i - first) * step) * env * note.velocity * 9000);
      samples[2 * i] = samples[2 * i + 1] = v;
    }
  }
  return encodeWav([samples.buffer], rate);
}
