import type { ExpressionDimension } from '../model/types';

export type MidiWrite = (bytes: number[]) => void;
export function expressionBytes(
  channel: number,
  dimension: ExpressionDimension,
  value: number,
  range: number,
) {
  if (dimension === 'pitch') {
    const fraction = Math.max(-1, Math.min(1, value / range));
    const bend = 8192 + Math.round(fraction * (fraction < 0 ? 8192 : 8191));
    return [0xe0 | channel, bend & 127, bend >> 7];
  }
  const byte = Math.round(Math.max(0, Math.min(1, value)) * 127);
  return dimension === 'pressure' ? [0xd0 | channel, byte] : [0xb0 | channel, 74, byte];
}

export function resetMember(channel: number, write: MidiWrite) {
  write([0xe0 | channel, 0, 64]);
  write([0xd0 | channel, 0]);
  write([0xb0 | channel, 74, 64]);
}
export function selectRpn(channel: number, parameter: number, value: number, write: MidiWrite) {
  const status = 0xb0 | channel;
  const cents = Math.round(value * 100);
  for (const [cc, data] of [
    [101, 0],
    [100, parameter],
    [6, parameter === 0 ? Math.floor(cents / 100) : value],
    ...(parameter === 0 ? [[38, cents % 100]] : []),
    [101, 127],
    [100, 127],
  ]) {
    write([status, cc, data]);
  }
}
