import { MPE_SLIDE_CENTER, type ExpressionDimension, type PerformanceEvent } from '../model/types';
import type { ChannelMessage } from './protocol';
import { DEFAULT_MPE, type MpeSettings } from './settings';

type Side = 'lower' | 'upper';
type Touch = { pitch: number; pressure: number; slide: number };
const neutral = (): Touch => ({ pitch: 0, pressure: 0, slide: MPE_SLIDE_CENTER });
type Finger = { id: string; note: number };
type Zone = {
  side: Side;
  source: string;
  manager: number;
  members: number;
  managerRange: number;
  memberRange: number;
  controls: Map<number, Touch>;
  down: Map<number, Finger[]>;
  skipped: Map<number, number>;
};
interface Hooks {
  emit: (e: PerformanceEvent) => void;
  clear: (source: string) => void;
  cc: (source: string, channel: number, cc: number, value: number) => void;
  changed: () => void;
}
export type ZoneInfo = Pick<Zone, 'side' | 'manager' | 'members' | 'managerRange' | 'memberRange'>;

/** Translate MIDI 1.0 channels into stable note identities before they reach the audio clock. */
export class MpeReceiver {
  private settings: MpeSettings = { ...DEFAULT_MPE };
  private device = '';
  private serial = 0;
  private zones = new Map<Side, Zone>();
  private rpn = new Map<number, { msb: number; lsb: number }>();
  constructor(private readonly hooks: Hooks) {}

  configure(device: string, settings: MpeSettings) {
    this.clearPerformance();
    this.zones.clear();
    this.rpn.clear();
    this.settings = { ...settings };
    this.device = device;
    if (settings.mode === 'lower' || settings.mode === 'upper')
      this.setZone(settings.mode, settings.members, settings.memberRange, settings.managerRange);
  }
  describe(): ZoneInfo[] {
    return Array.from(
      this.zones.values(),
      ({ side, manager, members, managerRange, memberRange }) => ({
        side,
        manager,
        members,
        managerRange,
        memberRange,
      }),
    );
  }
  private setZone(side: Side, members: number, memberRange: number, managerRange: number) {
    const old = this.zones.get(side);
    if (old) this.stop(old, true);
    this.zones.delete(side);
    if (members)
      this.zones.set(side, {
        side,
        source: 'mpe:' + this.device + ':' + side,
        manager: side === 'lower' ? 1 : 16,
        members,
        memberRange,
        managerRange,
        controls: new Map(),
        down: new Map(),
        skipped: new Map(),
      });
  }
  private numberOfMembers(side: Side, count: number) {
    if (count > 15 || (this.settings.mode !== 'auto' && this.settings.mode !== side)) return;
    const other = this.zones.get(side === 'lower' ? 'upper' : 'lower');
    if (count && other && count + other.members > 14)
      this.setZone(other.side, Math.max(0, 14 - count), other.memberRange, other.managerRange);
    this.setZone(side, count, 48, 2);
    this.hooks.changed();
  }
  private zone(channel: number) {
    return [...this.zones.values()].find((z) =>
      z.side === 'lower' ? channel <= 1 + z.members : channel >= 16 - z.members,
    );
  }
  private stop(z: Zone, kill: boolean) {
    for (const fingers of z.down.values())
      for (const { id, note } of fingers)
        this.hooks.emit({ type: 'noteOff', source: z.source, id, note });
    z.down.clear();
    z.skipped.clear();
    if (kill) {
      this.hooks.emit({ type: 'sustain', source: z.source, value: 0 });
      this.hooks.clear(z.source);
      z.controls.clear();
    }
  }
  clearPerformance() {
    for (const z of this.zones.values()) this.stop(z, true);
  }
  private send(
    z: Zone,
    channel: number,
    dimension: ExpressionDimension,
    raw: number,
    only?: Finger,
  ) {
    const manager = channel === z.manager;
    const value = dimension === 'pitch' ? raw * (manager ? z.managerRange : z.memberRange) : raw;
    if (manager) this.hooks.emit({ type: 'zoneExpression', source: z.source, dimension, value });
    else
      for (const finger of only ? [only] : (z.down.get(channel) ?? []))
        this.hooks.emit({
          type: 'noteExpression',
          source: z.source,
          id: finger.id,
          note: finger.note,
          dimension,
          value,
        });
  }
  private sensitivity(z: Zone, channel: number, value: number) {
    const manager = channel === z.manager;
    if (manager) z.managerRange = Math.min(96, value);
    else z.memberRange = Math.min(96, value);
    for (const [ch, state] of z.controls)
      if ((ch === z.manager) === manager && state.pitch) this.send(z, ch, 'pitch', state.pitch);
    this.hooks.changed();
  }
  handle(msg: ChannelMessage): boolean {
    if (this.settings.mode === 'standard') return false;
    const ch = msg.channel;
    const z = this.zone(ch);
    if (msg.kind === 'cc') {
      const n = msg.cc;
      if (n === 101 || n === 100) {
        const sel = this.rpn.get(ch) ?? { msb: 127, lsb: 127 };
        if (n === 101) sel.msb = msg.value;
        else sel.lsb = msg.value;
        this.rpn.set(ch, sel);
        return true;
      }
      if (n === 98 || n === 99) {
        this.rpn.delete(ch);
        return true;
      }
      if (n === 6 || n === 38) {
        const sel = this.rpn.get(ch);
        if (sel && sel.msb === 0 && sel.lsb === 6 && (ch === 1 || ch === 16)) {
          if (n === 6) this.numberOfMembers(ch === 1 ? 'lower' : 'upper', msg.value);
          return true;
        }
        if (sel && sel.msb === 0 && sel.lsb === 0 && z) {
          if (n === 6) this.sensitivity(z, ch, msg.value);
          return true;
        }
      }
    }
    if (!z) return true;
    const manager = ch === z.manager;
    const state = z.controls.get(ch) ?? neutral();
    z.controls.set(ch, state);
    if (msg.kind === 'bend' || msg.kind === 'pressure' || (msg.kind === 'cc' && msg.cc === 74)) {
      const dimension = msg.kind === 'bend' ? 'pitch' : msg.kind === 'cc' ? 'slide' : 'pressure';
      state[dimension] = msg.kind === 'cc' ? msg.value / 127 : msg.value;
      this.send(z, ch, dimension, state[dimension]);
    } else if (msg.kind === 'on' || msg.kind === 'off') {
      if (manager) return true;
      const fingers = z.down.get(ch) ?? [];
      const key = ch * 128 + msg.note;
      if (msg.kind === 'on') {
        if (fingers.length >= 32) {
          const first = fingers.shift()!;
          const retired = ch * 128 + first.note;
          z.skipped.set(retired, (z.skipped.get(retired) ?? 0) + 1);
          this.hooks.emit({ type: 'noteOff', source: z.source, ...first });
        }
        const finger = { id: 'mpe-' + ++this.serial, note: msg.note };
        fingers.push(finger);
        z.down.set(ch, fingers);
        this.hooks.emit({ type: 'noteOn', source: z.source, ...finger, velocity: msg.value });
        // Neutral markers also declare the zone for faithful MIDI interchange.
        for (const dimension of ['pitch', 'pressure', 'slide'] as const)
          this.send(z, ch, dimension, state[dimension], finger);
      } else {
        const skipped = z.skipped.get(key) ?? 0;
        if (skipped) {
          if (skipped === 1) z.skipped.delete(key);
          else z.skipped.set(key, skipped - 1);
        } else {
          const i = fingers.findIndex((f) => f.note === msg.note);
          if (i >= 0)
            this.hooks.emit({ type: 'noteOff', source: z.source, ...fingers.splice(i, 1)[0] });
        }
      }
    } else if (msg.kind === 'polyPressure') {
      for (const [member, notes] of z.down)
        if (manager || member === ch)
          for (const finger of notes)
            if (finger.note === msg.note) this.send(z, member, 'pressure', msg.value, finger);
    } else if (msg.kind === 'cc' && manager) {
      if (msg.cc === 64)
        this.hooks.emit({ type: 'sustain', source: z.source, value: msg.value >= 64 ? 1 : 0 });
      else if (msg.cc === 120) this.stop(z, true);
      else if (msg.cc === 123) this.stop(z, false);
      else if (msg.cc === 121) {
        this.hooks.emit({ type: 'sustain', source: z.source, value: 0 });
        this.hooks.emit({ type: 'mod', source: z.source, value: 0 });
        for (const channel of z.controls.keys()) {
          const reset = neutral();
          z.controls.set(channel, reset);
          for (const axis of ['pitch', 'pressure', 'slide'] as const)
            this.send(z, channel, axis, reset[axis]);
        }
        this.rpn.clear();
      } else if (msg.cc < 120) this.hooks.cc(z.source, ch, msg.cc, msg.value);
    }
    return true;
  }
}
