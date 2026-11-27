import { emptyPhrase, type TimedEvent } from '../loop/phrase';
import { FACTORY_PRESETS } from '../model/presets';
import type { DrumHit, StudioClip, StudioState, StudioTrack } from './model';
import { defaultRouting } from './routing';

const tempo = 143;
const parts = [
  ['wire', 'Bare Wire'],
  ['weather', 'Weather Front'],
  ['eye', 'Eye of the Storm'],
  ['sun', 'Sunbreak'],
] as const;
type Note = [beat: number, key: number, hold: number, velocity: number];
type Part = (typeof parts)[number][0];

function phrase(notes: Note[]): StudioClip {
  const events: TimedEvent[] = [];
  for (const [index, [beat, note, duration, velocity]] of notes.entries()) {
    const voice = { source: 'score', id: 'n' + index, note };
    events.push(
      { beat, event: { type: 'noteOn', ...voice, velocity } },
      { beat: beat + duration, event: { type: 'noteOff', ...voice } },
    );
  }
  return {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bpm: tempo,
      layers: [{ id: 'performance', events: events.sort((a, b) => a.beat - b.beat) }],
    },
  };
}

function roll(beat: number, notes: number[], hold: number, velocity: number): Note[] {
  // The high note rings while the hand rolls up the course.
  return notes.map((note, i) => [beat + i * 0.054, note, hold - i * 0.054, velocity + i * 0.024]);
}

function drumClip(hits: [beat: number, note: number, velocity: number][]): StudioClip {
  const scored: DrumHit[] = hits.map(([beat, note, velocity]) => ({ beat, note, velocity }));
  return { kind: 'drums', beats: 8, hits: scored.sort((a, b) => a.beat - b.beat) };
}

function kit(part: Part): StudioClip {
  const sparse = part === 'eye' || part === 'wire';
  const hits: [number, number, number][] = [];
  // Offbeat eighths sit just behind their grid point. The ghost before a snare is quieter.
  for (let i = 0; i < 16; i++) {
    if (sparse && i % 2 === 0) continue;
    const off = i % 2 === 1;
    hits.push([i * 0.5 + (off ? 0.027 : 0), off && i % 4 === 3 ? 44 : 42, off ? 58 : 75]);
  }
  if (part === 'eye') hits.push([2.018, 37, 61], [6.018, 37, 71], [7.524, 54, 55]);
  else {
    for (const beat of [1, 3, 5, 7]) {
      hits.push([beat + 0.014, part === 'wire' ? 37 : 40, beat % 4 === 3 ? 99 : 86]);
    }
    if (part !== 'wire') hits.push([2.784, 38, 41], [6.776, 38, 46], [7.55, 46, 66]);
    if (part === 'sun') hits.push([0, 55, 78], [3.5, 54, 67], [5.5, 54, 62]);
  }
  return drumClip(hits);
}

function track(
  id: string,
  name: string,
  preset: string,
  gain: number,
  pan: number,
  clips: Record<string, StudioClip>,
  route: NonNullable<StudioTrack['route']>,
  kind: StudioTrack['kind'] = 'synth',
): StudioTrack {
  const patch = FACTORY_PRESETS.find((p) => p.name === preset);
  if (!patch) throw Error('Wire & Weather is missing its program ' + preset);
  return {
    id,
    name,
    kind,
    patch: structuredClone(patch),
    gain,
    pan,
    mute: false,
    solo: false,
    route,
    clips,
  };
}

/** Original eight-bar D Dorian miniature. Every part can be opened and edited in Studio. */
export function wireWeather(): StudioState {
  const kick = track(
    'ww-kick',
    'Front kick',
    'Subduction',
    0.58,
    0,
    {
      wire: drumClip([
        [0, 36, 108],
        [2.5, 36, 83],
        [4, 36, 101],
        [6.75, 36, 88],
      ]),
      weather: drumClip([
        [0, 36, 119],
        [0.75, 36, 76],
        [2, 36, 109],
        [3.5, 36, 83],
        [4, 36, 115],
        [5.75, 36, 74],
        [6.5, 36, 107],
        [7.75, 36, 78],
      ]),
      eye: drumClip([
        [0, 36, 85],
        [4.5, 36, 72],
      ]),
      sun: drumClip([
        [0, 36, 120],
        [1.5, 36, 91],
        [2.75, 36, 99],
        [4, 36, 118],
        [4.75, 36, 79],
        [6, 36, 109],
      ]),
    },
    { group: 'pulse', echo: 0, room: 0 },
    'drums',
  );
  const tops = track(
    'ww-tops',
    'Tin roof kit',
    'Subduction',
    0.44,
    -0.09,
    Object.fromEntries(parts.map(([id]) => [id, kit(id)])),
    { group: null, echo: 0.024, room: 0.08 },
    'drums',
  );
  const bass = track(
    'ww-bass',
    'Pressure bass',
    'Subduction',
    0.82,
    0,
    {
      wire: phrase([
        [0, 38, 1.15, 0.84],
        [2.75, 45, 0.37, 0.7],
        [4, 41, 1.35, 0.85],
        [6.5, 36, 0.6, 0.71],
        [7.5, 37, 0.24, 0.57],
      ]),
      weather: phrase([
        [0, 38, 0.76, 0.91],
        [1, 50, 0.28, 0.69],
        [1.75, 45, 0.47, 0.77],
        [2.75, 48, 0.61, 0.82],
        [4, 43, 0.84, 0.93],
        [5.25, 50, 0.35, 0.72],
        [6, 47, 0.71, 0.78],
        [7.5, 45, 0.3, 0.82],
      ]),
      eye: phrase([
        [0, 41, 2.2, 0.7],
        [4, 43, 1.72, 0.74],
        [6.75, 45, 0.55, 0.62],
      ]),
      sun: phrase([
        [0, 43, 0.89, 0.94],
        [1.25, 50, 0.35, 0.74],
        [2, 47, 0.7, 0.8],
        [3.5, 45, 0.34, 0.74],
        [4, 38, 1.21, 0.95],
        [5.75, 45, 0.54, 0.79],
        [6.75, 38, 1.2, 0.92],
      ]),
    },
    { group: 'strings', echo: 0, room: 0 },
  );
  const pick = track(
    'ww-pick',
    'Wire hook',
    'Bright Plectrum',
    0.94,
    -0.12,
    {
      wire: phrase([
        [0, 62, 0.68, 0.91],
        [0.75, 69, 0.29, 0.75],
        [1.5, 72, 0.71, 0.86],
        [2.75, 69, 0.46, 0.79],
        [4.5, 65, 0.43, 0.8],
        [5.25, 69, 0.38, 0.73],
        [6, 74, 1.06, 0.89],
      ]),
      weather: phrase([
        [0, 74, 0.56, 0.96],
        [0.75, 69, 0.3, 0.82],
        [1.5, 72, 0.69, 0.89],
        [2.75, 69, 0.43, 0.79],
        [3.5, 65, 0.3, 0.72],
        [4, 67, 0.68, 0.91],
        [4.75, 71, 0.3, 0.83],
        [5.5, 74, 0.65, 0.92],
        [6.75, 76, 0.48, 0.82],
        [7.5, 72, 0.3, 0.75],
      ]),
      eye: phrase([
        [0.5, 65, 1.48, 0.65],
        [2.75, 69, 0.69, 0.68],
        [4.5, 71, 1.38, 0.7],
        [6.75, 67, 0.62, 0.65],
      ]),
      sun: phrase([
        [0, 79, 0.62, 0.96],
        [0.75, 74, 0.3, 0.8],
        [1.5, 77, 0.67, 0.88],
        [2.75, 74, 0.44, 0.82],
        [3.5, 71, 0.3, 0.76],
        [4, 74, 0.69, 0.96],
        [4.75, 69, 0.31, 0.77],
        [5.5, 72, 0.63, 0.87],
        [6.5, 69, 0.35, 0.79],
        [7, 74, 0.91, 0.97],
      ]),
    },
    { group: 'strings', echo: 0.11, room: 0.06 },
  );
  const felt = track(
    'ww-felt',
    'Rain keys',
    'Felted Courses',
    0.63,
    0.19,
    {
      weather: phrase([
        ...roll(0.5, [53, 60, 64, 69], 0.91, 0.67),
        ...roll(3, [57, 62, 65], 0.64, 0.58),
        ...roll(4.5, [55, 62, 65, 71], 1.2, 0.67),
        ...roll(7, [55, 64, 69], 0.69, 0.61),
      ]),
      eye: phrase([
        ...roll(0, [53, 60, 64, 69], 2.92, 0.69),
        ...roll(4, [55, 62, 65, 71], 2.84, 0.7),
      ]),
      sun: phrase([
        ...roll(0.5, [55, 62, 65, 71], 1.2, 0.71),
        ...roll(2.75, [59, 62, 67], 0.77, 0.63),
        ...roll(4.5, [53, 60, 64, 69], 1.24, 0.73),
        ...roll(6.75, [50, 57, 62, 65], 1.11, 0.74),
      ]),
    },
    { group: 'strings', echo: 0.036, room: 0.11 },
  );
  const harp = track(
    'ww-harp',
    'After-rain harp',
    'Harbor Harp',
    0.74,
    0.11,
    {
      eye: phrase([
        ...roll(0.75, [69, 72, 76], 1.81, 0.65),
        ...roll(4.75, [67, 71, 74], 1.96, 0.71),
      ]),
      sun: phrase([
        [0.5, 83, 0.85, 0.6],
        [2.5, 79, 0.81, 0.58],
        [4.5, 81, 0.84, 0.57],
        ...roll(6.75, [69, 74, 76], 1.16, 0.63),
      ]),
    },
    { group: 'strings', echo: 0.047, room: 0.13 },
  );
  return {
    conductor: { tempo: [{ beat: 0, bpm: tempo }], meter: [] },
    masterGain: 1,
    assets: [],
    tracks: [kick, tops, bass, pick, felt, harp],
    scenes: parts.map(([id, name]) => ({ id, name, bars: 2 })),
    arrangement: parts.map(([id]) => ({ id: 'ww-part-' + id, sceneId: id, repeats: 1 })),
    routing: {
      ...defaultRouting,
      groups: [
        { id: 'pulse', name: 'Kick key', gain: 1, mute: false },
        {
          id: 'strings',
          name: 'Strings & bass',
          gain: 1,
          mute: false,
          duck: { key: 'pulse', threshold: -27, ratio: 2.1, attack: 8, release: 102 },
        },
      ],
    },
    automation: [
      {
        target: 'pan',
        trackId: pick.id,
        points: [
          { beat: 0, value: -0.19, curve: 'linear' },
          { beat: 8, value: 0.11, curve: 'hold' },
          { beat: 16, value: 0.11, curve: 'linear' },
          { beat: 23, value: -0.23, curve: 'linear' },
          { beat: 28, value: 0.11, curve: 'linear' },
          { beat: 31, value: 0, curve: 'hold' },
        ],
      },
      {
        target: 'gain',
        trackId: harp.id,
        points: [
          { beat: 16, value: 0.36, curve: 'linear' },
          { beat: 22, value: 0.76, curve: 'linear' },
          { beat: 26, value: 0.62, curve: 'linear' },
          { beat: 31, value: 0.84, curve: 'hold' },
        ],
      },
    ],
  };
}
