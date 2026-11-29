import type { Layer } from '../loop/phrase';
import type { EditorNote } from './sequence';

/** Visit MIDI 1 polyphonic pressure with its original sounding voices. A pedal can
 * hold several equal pitches, and an imported controller can reuse its gesture ID. */
export function eachKeyPressure(
  layer: Layer,
  notes: EditorNote[],
  visit: (index: number, owners: ReadonlySet<EditorNote>) => void,
) {
  const attacks = new Map(notes.map((n) => [n.on, n]));
  const releases = new Map(notes.map((n) => [n.off, n]));
  const held = new Map<string, Set<EditorNote>>();
  const pedals = new Set<string>();
  const latched = new Map<string, Map<string, EditorNote>>();
  const empty: ReadonlySet<EditorNote> = new Set();
  const key = (source: string, note: number) => JSON.stringify([source, note]);
  const release = (note: EditorNote) => held.get(key(note.source, note.pitch))?.delete(note);
  for (const [index, item] of layer.events.entries()) {
    const e = item.event;
    if (e.type === 'noteOn') {
      const note = attacks.get(index);
      if (!note) continue;
      const pending = latched.get(e.source),
        previous = pending?.get(e.id);
      if (previous) {
        release(previous);
        pending!.delete(e.id);
      }
      const k = key(e.source, e.note);
      let voices = held.get(k);
      if (!voices) {
        voices = new Set();
        held.set(k, voices);
      }
      voices.add(note);
    } else if (e.type === 'noteOff') {
      const note = releases.get(index);
      if (!note) continue;
      if (!pedals.has(e.source)) {
        release(note);
        continue;
      }
      let pending = latched.get(e.source);
      if (!pending) {
        pending = new Map();
        latched.set(e.source, pending);
      }
      pending.set(e.id, note);
    } else if (e.type === 'sustain') {
      if (e.value >= 0.5) pedals.add(e.source);
      else {
        pedals.delete(e.source);
        for (const note of latched.get(e.source)?.values() ?? []) release(note);
        latched.delete(e.source);
      }
    } else if (e.type === 'pressure' && e.note !== undefined) {
      visit(index, held.get(key(e.source, e.note)) ?? empty);
    }
  }
}
