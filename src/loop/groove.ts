import { newId, record } from '../model/types';
import { hashText, mix32 } from './noteVariation';
import type { EditorNote, NoteValues } from '../editor/sequence';

export type GrooveStep = { offset: number; velocity: number };
export type GrooveRandomTiming = { amount: number; seed: number };
export const DEFAULT_GROOVE_RANDOM_TIMING: Readonly<GrooveRandomTiming> = { amount: 0, seed: 1 };
export type Groove = {
  id: string;
  name: string;
  division: 2 | 4;
  beats: 1 | 2 | 4;
  steps: (GrooveStep | null)[];
  randomTiming?: GrooveRandomTiming;
};
export const GROOVE_LIMIT = 16;
export const GROOVE_SHELF = 'chromaforge.groove-shelf.v1';
const range = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
export function parseGrooves(raw: unknown): Groove[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > GROOVE_LIMIT)
    throw Error('A groove pool holds up to 16 grooves.');
  const ids = new Set<string>();
  return raw.map((item) => {
    const v = record(item);
    if (typeof v.id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(v.id) || ids.has(v.id))
      throw Error('Invalid or duplicate groove ID.');
    ids.add(v.id);
    if (typeof v.name !== 'string' || !v.name.trim() || v.name.length > 80)
      throw Error('Name the groove using 1–80 characters.');
    if ((v.division !== 2 && v.division !== 4) || (v.beats !== 1 && v.beats !== 2 && v.beats !== 4))
      throw Error('Use eighths or sixteenths over one, two or four beats.');
    if (
      !Array.isArray(v.steps) ||
      v.steps.length !== v.beats * v.division ||
      !v.steps.some((x) => x !== null)
    )
      throw Error('Invalid groove cycle.');
    const steps = v.steps.map((step: unknown) => {
      if (step === null) return null;
      const s = record(step);
      if (!range(s.offset, -0.5, 0.5) || !range(s.velocity, 0, 1))
        throw Error('Invalid groove timing or velocity.');
      return { offset: s.offset, velocity: s.velocity };
    });
    let randomTiming: GrooveRandomTiming | undefined;
    if (v.randomTiming !== undefined) {
      const config = record(v.randomTiming);
      if (
        !range(config.amount, 0, 100) ||
        !Number.isInteger(config.amount) ||
        !range(config.seed, 0, 65535) ||
        !Number.isInteger(config.seed)
      )
        throw Error(
          'Choose groove timing randomness from 0–100% and a whole-number seed from 0–65535.',
        );
      if (config.amount !== 0 || config.seed !== DEFAULT_GROOVE_RANDOM_TIMING.seed)
        randomTiming = { amount: config.amount, seed: config.seed };
    }
    return {
      id: v.id,
      name: v.name.trim(),
      division: v.division,
      beats: v.beats,
      steps,
      ...(randomTiming ? { randomTiming } : {}),
    };
  });
}

export function extractGroove(
  name: string,
  notes: Pick<EditorNote, 'start' | 'velocity'>[],
  division: 2 | 4,
  beats: 1 | 2 | 4,
): Groove {
  if (!notes.length) throw Error('Play or draw some notes in this source first.');
  // Collapse each grid cell before averaging its occurrences. A large chord gets one rhythmic vote.
  const cells = new Map<number, { count: number; offset: number; velocity: number }>();
  for (const note of notes) {
    const tick = note.start * division,
      grid = Math.round(tick);
    const cell = cells.get(grid) ?? { count: 0, offset: 0, velocity: 0 };
    cell.count++;
    cell.offset += tick - grid;
    cell.velocity += note.velocity;
    cells.set(grid, cell);
  }
  const slots = Array.from({ length: division * beats }, () => ({
    count: 0,
    offset: 0,
    velocity: 0,
  }));
  for (const [grid, cell] of cells) {
    const slot = slots[grid % slots.length];
    slot.count++;
    slot.offset += cell.offset / cell.count;
    slot.velocity += cell.velocity / cell.count;
  }
  return parseGrooves([
    {
      id: newId(),
      name,
      division,
      beats,
      steps: slots.map((s) =>
        s.count ? { offset: s.offset / s.count, velocity: s.velocity / s.count } : null,
      ),
    },
  ])[0];
}

export function grooveChanges(
  notes: EditorNote[],
  groove: Groove,
  phraseBeats: number,
  timing: number,
  velocity: number,
) {
  const changes = new Map<string, NoteValues>();
  if (!range(timing, 0, 1) || !range(velocity, 0, 1))
    throw Error('Groove amounts must be between 0 and 100%.');
  for (const note of notes) {
    if (note.off < 0) continue;
    const grid = Math.round(note.start * groove.division),
      step = groove.steps[grid % groove.steps.length];
    const variation = groove.randomTiming;
    if (!step && !variation?.amount) continue;
    const goal = step ? (grid + step.offset) / groove.division : note.start;
    const latest = Math.min(phraseBeats - 1 / 960, 2 * phraseBeats - note.length);
    let shift = (goal - note.start) * timing;
    if (variation?.amount) {
      // The paired note key includes source, gesture ID and occurrence. Selection order
      // and audition count cannot change an attack's displacement.
      const fraction = mix32(hashText(note.key) ^ mix32(variation.seed)) / 0x100000000;
      shift += ((fraction - 0.5) * (variation.amount / 100)) / groove.division;
    }
    const start = Math.max(0, Math.min(Math.max(note.start, latest), note.start + shift));
    const level = step ? note.velocity + (step.velocity - note.velocity) * velocity : note.velocity;
    if (Math.abs(start - note.start) < 1e-9 && Math.abs(level - note.velocity) < 1e-9) continue;
    changes.set(note.key, { start, length: note.length, pitch: note.pitch, velocity: level });
  }
  return changes;
}
export function loadLocalGrooves(): Groove[] {
  const raw = localStorage.getItem(GROOVE_SHELF);
  return raw === null ? [] : parseGrooves(JSON.parse(raw));
}
export function storeLocalGrooves(grooves: Groove[]) {
  localStorage.setItem(GROOVE_SHELF, JSON.stringify(parseGrooves(grooves)));
}
