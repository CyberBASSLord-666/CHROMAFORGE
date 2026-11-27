import type { PerformanceEvent } from '../model/types';
import type { KeyboardSettings } from '../model/controller';

export const NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const patterns = {
  major: [
    [0, 'maj7', 'I', [0, 4, 7, 11]],
    [2, 'm7', 'ii', [0, 3, 7, 10]],
    [4, 'm7', 'iii', [0, 3, 7, 10]],
    [5, 'maj7', 'IV', [0, 4, 7, 11]],
    [7, '7', 'V', [0, 4, 7, 10]],
    [9, 'm7', 'vi', [0, 3, 7, 10]],
    [11, 'm7♭5', 'viiø', [0, 3, 6, 10]],
    [0, 'add9', 'I', [0, 4, 7, 14]],
  ],
  minor: [
    [0, 'm7', 'i', [0, 3, 7, 10]],
    [2, 'm7♭5', 'iiø', [0, 3, 6, 10]],
    [3, 'maj7', 'III', [0, 4, 7, 11]],
    [5, 'm7', 'iv', [0, 3, 7, 10]],
    [7, '7', 'V', [0, 4, 7, 10]],
    [8, 'maj7', 'VI', [0, 4, 7, 11]],
    [10, '7', 'VII', [0, 4, 7, 10]],
    [0, 'm(add9)', 'i', [0, 3, 7, 14]],
  ],
} as const;
const letters = 'CDEFGAB';
const naturals = [0, 2, 4, 5, 7, 9, 11];

export function chordBank(base: number, root: number, scale: KeyboardSettings['padScale']) {
  const tonicLetter = letters.indexOf(NOTE_NAMES[root][0]);
  return patterns[scale].map(([interval, suffix, degree, shape], i) => {
    const letter = (tonicLetter + i) % 7;
    let accidental = (root + interval - naturals[letter] + 12) % 12;
    if (accidental > 6) accidental -= 12;
    const name =
      letters[letter] + (accidental < 0 ? '♭' : '♯').repeat(Math.abs(accidental)) + suffix;
    return { name, degree, notes: shape.map((n) => base + root + interval + n) };
  });
}

/** Expressive mode uses key depth or genuine contact pressure. The velocity dial is the ceiling. */
export function strikeVelocity(
  settings: Pick<KeyboardSettings, 'velocity' | 'velocityMode'>,
  depth: number,
  force?: number,
) {
  if (settings.velocityMode === 'fixed') return settings.velocity;
  const intensity = Math.min(1, Math.max(0, force ?? depth));
  return Math.max(1, Math.round(settings.velocity * (0.18 + 0.82 * intensity)));
}

type Key = { note: number; id: string };
type Gesture = { keys: Key[]; pressure: number };
export class KeyGestures {
  private readonly held = new Map<string, Gesture>();
  private readonly pressures = new Map<number, number>();
  private serial = 0;
  constructor(private readonly emit: (e: PerformanceEvent) => void) {}

  private syncPressure(note: number, newVoice = false) {
    let pressure = 0;
    for (const gesture of this.held.values()) {
      if (gesture.pressure > pressure && gesture.keys.some((k) => k.note === note))
        pressure = gesture.pressure;
    }
    if (pressure === (this.pressures.get(note) ?? 0) && !(newVoice && pressure)) return;
    if (pressure) this.pressures.set(note, pressure);
    else this.pressures.delete(note);
    this.emit({ type: 'pressure', note, source: 'keys', value: pressure / 127 });
  }

  start(token: string, notes: readonly number[], velocity: number, force = 0) {
    const old = this.held.get(token);
    if (old && old.keys.length === notes.length && old.keys.every((k, i) => notes[i] === k.note)) {
      this.pressure(token, force);
      return;
    }
    this.end(token);
    const keys = notes.map((note) => ({ note, id: 'key-' + ++this.serial }));
    this.held.set(token, { keys, pressure: force });
    for (const { note, id } of keys) {
      this.emit({ type: 'noteOn', note, id, source: 'keys', velocity: velocity / 127 });
      this.syncPressure(note, true);
    }
  }

  pressure(token: string, value: number) {
    const gesture = this.held.get(token);
    if (!gesture || gesture.pressure === value) return;
    gesture.pressure = value;
    for (const { note } of gesture.keys) this.syncPressure(note);
  }

  end(token: string) {
    const gesture = this.held.get(token);
    if (!gesture) return;
    this.held.delete(token);
    for (const { note, id } of gesture.keys) {
      this.syncPressure(note);
      this.emit({ type: 'noteOff', note, id, source: 'keys' });
    }
  }

  stop() {
    for (const token of this.held.keys()) this.end(token);
  }
}
