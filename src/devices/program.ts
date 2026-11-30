import { ROW_SCALES, type RowScale } from '../editor/pitchRowLayout';
/** MIDI devices are portable, ordered graphs. Input names refer only to earlier nodes. */
export const PHRASE_INPUT = 'phrase';
export const MAX_DEVICE_NODES = 16;
export const MAX_PROJECT_DEVICES = 32;
export const MAX_DEVICE_FILE_BYTES = 32 * 1024;

const kinds = ['merge', 'transpose', 'velocity', 'delay', 'gate', 'range', 'accent', 'sequence', 'scale', 'random', 'chord'] as const;
export type NodeKind = typeof kinds[number];
export const NODE_NAMES: Record<NodeKind, string> = {
  merge: 'Layer inputs', transpose: 'Transpose', velocity: 'Velocity gain', delay: 'Beat delay',
  scale: 'Scale and pitch map', random: 'Random pitch', chord: 'Chord harmonizer',
  gate: 'Note length', range: 'Key range', accent: 'Rhythmic accent', sequence: 'Step sequence',
};
export const CHROMATIC_MAP = Array.from({ length: 12 }, (_, i) => i);
export const CHORD_SHAPES = {
  'Major triad': [0, 4, 7], 'Minor triad': [0, 3, 7], 'Perfect fifth': [0, 7],
  'Suspended second': [0, 2, 7], 'Suspended fourth': [0, 5, 7], 'Dominant seventh': [0, 4, 7, 10],
  'Major seventh': [0, 4, 7, 11], 'Minor seventh': [0, 3, 7, 10], 'Minor first inversion': [-9, -5, 0],
} as const;
export type DeviceScale = RowScale | 'Chromatic' | 'Custom map';
type Settings =
  | { kind: 'merge' }
  | { kind: 'scale'; root: number; scale: DeviceScale; map: (number | null)[] }
  | { kind: 'random'; chance: number; range: number; direction: 'up' | 'down' | 'both'; seed: number }
  | { kind: 'chord'; intervals: number[] }
  | { kind: 'transpose'; semitones: number }
  | { kind: 'velocity'; gain: number }
  | { kind: 'delay'; beats: number }
  | { kind: 'gate'; ratio: number }
  | { kind: 'range'; low: number; high: number }
  | { kind: 'accent'; step: number; levels: number[] }
  | { kind: 'sequence'; step: number; pitches: (number | null)[]; gate: number; velocity: number };

export type DeviceNode = { id: string; inputs: string[] } & Settings;
export interface MidiDeviceProgram {
  format: 'chromaforge.midi-device';
  version: 1;
  id: string;
  name: string;
  nodes: DeviceNode[];
  output: string;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a MIDI device object.');
  return value as Record<string, unknown>;
}
function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value)) throw Error('Invalid device or node identifier.');
  return value;
}
function numeric(value: unknown, min: number, max: number, name: string, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
    throw Error(name + ' must be ' + (integer ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.');
  return value;
}
function steps(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 32) throw Error('Choose one to 32 pattern steps.');
  return value;
}

export function parseMidiDevice(input: unknown): MidiDeviceProgram {
  const value = object(input);
  if (value.format !== 'chromaforge.midi-device' || value.version !== 1)
    throw Error('Choose a version 1 CHROMAFORGE MIDI device.');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 64)
    throw Error('Name the device using up to 64 characters.');
  if (!Array.isArray(value.nodes) || value.nodes.length > MAX_DEVICE_NODES)
    throw Error('A device supports up to ' + MAX_DEVICE_NODES + ' nodes.');
  const available = new Set([PHRASE_INPUT]);
  const nodes = value.nodes.map((raw): DeviceNode => {
    const node = object(raw);
    const id = identifier(node.id);
    if (available.has(id)) throw Error('Each node needs a different identifier.');
    if (!Array.isArray(node.inputs) || node.inputs.length > MAX_DEVICE_NODES + 1)
      throw Error('Choose valid input connections.');
    const inputs = node.inputs.map(identifier);
    if (inputs.some(input => !available.has(input)) || new Set(inputs).size !== inputs.length)
      throw Error('Connect distinct inputs from earlier nodes so the graph contains no feedback loops.');
    if (node.kind === 'sequence' ? inputs.length !== 0 : inputs.length === 0)
      throw Error(node.kind === 'sequence' ? 'A step sequence generates its own notes.' : 'Connect at least one input to each processor.');
    available.add(id);
    const base = { id, inputs };
    switch (node.kind) {
      case 'scale': {
        const scale = node.scale;
        if (typeof scale !== 'string' || !(scale === 'Chromatic' || scale === 'Custom map' || Object.hasOwn(ROW_SCALES, scale)))
          throw Error('Choose a scale or a custom pitch map.');
        if (!Array.isArray(node.map) || node.map.length !== 12) throw Error('A custom map needs twelve pitch classes.');
        return { ...base, kind: 'scale', scale: scale as DeviceScale, root: numeric(node.root, 0, 11, 'Root', true),
          map: node.map.map(p => p === null ? null : numeric(p, 0, 11, 'Mapped pitch class', true)) };
      }
      case 'random': {
        const direction = node.direction;
        if (direction !== 'up' && direction !== 'down' && direction !== 'both') throw Error('Choose a random pitch direction.');
        return { ...base, kind: 'random', chance: numeric(node.chance, 0, 100, 'Pitch chance', true),
          range: numeric(node.range, 1, 24, 'Pitch range', true), direction, seed: numeric(node.seed, 0, 65535, 'Pitch seed', true) };
      }
      case 'chord': {
        if (!Array.isArray(node.intervals) || !node.intervals.length || node.intervals.length > 6)
          throw Error('Use one to six chord intervals.');
        const intervals = node.intervals.map(p => numeric(p, -24, 24, 'Chord interval', true));
        if (new Set(intervals).size !== intervals.length) throw Error('Choose distinct chord intervals.');
        return { ...base, kind: 'chord', intervals };
      }
      case 'merge': return { ...base, kind: 'merge' };
      case 'transpose': return { ...base, kind: 'transpose', semitones: numeric(node.semitones, -48, 48, 'Transpose', true) };
      case 'velocity': return { ...base, kind: 'velocity', gain: numeric(node.gain, 0, 2, 'Velocity gain') };
      case 'delay': return { ...base, kind: 'delay', beats: numeric(node.beats, 0, 16, 'Beat delay') };
      case 'gate': return { ...base, kind: 'gate', ratio: numeric(node.ratio, 0.05, 4, 'Note length multiplier') };
      case 'range': {
        const low = numeric(node.low, 0, 127, 'Lowest key', true);
        return { ...base, kind: 'range', low, high: numeric(node.high, low, 127, 'Highest key', true) };
      }
      case 'accent':
        return { ...base, kind: 'accent', step: numeric(node.step, 0.125, 8, 'Beats per step'),
          levels: steps(node.levels).map(v => numeric(v, 0, 2, 'Accent gain')) };
      case 'sequence':
        return { ...base, kind: 'sequence', step: numeric(node.step, 0.125, 8, 'Beats per step'),
          pitches: steps(node.pitches).map(v => v === null ? null : numeric(v, 0, 127, 'Step pitch', true)),
          gate: numeric(node.gate, 0.05, 2, 'Step note length'), velocity: numeric(node.velocity, 0.01, 1, 'Step velocity') };
      default: throw Error('Unknown MIDI device processor.');
    }
  });
  const output = identifier(value.output);
  if (!available.has(output)) throw Error('Choose an existing output.');
  return { format: 'chromaforge.midi-device', version: 1, id: identifier(value.id), name: value.name.trim(), nodes, output };
}

export function parseMidiDevices(input: unknown): MidiDeviceProgram[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_PROJECT_DEVICES) throw Error('A project holds up to 32 MIDI devices.');
  const programs = input.map(parseMidiDevice);
  if (new Set(programs.map(p => p.id)).size !== programs.length) throw Error('Duplicate project MIDI device.');
  return programs;
}

export function newNode(kind: NodeKind, id: string, input: string): DeviceNode {
  const base = { id, inputs: [input] };
  switch (kind) {
    case 'scale': return { ...base, kind, root: 0, scale: 'Major', map: [...CHROMATIC_MAP] };
    case 'random': return { ...base, kind, chance: 35, range: 7, direction: 'both', seed: 1 };
    case 'chord': return { ...base, kind, intervals: [...CHORD_SHAPES['Major triad']] };
    case 'merge': return { ...base, kind };
    case 'transpose': return { ...base, kind, semitones: 7 };
    case 'velocity': return { ...base, kind, gain: 0.75 };
    case 'delay': return { ...base, kind, beats: 0.5 };
    case 'gate': return { ...base, kind, ratio: 0.5 };
    case 'range': return { ...base, kind, low: 0, high: 59 };
    case 'accent': return { ...base, kind, step: 0.5, levels: [1, 0.65, 0.85, 0.65] };
    case 'sequence': return { ...base, inputs: [], kind, step: 0.5, pitches: [48, null, 55, 58], gate: 0.7, velocity: 0.8 };
  }
}

const program = (id: string, name: string, nodes: DeviceNode[]): MidiDeviceProgram =>
  ({ format: 'chromaforge.midi-device', version: 1, id, name, nodes, output: nodes.at(-1)?.id ?? PHRASE_INPUT });
export const DEVICE_EXAMPLES = [
  program('lantern-pulse', 'Lantern Pulse', [
    { id: 'pulse', inputs: [], kind: 'sequence', pitches: [48, null, 55, 58, 60, 55, null, 51], step: 0.5, gate: 0.68, velocity: 0.85 },
    { id: 'weight', inputs: ['pulse'], kind: 'accent', step: 0.5, levels: [1, 0.7, 0.9, 0.6] },
  ]),
  program('answering-fifths', 'Answering Fifths', [
    { id: 'fifth', inputs: [PHRASE_INPUT], kind: 'transpose', semitones: 7 },
    { id: 'later', inputs: ['fifth'], kind: 'delay', beats: 0.5 },
    { id: 'softer', inputs: ['later'], kind: 'velocity', gain: 0.55 },
    { id: 'both', inputs: [PHRASE_INPUT, 'softer'], kind: 'merge' },
  ]),
  program('low-octave', 'Low Octave Double', [
    { id: 'low', inputs: [PHRASE_INPUT], kind: 'range', low: 0, high: 57 },
    { id: 'octave', inputs: ['low'], kind: 'transpose', semitones: -12 },
    { id: 'short', inputs: ['octave'], kind: 'gate', ratio: 0.55 },
    { id: 'both', inputs: [PHRASE_INPUT, 'short'], kind: 'merge' },
  ]),
  program('live-harmony', 'Prism Harmony', [
    { id: 'harmony', inputs: [PHRASE_INPUT], kind: 'transpose', semitones: 7 },
    { id: 'warm', inputs: ['harmony'], kind: 'velocity', gain: 0.64 },
    { id: 'duet', inputs: [PHRASE_INPUT, 'warm'], kind: 'merge' },
  ]),
  program('empty', 'Start from a phrase', []),
  program('minor-seventh', 'One-key Minor Seventh', [
    { id: 'harmony', inputs: [PHRASE_INPUT], kind: 'chord', intervals: [0, 3, 7, 10] },
  ]),
  program('dorian-drift', 'Dorian Drift', [
    { id: 'variation', inputs: [PHRASE_INPUT], kind: 'random', chance: 50, range: 5, direction: 'both', seed: 17 },
    { id: 'scale', inputs: ['variation'], kind: 'scale', root: 2, scale: 'Dorian', map: [...CHROMATIC_MAP] },
  ]),
];
