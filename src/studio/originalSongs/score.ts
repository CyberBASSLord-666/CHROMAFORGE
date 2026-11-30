import { emptyPhrase, type Bars, type TimedEvent } from '../../loop/phrase';
import { FACTORY_PRESETS } from '../../model/presets';
import type { Patch } from '../../model/types';
import type { StudioState, StudioTrack } from '../model';
import { defaultRouting } from '../routing';

export interface Section<C extends string> {
  id: string;
  name: string;
  chords: readonly C[];
}
export type Note = [offset: number, pitch: number, beats: number, velocity: number];
export type Hit = [offset: number, pitch: number, velocity: number];
export type Part<C extends string> = (section: Section<C>, bar: number, chord: C) => Note[];

/** Spread goes from the lowest indexed string/key to the highest. Duration is
 * measured to the common lift of the hand, rather than from each onset. */
export function strike(
  keys: readonly number[],
  time: number,
  beats: number,
  velocity: number,
  spread = 0.017,
): Note[] {
  return keys.map((key, i) => [time + i * spread, key, beats - i * spread, velocity - i * 2]);
}

export function program(id: string): Patch {
  const result = FACTORY_PRESETS.find((patch) => patch.recordedBank === id || patch.name === id);
  if (!result) throw Error('Missing instrument for this song: ' + id);
  return structuredClone(result);
}

export function session<C extends string>(chart: Section<C>[], bpm: number, masterGain: number) {
  let beat = 0;
  const studio: StudioState = {
    conductor: { tempo: [{ beat: 0, bpm }], meter: [] },
    masterGain,
    assets: [],
    tracks: [],
    scenes: chart.map((s) => ({ id: s.id, name: s.name, bars: s.chords.length as Bars })),
    arrangement: chart.map((s) => ({ id: 'play-' + s.id, sceneId: s.id, repeats: 1 })),
    locators: chart.map((s) => {
      const location = { id: 'mark-' + s.id, name: s.name, beat };
      beat += 4 * s.chords.length;
      return location;
    }),
    routing: { ...defaultRouting, roomGain: 0.42, echoGain: 0.32 },
  };
  function track(
    id: string,
    name: string,
    kind: StudioTrack['kind'],
    patch: Patch,
    gain: number,
    pan: number,
    room: number,
  ) {
    const result: StudioTrack = {
      id,
      name,
      kind,
      patch,
      gain,
      pan,
      mute: false,
      solo: false,
      clips: {},
      route: { group: null, echo: 0, room },
    };
    studio.tracks.push(result);
    return result;
  }
  function notes(
    id: string,
    name: string,
    patch: Patch,
    gain: number,
    pan: number,
    room: number,
    play: Part<C>,
  ) {
    const result = track(id, name, 'synth', patch, gain, pan, room);
    chart.forEach((s) => {
      const events: TimedEvent[] = [];
      const end = s.chords.length * 4;
      s.chords.forEach((chord, bar) => {
        play(s, bar, chord).forEach(([time, note, duration, velocity], i) => {
          const at = 4 * bar + time;
          const voice = { source: id, id: bar + '-' + i, note };
          events.push({ beat: at, event: { type: 'noteOn', ...voice, velocity: velocity / 127 } });
          events.push({ beat: Math.min(end - 0.002, at + duration), event: { type: 'noteOff', ...voice } });
        });
      });
      if (events.length) {
        events.sort((a, b) => a.beat - b.beat);
        result.clips[s.id] = {
          kind: 'synth',
          phrase: {
            ...emptyPhrase(),
            bpm,
            bars: s.chords.length as Bars,
            layers: [{ id: 'take', events }],
          },
        };
      }
    });
    return result;
  }
  function drums(
    id: string,
    name: string,
    gain: number,
    pan: number,
    room: number,
    play: (section: Section<C>, bar: number) => Hit[],
  ) {
    const patch = program('studio-room-kit');
    // Gate each piece by its acoustic decay. Short closed-hat ticks sit ahead of
    // the sustained ride, while an isolated crash can ring into the next bar.
    return notes(id, name, patch, gain, pan, room, (s, bar) =>
      play(s, bar).map(([time, key, velocity]) => {
        const duration =
          key === 49
            ? 3.8
            : key === 51
              ? 1.45
              : key === 46
                ? 0.95
                : key === 42 || key === 44
                  ? 0.26
                  : key === 36
                    ? 0.76
                    : 0.86;
        return [time, key, duration, velocity];
      }),
    );
  }
  return { studio, notes, drums };
}
