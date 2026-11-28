import { readMidi } from '../composer/midiImport';
import { ArrangementClock } from '../studio/tempoClock';

export function nativePerformance(file: Uint8Array, tail: number) {
  const song = readMidi(file);
  if (song.invalidTempoEvents) throw Error('The MIDI file contains an invalid tempo.');
  if (song.ignoredSysex)
    throw Error('Choose a MIDI performance containing channel messages without SysEx.');
  const clock = new ArrangementClock([{ beat: 0, bpm: 120 }, ...song.tempos]);
  const output = song.parts
    .flatMap((part) =>
      part.messages.map((e) => {
        if (e.port)
          throw Error('This plug-in accepts a single MIDI port. Export one port at a time.');
        return {
          time: clock.secondsAt(e.beat),
          bytes:
            e.kind === 12 || e.kind === 13
              ? [e.kind * 16 + e.channel, e.a]
              : [e.kind * 16 + e.channel, e.a, e.b],
        };
      }),
    )
    .sort((a, b) => a.time - b.time);
  if (output.length > 65536) throw Error('Choose a passage with up to 65,536 MIDI messages.');
  const duration = Math.max(0.001, clock.secondsAt(song.beats) + tail);
  if (duration > 120)
    throw Error('Choose a shorter passage or tail. A plug-in print can last up to two minutes.');
  return { duration, midi: output, sampleRate: 44100 };
}
