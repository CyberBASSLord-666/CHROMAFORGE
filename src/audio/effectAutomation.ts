import type { ArrangementClock } from '../studio/tempoClock';

export type EffectClock = Pick<ArrangementClock, 'secondsAt' | 'beatAt' | 'bpmAt'>;
export interface EffectPoint {
  beat: number; value: number; incomingValue?: number; curve: 'hold' | 'linear' | 'exponential';
}
export type EffectSampler = ((effectId: string, key: string, beat: number) => number | undefined) & {
  points?: (effectId: string, key: string) => readonly EffectPoint[];
};
export type ReadControl = (key: string) => number;
export type NativeValue = (read: ReadControl, beat: number, seconds: number, side: 'left' | 'right') => number;
function lowerBound(values: readonly number[], value: number) {
  let low = 0, high = values.length;
  while (low < high) { const middle = (low + high) >>> 1; if (values[middle] < value) low = middle + 1; else high = middle; }
  return low;
}
const gaussPosition = [0.3399810435848563, 0.8611363115940526];
const gaussWeight = [0.6521451548625461, 0.3478548451374538];

/** Left limits matter at splice jumps and at the end of a held section. */
export function sampledControl(sample: EffectSampler | undefined, id: string, key: string,
  beat: number, base: number, side: 'left' | 'right' = 'right') {
  const points = sample?.points?.(id, key);
  if (points?.length) {
    let low = 0, high = points.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (points[middle].beat < beat - 1e-9) low = middle + 1; else high = middle;
    }
    const index = low < points.length && Math.abs(points[low].beat - beat) < 1e-9 ? low : -1;
    if (index >= 0) {
      // A tempo-map round trip can land one ULP before its exact knot. Both
      // sides must use the knot, or a held jump becomes a short grid ramp.
      if (side === 'right') return Number.isFinite(points[index].value) ? points[index].value : base;
      const previous = points[index - 1];
      if (previous) {
        const value = previous.curve === 'hold' ? previous.value : points[index].incomingValue ?? points[index].value;
        return Number.isFinite(value) ? value : base;
      }
      // A mapped parameter's effective pre-lane value can differ from its
      // stored source setting (or from an explicitly automated child macro).
      const before = sample?.(id, key, points[0].beat - 1);
      return before === undefined || !Number.isFinite(before) ? base : before;
    }
  }
  const value = sample?.(id, key, beat);
  return value === undefined || !Number.isFinite(value) ? base : value;
}

/** Fixed song-time sampling, with exact jumps, keeps nonlinear parameter maps
 * independent of lookahead-window and range boundaries. `read` clamps to each
 * parameter's safe range; the resulting AudioParam events are all finite. */
export function scheduleEffectParameter(param: AudioParam, clock: EffectClock,
  from: number, until: number, at: (beat: number) => number, controls: readonly string[],
  id: string, sample: EffectSampler | undefined,
  read: (key: string, beat: number, side: 'left' | 'right') => number,
  value: NativeValue, resolution = 256) {
  const start = clock.secondsAt(from), end = clock.secondsAt(until);
  if (!(end > start)) return;
  const breaks = [...new Set(controls.flatMap(key =>
    (sample?.points?.(id, key) ?? []).map(p => clock.secondsAt(p.beat))))].sort((a, b) => a - b);
  const native = (seconds: number, side: 'left' | 'right') => {
    const beat = clock.beatAt(seconds);
    return value(key => read(key, beat, side), beat, seconds, side);
  };
  const exact = (seconds: number) => {
    const index = lowerBound(breaks, seconds - 1e-9);
    return index < breaks.length && Math.abs(breaks[index] - seconds) < 1e-9;
  };
  const gridValue = (seconds: number, side: 'left' | 'right') => {
    if (exact(seconds)) return native(seconds, side);
    let low = Math.floor(seconds * resolution) / resolution, high = low + 1 / resolution;
    const index = lowerBound(breaks, seconds);
    if (index && breaks[index - 1] > low) low = breaks[index - 1];
    if (index < breaks.length && breaks[index] < high) high = breaks[index];
    const a = native(low, 'right'), b = native(high, exact(high) ? 'left' : 'right');
    return a + (b - a) * (seconds - low) / (high - low);
  };
  const times = [end];
  for (let tick = Math.floor(start * resolution) + 1; tick / resolution < end; tick++) times.push(tick / resolution);
  for (const boundary of breaks) if (boundary > start && boundary < end) times.push(boundary);
  times.sort((a, b) => a - b);
  const time = (seconds: number) => at(from) + seconds - start;
  param.cancelAndHoldAtTime(time(start));
  param.setValueAtTime(gridValue(start, 'right'), time(start));
  let previous = start;
  for (const seconds of times) {
    if (seconds - previous < 1e-10) continue;
    const boundary = exact(seconds);
    const before = gridValue(seconds, boundary ? 'left' : 'right');
    param.linearRampToValueAtTime(before, time(seconds));
    if (boundary) {
      const after = native(seconds, 'right');
      if (after !== before) param.setValueAtTime(after, time(seconds));
    }
    previous = seconds;
  }
}

/** Prefix integration uses fixed cells and quadrature inside each cell; seeks
 * and shorter scheduler windows read the same cumulative oscillator phase. */
export class EffectPhase {
  private sums = [0];
  private previous?: { clock: EffectClock; points?: readonly EffectPoint[]; base: number; key: string; sync: boolean };
  private read?: (position: number) => number;
  private boundaries: number[] = [];
  private step = 1 / 64;
  private integrate(from: number, to: number) {
    if (to <= from) return 0;
    let total = 0;
    // Four-point Gauss-Legendre never samples the discontinuous endpoints.
    let left = from, index = lowerBound(this.boundaries, from);
    while (index < this.boundaries.length && this.boundaries[index] <= from) index++;
    while (left < to) {
      const right = Math.min(to, this.boundaries[index] ?? to);
      const half = (right - left) / 2, middle = (right + left) / 2;
      for (let j = 0; j < 2; j++) total += half * gaussWeight[j] *
        (this.read!(middle - half * gaussPosition[j]) + this.read!(middle + half * gaussPosition[j]));
      left = right; index++;
    }
    return total;
  }
  cycles(clock: EffectClock, sample: EffectSampler | undefined, id: string, key: string,
    base: number, beat: number, seconds: number, sync: boolean) {
    const points = sample?.points?.(id, key);
    if (!points?.length) return sync ? beat / base : seconds * base;
    const old = this.previous;
    if (!old || old.clock !== clock || old.points !== points || old.base !== base || old.key !== key || old.sync !== sync) {
      this.previous = { clock, points, base, key, sync }; this.sums = [0];
      this.boundaries = points.map(p => sync ? p.beat : clock.secondsAt(p.beat));
    }
    this.read = position => {
      const value = sampledControl(sample, id, key, sync ? position : clock.beatAt(position), base);
      return sync ? 1 / Math.max(0.025, value) : Math.max(0, value);
    };
    const position = sync ? beat : seconds;
    if (position < 0) return -this.integrate(position, 0);
    const index = Math.floor(position / this.step);
    while (this.sums.length <= index) {
      const left = (this.sums.length - 1) * this.step;
      this.sums.push(this.sums.at(-1)! + this.integrate(left, left + this.step));
    }
    return this.sums[index] + this.integrate(index * this.step, position);
  }
}
