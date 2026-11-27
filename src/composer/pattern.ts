import { parsePhrase, type Bars, type Phrase, type TimedEvent } from '../loop/phrase';
export const SCALES = {
  Major: [0, 2, 4, 5, 7, 9, 11],
  'Natural minor': [0, 2, 3, 5, 7, 8, 10],
  Dorian: [0, 2, 3, 5, 7, 9, 10],
  Mixolydian: [0, 2, 4, 5, 7, 9, 10],
} as const;
export const CHANGES = {
  'Home · lift · release': [0, 5, 3, 4],
  'Descending bass': [0, 6, 5, 4],
  'Four-chord anthem': [0, 4, 5, 3],
  'One chord': [0],
} as const;
export const STYLES = [
  'Chord progression',
  'Rising arpeggio',
  'Falling arpeggio',
  'Up-down arpeggio',
  'Syncopated bass',
  'Offbeat stabs',
] as const;
export interface PatternOptions {
  root: number;
  scale: keyof typeof SCALES;
  changes: keyof typeof CHANGES;
  style: (typeof STYLES)[number];
  bars: Bars;
  swing: number;
  gate: number;
  seventh: boolean;
}
export const defaultPattern: PatternOptions = {
  root: 0,
  scale: 'Natural minor',
  changes: 'Home · lift · release',
  style: 'Rising arpeggio',
  bars: 4,
  swing: 0.08,
  gate: 0.76,
  seventh: false,
};
export function compose(options: PatternOptions, bpm: number): Phrase {
  const { root, scale, style, changes, bars, swing, gate, seventh } = options;
  const events: TimedEvent[] = [];
  const degree = (n: number) => 48 + root + 12 * Math.floor(n / 7) + SCALES[scale][n % 7];
  let serial = 0;
  function play(note: number, start: number, duration: number, velocity: number) {
    const id = 'p' + ++serial,
      source = 'pattern';
    events.push(
      { beat: start, event: { type: 'noteOn', source, note, id, velocity: velocity / 127 } },
      { beat: Math.min(bars * 4, start + duration), event: { type: 'noteOff', source, note, id } },
    );
  }
  for (let bar = 0; bar < bars; bar++) {
    const chord = CHANGES[changes][bar % CHANGES[changes].length];
    const tones = (seventh ? [0, 2, 4, 6] : [0, 2, 4]).map((n) => degree(n + chord));
    if (style === 'Chord progression') {
      tones.forEach((n, j) => play(n, bar * 4, 4 * gate, 100 - j * 4));
      continue;
    }
    if (style === 'Offbeat stabs') {
      for (let beat = 0; beat < 4; beat++)
        tones.forEach((n) =>
          play(
            n,
            bar * 4 + beat + 0.5 + swing,
            Math.min(0.5 - swing, 0.5 * gate),
            beat % 2 ? 88 : 102,
          ),
        );
      continue;
    }
    if (style === 'Syncopated bass') {
      [0, 0.75, 1.5, 2, 2.75, 3.5].forEach((beat, i) =>
        play(
          tones[i === 4 ? 1 : i === 5 ? 2 : 0] - 12,
          bar * 4 + beat,
          0.43 * gate,
          i % 3 ? 88 : 113,
        ),
      );
      continue;
    }
    const notes = [...tones, tones[0] + 12];
    const order =
      style === 'Falling arpeggio'
        ? notes.reverse()
        : style === 'Up-down arpeggio'
          ? [...notes, ...notes.slice(1, -1).reverse()]
          : notes;
    for (let step = 0; step < 8; step++)
      play(
        order[step % order.length],
        bar * 4 + step * 0.5 + (step % 2 ? swing : 0),
        (0.5 + (step % 2 ? -swing : swing)) * gate,
        step % 4 === 0 ? 112 : step % 2 ? 82 : 94,
      );
  }
  return parsePhrase({
    bars,
    bpm,
    quantize: 'off',
    countIn: false,
    metronome: false,
    layers: [{ id: 'pattern', events }],
  });
}
