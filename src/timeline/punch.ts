export interface PunchRange {
  startBeat: number;
  endBeat: number;
}

export function parsePunchRange(value: unknown, lengthBeats: number): PunchRange {
  const range = value as Partial<PunchRange> | null;
  if (!range || typeof range.startBeat !== 'number' || typeof range.endBeat !== 'number' ||
      !Number.isFinite(range.startBeat) || !Number.isFinite(range.endBeat) ||
      range.startBeat < 0 || range.endBeat <= range.startBeat || range.endBeat > lengthBeats)
    throw Error('Choose a punch-out after punch-in and inside the audio timeline.');
  return { startBeat: range.startBeat, endBeat: range.endBeat };
}

/** Both boundaries are measured on the same source sample clock, for every armed channel. */
export class PunchWindow {
  readonly startBeat: number;
  readonly skipFrames: number;
  readonly takeFrames: number;
  readonly stopFrame: number;
  private readFrames = 0;
  constructor(range: PunchRange, firstBeat: number, secondsAt: (beat: number) => number, sampleRate: number) {
    if (firstBeat >= range.endBeat) throw Error('The playhead has passed punch-out. Move it before the range.');
    this.startBeat = Math.max(firstBeat, range.startBeat);
    const start = secondsAt(this.startBeat);
    this.skipFrames = Math.round((start - secondsAt(firstBeat)) * sampleRate);
    this.takeFrames = Math.round((secondsAt(range.endBeat) - start) * sampleRate);
    if (this.takeFrames < 1) throw Error('The punch range must contain at least one audio frame.');
    this.stopFrame = this.skipFrames + this.takeFrames;
  }
  /** Reads a recording block exactly once. An empty result returns its disk-writer credit. */
  read(pcm: Float32Array[]): Float32Array[] | null {
    const length = pcm[0].length;
    const start = Math.max(0, this.skipFrames - this.readFrames);
    const end = Math.min(length, this.stopFrame - this.readFrames);
    this.readFrames += length;
    if (end <= start) return null;
    return start === 0 && end === length ? pcm : pcm.map((channel) => channel.subarray(start, end));
  }
}
