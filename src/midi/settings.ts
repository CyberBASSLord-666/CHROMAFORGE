import { CONTROL_TARGETS, type ControlTarget } from '../model/types';

export interface MidiBinding {
  channel: number;
  cc: number;
  target: ControlTarget;
  min: number;
  max: number;
  inverted: boolean;
  pickup: boolean;
}

export type MpeMode = 'standard' | 'lower' | 'upper' | 'auto';
export interface MpeSettings {
  mode: MpeMode;
  members: number;
  memberRange: number;
  managerRange: number;
}
export const DEFAULT_MPE: Readonly<MpeSettings> = {
  mode: 'standard',
  members: 15,
  memberRange: 48,
  managerRange: 2,
};
export function parseMpeSettings(v: unknown): MpeSettings {
  if (
    !record(v) ||
    !['standard', 'lower', 'upper', 'auto'].includes(v.mode as string) ||
    !integer(v.members, 1, 15) ||
    !integer(v.memberRange, 0, 96) ||
    !integer(v.managerRange, 0, 96)
  )
    throw Error('Invalid MPE zone or pitch bend range.');
  return {
    mode: v.mode as MpeMode,
    members: v.members,
    memberRange: v.memberRange,
    managerRange: v.managerRange,
  };
}

export interface MidiProfile {
  id: string;
  name: string;
  bindings: MidiBinding[];
  mpe?: MpeSettings;
}

export interface MidiSettings {
  version: 1;
  selectedId: string | null;
  /** Zero selects all channels. Channels displayed to the musician are 1–16. */
  channel: number;
  profiles: MidiProfile[];
}

export function defaultMidiSettings(): MidiSettings {
  return { version: 1, selectedId: null, channel: 0, profiles: [] };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function bounded(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
}
function integer(value: unknown, low: number, high: number): value is number {
  return bounded(value, low, high) && Number.isInteger(value);
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024;
}

export function parseMidiSettings(value: unknown): MidiSettings {
  if (
    !record(value) ||
    value.version !== 1 ||
    !(value.selectedId === null || validId(value.selectedId)) ||
    !integer(value.channel, 0, 16) ||
    !Array.isArray(value.profiles) ||
    value.profiles.length > 128
  ) {
    throw new Error('Invalid MIDI device settings.');
  }
  const ids = new Set<string>();
  const profiles = value.profiles.map((p: unknown): MidiProfile => {
    if (
      !record(p) ||
      !validId(p.id) ||
      ids.has(p.id) ||
      typeof p.name !== 'string' ||
      p.name.length > 1024 ||
      !Array.isArray(p.bindings) ||
      p.bindings.length > CONTROL_TARGETS.length
    ) {
      throw new Error('Invalid or duplicate MIDI device profile.');
    }
    ids.add(p.id);
    const controllers = new Set<string>();
    const targets = new Set<ControlTarget>();
    const bindings = p.bindings.map((b: unknown): MidiBinding => {
      if (
        !record(b) ||
        !integer(b.cc, 0, 119) ||
        b.cc === 64 ||
        !integer(b.channel, 1, 16) ||
        !CONTROL_TARGETS.includes(b.target as ControlTarget) ||
        !bounded(b.min, 0, 1) ||
        !bounded(b.max, 0, 1) ||
        b.min >= b.max ||
        typeof b.inverted !== 'boolean' ||
        typeof b.pickup !== 'boolean'
      ) {
        throw new Error('Invalid MIDI controller assignment.');
      }
      const target = b.target as ControlTarget;
      const controller = b.channel + '/' + b.cc;
      if (targets.has(target) || controllers.has(controller))
        throw new Error('Duplicate MIDI controller assignment.');
      targets.add(target);
      controllers.add(controller);
      return {
        channel: b.channel,
        cc: b.cc,
        target,
        min: b.min,
        max: b.max,
        inverted: b.inverted,
        pickup: b.pickup,
      };
    });
    return {
      id: p.id,
      name: p.name,
      bindings,
      ...(p.mpe === undefined ? {} : { mpe: parseMpeSettings(p.mpe) }),
    };
  });
  return { version: 1, selectedId: value.selectedId, channel: value.channel, profiles };
}
