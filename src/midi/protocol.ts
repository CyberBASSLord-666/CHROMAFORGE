export type ChannelMessage =
  | { kind: 'on' | 'off' | 'polyPressure'; channel: number; note: number; value: number }
  | { kind: 'cc'; channel: number; cc: number; value: number }
  | { kind: 'bend' | 'pressure'; channel: number; value: number };

/** Web MIDI delivers complete messages without running status. */
export function decodeMidi(bytes: ArrayLike<number>): ChannelMessage | undefined {
  const status = bytes[0];
  if (!Number.isInteger(status) || status < 0x80 || status >= 0xf0) return;
  const opcode = status >> 4;
  const channel = (status & 15) + 1;
  const a = bytes[1];
  const b = bytes[2];
  if (!Number.isInteger(a) || a < 0 || a > 127) return;
  if (opcode === 13) return { kind: 'pressure', channel, value: a / 127 };
  if (!Number.isInteger(b) || b < 0 || b > 127) return;
  switch (opcode) {
    case 8:
      return { kind: 'off', channel, note: a, value: b / 127 };
    case 9:
      return { kind: b === 0 ? 'off' : 'on', channel, note: a, value: b / 127 };
    case 10:
      return { kind: 'polyPressure', channel, note: a, value: b / 127 };
    case 11:
      return { kind: 'cc', channel, cc: a, value: b };
    case 14: {
      const signed = ((b << 7) | a) - 8192;
      return { kind: 'bend', channel, value: signed / (signed < 0 ? 8192 : 8191) };
    }
  }
}
