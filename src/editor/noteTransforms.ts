import { SCALES } from '../composer/pattern';
import { checkNote, type EditorNote, type NoteValues } from './sequence';

export type NoteTransform =
  | { kind: 'scale'; root: number; scale: keyof typeof SCALES }
  | { kind: 'velocity'; first: number; last: number; strength: number }
  | { kind: 'stretch'; percent: number }
  | { kind: 'swing'; percent: number };

function boundedNumber(value: number, min: number, max: number, integer = false) {
  if (
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    throw Error('Choose a value between ' + min + ' and ' + max + '.');
  }
}
function pitchInScale(pitch: number, root: number, scale: keyof typeof SCALES) {
  const pitches: readonly number[] = SCALES[scale];
  for (let distance = 0; distance <= 12; distance++) {
    // Ties resolve down, except when that pitch is outside MIDI's range.
    for (const candidate of [pitch - distance, pitch + distance]) {
      if (candidate >= 0 && candidate <= 127 && pitches.includes((candidate - root + 12) % 12))
        return candidate;
    }
  }
  return pitch;
}
/** A continuous two-segment warp through the beat, delayed off-eighth and next
 * beat. Swing both boundaries so adjacent notes and chords remain connected. */
function swung(beat: number, percent: number) {
  const downbeat = Math.floor(beat),
    phase = beat - downbeat,
    middle = 0.5 + percent / 400;
  return downbeat + (phase <= 0.5 ? phase * 2 * middle : middle + (phase - 0.5) * 2 * (1 - middle));
}

export function previewTransform(
  notes: readonly EditorNote[],
  op: NoteTransform,
  beats: number,
): Map<string, NoteValues> {
  if (op.kind === 'scale') {
    boundedNumber(op.root, 0, 11, true);
    if (!Object.hasOwn(SCALES, op.scale)) throw Error('Choose a supported scale.');
  } else if (op.kind === 'velocity') {
    boundedNumber(op.first, 1, 127, true);
    boundedNumber(op.last, 1, 127, true);
    boundedNumber(op.strength, 0, 100);
  } else if (op.kind === 'stretch') boundedNumber(op.percent, 25, 400);
  else boundedNumber(op.percent, 0, 100);
  const changes = new Map<string, NoteValues>();
  if (
    !notes.length ||
    (op.kind === 'swing' && op.percent === 0) ||
    (op.kind === 'stretch' && op.percent === 100) ||
    (op.kind === 'velocity' && op.strength === 0)
  )
    return changes;
  let first = Infinity,
    last = -Infinity;
  for (const n of notes) {
    first = Math.min(first, n.start);
    last = Math.max(last, n.start);
  }
  for (const n of notes) {
    const next: NoteValues = {
      start: n.start,
      length: n.length,
      pitch: n.pitch,
      velocity: n.velocity,
    };
    if (op.kind === 'scale') next.pitch = pitchInScale(n.pitch, op.root, op.scale);
    else if (op.kind === 'velocity') {
      const progress = last > first ? (n.start - first) / (last - first) : 0;
      const target = (op.first + (op.last - op.first) * progress) / 127;
      next.velocity =
        op.strength === 100 ? target : n.velocity + ((target - n.velocity) * op.strength) / 100;
    } else if (op.kind === 'stretch') {
      next.start = first + ((n.start - first) * op.percent) / 100;
      next.length = (n.length * op.percent) / 100;
    } else {
      next.start = swung(n.start, op.percent);
      const end = n.start + n.length;
      next.length =
        next.start === n.start && swung(end, op.percent) === end
          ? n.length
          : swung(end, op.percent) - next.start;
    }
    if (
      next.start === n.start &&
      next.length === n.length &&
      next.pitch === n.pitch &&
      next.velocity === n.velocity
    )
      continue;
    checkNote(next, beats, n.length === 0);
    changes.set(n.key, next);
  }
  return changes;
}

/** updateNotes may split a recycled gesture ID before retiming. Recover the exact
 * identities of the edited attacks after the looper's stable chronological sort. */
export function keysAfterEdit(
  layer: { events: import('../loop/phrase').TimedEvent[] },
  indices: Set<number>,
) {
  const counts = new Map<string, number>(),
    result = new Map<number, string>();
  const ons = layer.events
    .map(({ beat, event }, i) => ({ beat, event, i }))
    .filter(({ event }) => event.type === 'noteOn')
    .sort((a, b) => a.beat - b.beat);
  for (const { event, i } of ons) {
    if (event.type !== 'noteOn') continue;
    const id = JSON.stringify([event.source, event.id]),
      count = counts.get(id) ?? 0;
    counts.set(id, count + 1);
    if (indices.has(i)) result.set(i, id + '/' + count);
  }
  return result;
}
