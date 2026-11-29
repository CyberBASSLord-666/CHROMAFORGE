import type { ExpressionDimension, PerformanceEvent } from '../model/types';
import { expressionBytes, resetMember, selectRpn, type MidiWrite } from './mpeWire';

export type TrackMidiEvent =
  | PerformanceEvent
  | { type: 'cut' }
  | { type: 'forget'; source: string };

type Attack = {
  source: string;
  note: number;
  velocity: number;
  down: boolean;
  member: number;
  touch: Partial<Record<ExpressionDimension, number>>;
};
type Expression = Extract<
  PerformanceEvent,
  { type: 'bend' | 'mod' | 'pressure' | 'sustain' | 'zoneExpression' }
>;
const byte = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 127);
const key = (source: string, id: string) => JSON.stringify([source, id]);
export function resetMidiChannel(write: MidiWrite) {
  for (const message of [
    [0xb0, 64, 0],
    [0xb0, 123, 0],
    [0xb0, 120, 0],
    [0xe0, 0, 64],
    [0xb0, 1, 0],
    [0xd0, 0],
  ])
    write(message);
}
export function setupMpeOutput(write: MidiWrite) {
  selectRpn(0, 6, 15, write);
  for (let channel = 0; channel < 16; channel++) selectRpn(channel, 0, 96, write);
}
/** The lower zone belongs to this route until it disarms, not merely until transport stops. */
export function leaveMpeOutput(write: MidiWrite) {
  selectRpn(0, 6, 0, write);
  // The previous external receiver setup cannot be queried via ordinary MIDI 1.0.
  // Leave conventional channels at the GM pitch-bend default for their next owner.
  for (let channel = 0; channel < 16; channel++) selectRpn(channel, 0, 2, write);
}
export function resetOutput(write: MidiWrite, mpe: boolean) {
  resetMidiChannel(write);
  if (mpe) {
    write([0xb0, 74, 64]);
    for (let member = 1; member < 16; member++) {
      resetMidiChannel((bytes) => write([bytes[0] | member, ...bytes.slice(1)]));
      write([0xb0 | member, 74, 64]);
    }
  }
}

/** The same musical ledger drives live hardware, late arm, seek and unmute. */
export class TrackOutputState {
  private notes = new Map<string, Attack>();
  private controllers = new Map<string, Expression>();
  constructor(
    public mpe = false,
    public bendRange = 2,
  ) {}
  private down(note: number) {
    for (const n of this.notes.values()) if (n.note === note && n.down) return true;
    return false;
  }
  private pedal(source?: string) {
    for (const c of this.controllers.values())
      if (c.type === 'sustain' && c.value >= 0.5 && (!source || c.source === source)) return true;
    return false;
  }
  private writeControl(e: Expression, write?: MidiWrite) {
    if (!write) return;
    switch (e.type) {
      case 'bend':
        write(
          expressionBytes(
            0,
            'pitch',
            e.value * this.bendRange,
            this.mpe ? 96 : this.bendRange || 1,
          ),
        );
        break;
      case 'sustain':
        write([0xb0, 64, this.pedal() ? 127 : 0]);
        break;
      case 'mod':
        write([0xb0, 1, byte(e.value)]);
        break;
      case 'pressure':
        if (e.note === undefined) write([0xd0, byte(e.value)]);
        else if (!this.mpe) write([0xa0, e.note, byte(e.value)]);
        else
          for (const n of this.notes.values())
            if (n.source === e.source && n.note === e.note)
              this.writeTouch(n, 'pressure', e.value, write);
        break;
      case 'zoneExpression':
        if (this.mpe) write(expressionBytes(0, e.dimension, e.value, 96));
        break;
    }
  }
  private availableMember() {
    const occupied = new Set(Array.from(this.notes.values(), (n) => n.member));
    for (let member = 1; member < 16; member++) if (!occupied.has(member)) return member;
    return 0;
  }
  private writeTouch(n: Attack, axis: ExpressionDimension, value: number, write: MidiWrite) {
    if (this.mpe && n.member) write(expressionBytes(n.member, axis, value, 96));
    else if (!this.mpe && axis === 'pressure') write([0xa0, n.note, byte(value)]);
  }
  private attack(n: Attack, write: MidiWrite) {
    if (this.mpe) {
      if (!n.member)
        throw Error(
          'The hardware MPE zone has 15 sounding notes. Shorten the sustain or render a MIDI file with additional ports.',
        );
      resetMember(n.member, write);
    }
    write([0x90 | (this.mpe ? n.member : 0), n.note, Math.max(1, byte(n.velocity))]);
  }
  private release(n: Attack, write?: MidiWrite) {
    if (!write || !(this.mpe ? n.member : !this.down(n.note))) return;
    // Another source can own the manager pedal. Its latched keys are still
    // physically down on their members. Briefly lift that pedal so this
    // independent source's actual release does not latch on the receiver.
    const otherPedal =
      this.mpe &&
      Array.from(this.controllers.values()).some(
        (c) => c.type === 'sustain' && c.value >= 0.5 && c.source !== n.source,
      );
    if (otherPedal) write([0xb0, 64, 0]);
    write([0x80 | (this.mpe ? n.member : 0), n.note, 0]);
    if (otherPedal) write([0xb0, 64, 127]);
  }
  apply(e: TrackMidiEvent, write?: MidiWrite) {
    if (e.type === 'automation') return;
    if (e.type === 'cut') {
      this.notes.clear();
      this.controllers.clear();
      if (write) resetOutput(write, this.mpe);
      return;
    }
    if (e.type === 'forget') {
      const releases: Attack[] = [];
      for (const [k, n] of this.notes)
        if (n.source === e.source) {
          if (n.down || this.mpe) releases.push(n);
          this.notes.delete(k);
        }
      for (const n of releases) this.release(n, write);
      const cleared: Expression[] = [];
      for (const [k, c] of this.controllers)
        if (c.source === e.source) {
          cleared.push(c);
          this.controllers.delete(k);
        }
      for (const c of cleared) {
        const last = Array.from(this.controllers.values())
          .reverse()
          .find(
            (other) =>
              other.type === c.type &&
              other.note === c.note &&
              (c.type !== 'zoneExpression' ||
                (other.type === 'zoneExpression' && other.dimension === c.dimension)),
          );
        const neutral = c.type === 'zoneExpression' && c.dimension === 'slide' ? 64 / 127 : 0;
        this.writeControl(last ?? { ...c, value: neutral }, write);
      }
      return;
    }
    if (e.type === 'noteOn') {
      const id = key(e.source, e.id);
      if (this.notes.has(id)) return;
      if (this.notes.size >= 1024)
        throw Error('A hardware track exceeds 1,024 held or sustained notes.');
      if (!this.mpe && this.down(e.note)) write?.([0x80, e.note, 0]);
      const note = {
        source: e.source,
        note: e.note,
        velocity: e.velocity,
        down: true,
        member: this.availableMember(),
        touch: {},
      };
      this.notes.set(id, note);
      if (write) this.attack(note, write);
      return;
    }
    if (e.type === 'noteOff') {
      const id = key(e.source, e.id),
        n = this.notes.get(id);
      if (!n?.down) return;
      n.down = false;
      if (!this.pedal(e.source)) this.notes.delete(id);
      // MPE receivers latch member expression at Note Off. Keep the wire key
      // physically held until pedal-up so edited curves under sustain remain audible.
      if (!this.mpe || !this.pedal(e.source)) this.release(n, write);
      return;
    }
    if (e.type === 'noteExpression') {
      const n = this.notes.get(key(e.source, e.id));
      if (n) {
        n.touch[e.dimension] = e.value;
        if (write) this.writeTouch(n, e.dimension, e.value, write);
      }
      return;
    }
    const axis = e.type === 'zoneExpression' ? e.dimension : (e.note ?? 'channel');
    const id = key(e.source, e.type + '/' + axis);
    if (!this.controllers.has(id) && this.controllers.size >= 2048)
      throw Error('Too many independent MIDI expression sources.');
    this.controllers.delete(id);
    this.controllers.set(id, e);
    if (e.type === 'sustain' && e.value < 0.5) {
      for (const [k, n] of this.notes)
        if (n.source === e.source && !n.down) {
          if (this.mpe) this.release(n, write);
          this.notes.delete(k);
        }
    }
    this.writeControl(e, write);
  }
  chase(write: MidiWrite) {
    for (const c of this.controllers.values())
      if (c.type !== 'pressure' || c.note === undefined) this.writeControl(c, write);
    const sounding = new Map<number, Attack>();
    for (const n of this.notes.values()) if (!sounding.get(n.note)?.down) sounding.set(n.note, n);
    for (const n of (this.mpe ? this.notes : sounding).values()) {
      this.attack(n, write);
      for (const axis of ['pitch', 'pressure', 'slide'] as const)
        if (n.touch[axis] !== undefined) this.writeTouch(n, axis, n.touch[axis]!, write);
      if (!n.down && !this.mpe) write([0x80, n.note, 0]);
    }
    for (const c of this.controllers.values())
      if (c.type === 'pressure' && c.note !== undefined && sounding.has(c.note))
        this.writeControl(c, write);
  }
  copy() {
    const next = new TrackOutputState(this.mpe, this.bendRange);
    next.controllers = new Map(this.controllers);
    next.notes = new Map(Array.from(this.notes, ([k, n]) => [k, { ...n, touch: { ...n.touch } }]));
    return next;
  }
}
