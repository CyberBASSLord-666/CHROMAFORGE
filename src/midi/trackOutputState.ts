import type { PerformanceEvent } from '../model/types';
export type TrackMidiEvent =
  | PerformanceEvent
  | { type: 'cut' }
  | { type: 'forget'; source: string };
type Attack = { source: string; note: number; velocity: number; down: boolean };
type Expression = Extract<PerformanceEvent, { type: 'bend' | 'mod' | 'pressure' | 'sustain' }>;
type Write = (bytes: number[]) => void;
const byte = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 127);
export function resetMidiChannel(write: Write) {
  for (const m of [
    [0xb0, 64, 0],
    [0xb0, 123, 0],
    [0xb0, 120, 0],
    [0xe0, 0, 64],
    [0xb0, 1, 0],
    [0xd0, 0],
  ])
    write(m);
}
function control(e: Expression) {
  const v = byte(e.value);
  switch (e.type) {
    case 'bend': {
      const bend = Math.round(8192 + e.value * (e.value < 0 ? 8192 : 8191));
      return [0xe0, bend & 127, bend >> 7];
    }
    case 'mod':
      return [0xb0, 1, v];
    case 'pressure':
      return e.note === undefined ? [0xd0, v] : [0xa0, e.note, v];
    case 'sustain':
      return [0xb0, 64, e.value >= 0.5 ? 127 : 0];
  }
}
const id = (source: string, key: string) => JSON.stringify([source, key]);
/** Musical state separate from native-message delivery, for late arm and unmute. */
export class TrackOutputState {
  private notes = new Map<string, Attack>();
  private controllers = new Map<string, Expression>();
  private down(note: number) {
    for (const n of this.notes.values()) if (n.note === note && n.down) return true;
    return false;
  }
  private pedal(source?: string) {
    for (const e of this.controllers.values())
      if (e.type === 'sustain' && e.value >= 0.5 && (!source || e.source === source)) return true;
    return false;
  }
  private writeExpression(e: Expression, write?: Write) {
    if (!write) return;
    write(e.type === 'sustain' ? [0xb0, 64, this.pedal() ? 127 : 0] : control(e));
  }
  apply(e: TrackMidiEvent, write?: Write) {
    if (e.type === 'automation') return;
    if (e.type === 'cut') {
      this.notes.clear();
      this.controllers.clear();
      if (write) resetMidiChannel(write);
      return;
    }
    if (e.type === 'forget') {
      const releases = new Set<number>();
      for (const [k, n] of this.notes)
        if (n.source === e.source) {
          if (n.down) releases.add(n.note);
          this.notes.delete(k);
        }
      for (const p of releases) if (!this.down(p)) write?.([0x80, p, 0]);
      const cleared: Expression[] = [];
      for (const [k, c] of this.controllers)
        if (c.source === e.source) {
          cleared.push(c);
          this.controllers.delete(k);
        }
      for (const c of cleared) {
        const last = Array.from(this.controllers.values())
          .reverse()
          .find((other) => other.type === c.type && other.note === c.note);
        this.writeExpression(last ?? { ...c, value: 0 }, write);
      }
      return;
    }
    if (e.type === 'noteOn') {
      const key = id(e.source, e.id);
      if (this.notes.has(key)) return;
      if (this.notes.size >= 1024)
        throw Error('A hardware track exceeds 1,024 held or sustained notes.');
      if (this.down(e.note)) write?.([0x80, e.note, 0]);
      this.notes.set(key, { source: e.source, note: e.note, velocity: e.velocity, down: true });
      write?.([0x90, e.note, Math.max(1, byte(e.velocity))]);
      return;
    }
    if (e.type === 'noteOff') {
      const key = id(e.source, e.id),
        n = this.notes.get(key);
      if (!n?.down) return;
      n.down = false;
      if (!this.pedal(e.source)) this.notes.delete(key);
      if (!this.down(n.note)) write?.([0x80, n.note, 0]);
      return;
    }
    const key = id(e.source, e.type + '/' + (e.note ?? 'channel'));
    if (!this.controllers.has(key) && this.controllers.size >= 2048)
      throw Error('Too many independent MIDI expression sources.');
    this.controllers.delete(key);
    this.controllers.set(key, e);
    if (e.type === 'sustain' && e.value < 0.5)
      for (const [k, n] of this.notes) if (n.source === e.source && !n.down) this.notes.delete(k);
    this.writeExpression(e, write);
  }
  chase(write: Write) {
    for (const c of this.controllers.values())
      if (c.type !== 'pressure' || c.note === undefined) this.writeExpression(c, write);
    const sounding = new Map<number, Attack>();
    for (const n of this.notes.values()) if (!sounding.get(n.note)?.down) sounding.set(n.note, n);
    for (const n of sounding.values()) {
      write([0x90, n.note, Math.max(1, byte(n.velocity))]);
      if (!n.down) write([0x80, n.note, 0]);
    }
    for (const c of this.controllers.values())
      if (c.type === 'pressure' && c.note !== undefined && sounding.has(c.note)) write(control(c));
  }
  copy() {
    const next = new TrackOutputState();
    next.controllers = new Map(this.controllers);
    next.notes = new Map(Array.from(this.notes, ([k, n]) => [k, { ...n }]));
    return next;
  }
}
