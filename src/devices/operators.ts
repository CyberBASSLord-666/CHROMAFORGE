import type { DeviceNode } from './program';

export type ImmediateNode = Extract<DeviceNode, { kind: 'merge' | 'transpose' | 'velocity' | 'range' | 'accent' }>;
export interface KeyValue { pitch: number; velocity: number }
export function immediateNode(node: DeviceNode): node is ImmediateNode {
  return node.kind === 'merge' || node.kind === 'range' || node.kind === 'transpose' || node.kind === 'velocity' || node.kind === 'accent';
}
export function processKey(node: ImmediateNode, key: KeyValue, beat: number): KeyValue | null {
  if (node.kind === 'merge') return key;
  if (node.kind === 'range') return key.pitch >= node.low && key.pitch <= node.high ? key : null;
  if (node.kind === 'transpose') {
    const pitch = key.pitch + node.semitones;
    return pitch < 0 || pitch > 127 ? null : { ...key, pitch };
  }
  const gain = node.kind === 'velocity' ? node.gain : node.levels[Math.floor(Math.max(0, beat) / node.step) % node.levels.length];
  return gain > 0 ? { ...key, velocity: Math.min(1, key.velocity * gain) } : null;
}
