import type { AnalysisFrame } from '../audio/masterAnalysis';

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export interface PitchReading {
  hz: number;
  note: string;
  cents: number;
  confidence: number;
}
export function pitchLabel(hz: number, reference: number) {
  const exact = 69 + 12 * Math.log2(hz / reference),
    nearest = Math.round(exact);
  return {
    note: names[((nearest % 12) + 12) % 12] + (Math.floor(nearest / 12) - 1),
    cents: (exact - nearest) * 100,
  };
}
function parabola(a: number, b: number, c: number) {
  const d = a - 2 * b + c;
  return d === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d)));
}
/** A cumulative-normalized difference minimum followed by sub-sample interpolation. */
function yin(samples: Float32Array, sampleRate: number, low: number, high: number, window: number) {
  const minLag = Math.max(2, Math.floor(sampleRate / high));
  const maxLag = Math.min(Math.ceil(sampleRate / low) + 1, samples.length - window - 1);
  const first = samples.length - window - maxLag;
  let total = 0,
    before = 1,
    previous = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    let diff = 0;
    for (let i = first, stop = first + window; i < stop; i++) {
      const delta = samples[i] - samples[i + lag];
      diff += delta * delta;
    }
    total += diff;
    const cmnd = total > 1e-16 ? (diff * lag) / total : 1;
    if (
      lag > minLag &&
      previous < (lag < 18 ? 0.19 : 0.12) &&
      cmnd >= previous &&
      before > previous
    ) {
      const coarse = lag - 1 + parabola(before, previous, cmnd);
      // At short wavelengths the minimum can fall halfway between two samples.
      // Refine over several whole periods to reduce the fractional-sample pitch error.
      let period = coarse;
      const cycles = Math.min(12, Math.floor(96 / coarse));
      if (cycles >= 2) {
        const target = Math.round(coarse * cycles),
          start = samples.length - window - target - 5;
        if (start >= 0) {
          const scores: number[] = [];
          for (let offset = -3; offset <= 3; offset++) {
            let d = 0;
            for (let i = start; i < start + window; i++) {
              const v = samples[i] - samples[i + target + offset];
              d += v * v;
            }
            scores.push(d);
          }
          const best = scores.indexOf(Math.min(...scores));
          if (best > 0 && best < 6)
            period =
              (target + best - 3 + parabola(scores[best - 1], scores[best], scores[best + 1])) /
              cycles;
        }
      }
      const hz = sampleRate / period;
      if (hz >= low * 0.99 && hz <= high * 1.01) return { hz, confidence: 1 - previous };
    }
    before = previous;
    previous = cmnd;
  }
  return null;
}
export class PitchDetector {
  private decimated = new Float32Array(2048);
  read({ left, right, sampleRate }: AnalysisFrame, reference = 440): PitchReading | null {
    const n = Math.min(left.length, right.length);
    if (n < 2048 || !sampleRate) return null;
    let l = 0,
      r = 0;
    for (let i = n - 1024; i < n; i++) {
      l += left[i] * left[i];
      r += right[i] * right[i];
    }
    if (Math.max(l, r) / 1024 < 1e-6) return null;
    const input = l >= r ? left : right;
    // The native-rate pass preserves short wavelengths. Downsample only for the longer bass periods.
    let found = yin(input, sampleRate, 275, 4400, 1024);
    if (!found) {
      const stride = Math.max(1, Math.ceil(sampleRate / 12000));
      const size = Math.min(this.decimated.length, Math.floor(n / stride));
      const data = this.decimated.subarray(0, size);
      for (let i = 0, pos = n - size * stride; i < size; i++) {
        let value = 0;
        for (let j = 0; j < stride; j++) value += input[pos++];
        data[i] = value / stride;
      }
      found = yin(data, sampleRate / stride, 27, 310, Math.min(768, Math.floor(size / 2)));
    }
    return found ? { ...found, ...pitchLabel(found.hz, reference) } : null;
  }
}
// Web Audio uses a Blackman FFT window. Its coherent gain is 0.42 and a real sinusoid
// splits equally between two frequency bins of opposite sign. Convert to peak dBFS.
const correction = -20 * Math.log10(0.42 / 2);
export function spectrumLevel(frame: AnalysisFrame, i: number) {
  return Math.max(-100, Math.min(6, Math.max(frame.left[i], frame.right[i]) + correction));
}
export function spectrumPeak(frame: AnalysisFrame) {
  const step = frame.sampleRate / frame.fftSize,
    max = Math.min(frame.left.length - 2, Math.floor(20000 / step));
  let idx = 0,
    best = -96;
  for (let i = Math.max(1, Math.floor(20 / step)); i <= max; i++) {
    const v = spectrumLevel(frame, i);
    if (v > best) {
      best = v;
      idx = i;
    }
  }
  if (!idx) return null;
  const a = spectrumLevel(frame, idx - 1),
    c = spectrumLevel(frame, idx + 1);
  const offset = parabola(a, best, c);
  return { hz: (idx + offset) * step, db: best + 0.25 * (c - a) * offset };
}
