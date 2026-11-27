import { bounded, record, textField } from '../model/types';
export interface MidiDestination {
  portId: string;
  portName: string;
  channel: number;
}
export function parseMidiDestination(raw: unknown): MidiDestination {
  const r = record(raw),
    channel = bounded(r.channel, 1, 16, 'hardware MIDI channel');
  if (!Number.isInteger(channel)) throw Error('Use a whole-number hardware MIDI channel.');
  return {
    portId: textField(r.portId, 'MIDI output ID', 512),
    portName: textField(r.portName, 'MIDI output name', 192),
    channel,
  };
}
