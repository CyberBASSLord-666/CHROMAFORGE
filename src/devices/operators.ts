import { pitchInScale } from '../editor/pitchRowLayout';
import { mix32 } from '../loop/noteVariation';
import type { DeviceNode } from './program';

export type ImmediateNode = Exclude<DeviceNode, { kind: 'delay' | 'gate' | 'sequence' | 'chord' }>;
export interface KeyValue { pitch: number; velocity: number }

/** A chord is a small fan-out of transpositions. Compile the same voices for
 * live playing and phrase rendering, including dropping notes outside MIDI. */
export function keyProcessors(node: DeviceNode): ImmediateNode[] | null {
  if (node.kind === 'delay' || node.kind === 'gate' || node.kind === 'sequence') return null;
  if (node.kind === 'chord') return node.intervals.map(semitones => ({
    kind: 'transpose', id: node.id, inputs: node.inputs, semitones,
  }));
  return [node];
}
function transpose(key: KeyValue, distance: number): KeyValue | null {
  const pitch = key.pitch + distance;
  return pitch < 0 || pitch > 127 ? null : { ...key, pitch };
}
export function processKey(node: ImmediateNode, key: KeyValue, beat: number, attack: number): KeyValue | null {
  if (node.kind === 'merge') return key;
  if (node.kind === 'range') return key.pitch >= node.low && key.pitch <= node.high ? key : null;
  if (node.kind === 'transpose') return transpose(key, node.semitones);
  if (node.kind === 'scale') {
    if (node.scale === 'Chromatic') return key;
    if (node.scale === 'Custom map') {
      const degree = (key.pitch - node.root + 12) % 12;
      const mapped = node.map[degree];
      return mapped === null ? null : transpose(key, mapped - degree);
    }
    return { ...key, pitch: pitchInScale(key.pitch, node.root, node.scale) };
  }
  if (node.kind === 'random') {
    const draw = mix32(mix32(node.seed) ^ mix32(attack) ^ mix32(key.pitch + 128));
    if (draw / 0x100000000 >= node.chance / 100) return key;
    const down = node.direction === 'up' ? 0 : Math.min(key.pitch, node.range);
    const up = node.direction === 'down' ? 0 : Math.min(127 - key.pitch, node.range);
    if (down + up === 0) return key;
    const slot = Math.floor(mix32(draw ^ 0x9e3779b9) / 0x100000000 * (up + down));
    return transpose(key, slot < down ? -slot - 1 : slot - down + 1);
  }
  const gain = node.kind === 'velocity' ? node.gain : node.levels[Math.floor(Math.max(0, beat) / node.step) % node.levels.length];
  return gain > 0 ? { ...key, velocity: Math.min(1, key.velocity * gain) } : null;
}
