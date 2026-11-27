import type { TempoPoint } from '../timeline/model';

interface Segment extends TempoPoint {
  seconds: number;
}

/** Quarter-note grid integrated once, including exact audio seconds at each
 * tempo marker. Queries and seeks are logarithmic in the marker count. */
export class ArrangementClock {
  private segments: Segment[];
  constructor(tempo: readonly TempoPoint[]) {
    let seconds = 0;
    this.segments = tempo.map((p, i) => {
      if (i) seconds += ((p.beat - tempo[i - 1].beat) * 60) / tempo[i - 1].bpm;
      return { ...p, seconds };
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
    return mark.seconds + ((beat - mark.beat) * 60) / mark.bpm;
  }
  beatAt(seconds: number) {
    const mark = this.segments[this.segmentAt('seconds', seconds)];
    return mark.beat + ((seconds - mark.seconds) * mark.bpm) / 60;
  }
  bpmAt(beat: number) {
    return this.segments[this.segmentAt('beat', beat)].bpm;
  }
  changes(from: number, to: number, apply: (mark: TempoPoint) => void) {
    for (let i = this.segmentAt('beat', from); i < this.segments.length; i++) {
      const mark = this.segments[i];
      if (mark.beat >= to) break;
      if (mark.beat >= from) apply(mark);
    }
  }
  /** Live toolbar edits commit at the scheduling frontier. Retain the preceding
   * segment for playhead display until the audio clock actually reaches it. */
  constantFrom(beat: number, bpm: number, audibleBeat: number) {
    const seconds = this.secondsAt(beat),
      current = this.segmentAt('beat', beat);
    const previous = this.segments[current];
    const audible = this.segmentAt('beat', Math.min(beat, audibleBeat));
    // Keep prior timing only where already-queued audio is still audible.
    this.segments = this.segments.slice(audible, previous.beat === beat ? current : current + 1);
    if (this.segments.at(-1)?.bpm !== bpm) this.segments.push({ beat, bpm, seconds });
  }
}
