import type { TempoPoint } from '../timeline/model';

interface Segment extends TempoPoint {
  seconds: number;
  slope: number;
}

export const hasTempoRamp = (points: readonly TempoPoint[]) =>
  points.some((p, i) => i + 1 < points.length && p.rampTo !== undefined && p.rampTo !== p.bpm);

function elapsed(bpm: number, slope: number, beats: number) {
  return slope === 0 ? (beats * 60) / bpm : (60 / slope) * Math.log1p((slope * beats) / bpm);
}

/** BPM varies linearly in quarter-note position. Audio time is the integral of 60/BPM. */
export class ArrangementClock {
  private segments: Segment[];
  constructor(tempo: readonly TempoPoint[]) {
    let seconds = 0;
    let slope = 0;
    this.segments = tempo.map((p, i) => {
      const prev = tempo[i - 1],
        next = tempo[i + 1];
      if (prev) seconds += elapsed(prev.bpm, slope, p.beat - prev.beat);
      slope = next && p.rampTo !== undefined ? (p.rampTo - p.bpm) / (next.beat - p.beat) : 0;
      return { ...p, seconds, slope };
    });
  }
  private segmentAt(key: 'beat' | 'seconds', at: number) {
    let low = 0,
      high = this.segments.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.segments[mid][key] <= at) low = mid + 1;
      else high = mid;
    }
    return Math.max(0, low - 1);
  }
  secondsAt(beat: number) {
    const mark = this.segments[this.segmentAt('beat', beat)];
    return mark.seconds + elapsed(mark.bpm, beat < mark.beat ? 0 : mark.slope, beat - mark.beat);
  }
  beatAt(seconds: number) {
    const mark = this.segments[this.segmentAt('seconds', seconds)];
    const dt = seconds - mark.seconds;
    return (
      mark.beat +
      (mark.slope && dt > 0
        ? (mark.bpm / mark.slope) * Math.expm1((mark.slope * dt) / 60)
        : (dt * mark.bpm) / 60)
    );
  }
  bpmAt(beat: number, side: 'left' | 'right' = 'right') {
    let index = this.segmentAt('beat', beat);
    if (side === 'left' && index && this.segments[index].beat === beat) index--;
    const mark = this.segments[index];
    return mark.bpm + mark.slope * Math.max(0, beat - mark.beat);
  }
  /** At most fifty clock updates per second for tempo-synchronised effects.
   * Musical event times use the analytic curve, independent of these updates. */
  changes(from: number, to: number, apply: (mark: TempoPoint) => void) {
    for (let i = this.segmentAt('beat', from); i < this.segments.length; i++) {
      const mark = this.segments[i];
      if (mark.beat >= to) break;
      if (mark.beat >= from) apply(mark);
      if (!mark.slope) continue;
      const end = Math.min(to, this.segments[i + 1].beat);
      const tick = Math.max(
        1,
        Math.ceil((this.secondsAt(Math.max(from, mark.beat)) - mark.seconds) * 50),
      );
      const until = this.secondsAt(end);
      for (let n = tick; mark.seconds + n / 50 < until; n++) {
        const beat = this.beatAt(mark.seconds + n / 50);
        if (beat >= from && beat < end) apply({ beat, bpm: this.bpmAt(beat) });
      }
    }
  }
  constantFrom(beat: number, bpm: number, audibleBeat: number) {
    const seconds = this.secondsAt(beat),
      current = this.segmentAt('beat', beat);
    const previous = this.segments[current];
    const audible = this.segmentAt('beat', Math.min(beat, audibleBeat));
    this.segments = this.segments.slice(audible, previous.beat === beat ? current : current + 1);
    const last = this.segments.at(-1);
    if (!last || last.slope !== 0 || last.bpm !== bpm)
      this.segments.push({ beat, bpm, seconds, slope: 0 });
  }
}

const clocks = new WeakMap<readonly TempoPoint[], ArrangementClock>();
export function tempoClock(points: readonly TempoPoint[]) {
  let clock = clocks.get(points);
  if (!clock) {
    clock = new ArrangementClock(points);
    clocks.set(points, clock);
  }
  return clock;
}

interface TempoSlice {
  points: readonly TempoPoint[];
  from: number;
  to: number;
  at: number;
}
/** Concatenate half-open excerpts. Gaps hold the preceding left-hand tempo.
 * A finite final excerpt includes an explicit endpoint to terminate its ramp. */
export function spliceTempoMap(slices: readonly TempoSlice[]): TempoPoint[] {
  const result: TempoPoint[] = [];
  const push = (p: TempoPoint, join = false) => {
    const previous = result.at(-1);
    const sameSeam =
      join &&
      previous &&
      Math.abs(previous.beat - p.beat) <=
        Number.EPSILON * 8 * Math.max(Math.abs(previous.beat), Math.abs(p.beat));
    if (previous && (previous.beat === p.beat || sameSeam)) result[result.length - 1] = p;
    else result.push(p);
  };
  let finiteEndpoint = false;
  for (const { points, from, to, at } of slices) {
    if (to <= from || !points.length) continue;
    const clock = tempoClock(points);
    if (!result.length && at > 0) push({ beat: 0, bpm: clock.bpmAt(from) });
    const starts = [from, ...points.filter((p) => p.beat > from && p.beat < to).map((p) => p.beat)];
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i],
        end = starts[i + 1] ?? to;
      const bpm = clock.bpmAt(start);
      const finish = Number.isFinite(end) ? clock.bpmAt(end, 'left') : bpm;
      push(
        {
          beat: at + (start - from),
          bpm,
          ...(Math.abs(finish - bpm) > 1e-12 ? { rampTo: finish } : {}),
        },
        i === 0 && finiteEndpoint,
      );
    }
    finiteEndpoint = Number.isFinite(to);
    if (finiteEndpoint) push({ beat: at + (to - from), bpm: clock.bpmAt(to, 'left') });
  }
  return result;
}
