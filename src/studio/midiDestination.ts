import { bounded, record, textField } from '../model/types';
export interface MidiDestination {
  portId: string;
  portName: string;
  channel: number;
  mpe?: boolean;
}
export function parseMidiDestination(raw: unknown): MidiDestination {
  const r = record(raw),
    channel = bounded(r.channel, 1, 16, 'hardware MIDI channel');
  if (!Number.isInteger(channel)) throw Error('Use a whole-number hardware MIDI channel.');
  if (r.mpe !== undefined && typeof r.mpe !== 'boolean') throw Error('Invalid hardware MPE output mode.');
  return {
    portId: textField(r.portId, 'MIDI output ID', 512),
    portName: textField(r.portName, 'MIDI output name', 192),
    channel: r.mpe ? 1 : channel,
    ...(r.mpe ? { mpe: true } : {}),
  };
}
