import { emptyPhrase, type Bars, type TimedEvent } from '../loop/phrase';
import { FACTORY_PRESETS } from '../model/presets';
import type { Patch } from '../model/types';
import { neutralChannel } from './channelSettings';
import type { DrumHit, StudioClip, StudioState, StudioTrack } from './model';
import { defaultRouting, directRoute } from './routing';

// Standard tuning, low E = MIDI 40. Open strings ring across the changing bass notes.
const voicings = {
  fSharpMinor7: [42, 49, 54, 57, 61, 64],
  dSus2: [50, 57, 62, 64, 69],
  aAdd9: [45, 52, 57, 61, 64, 71],
  eMajor: [40, 47, 52, 56, 59, 64],
  bMinor9: [47, 54, 57, 61, 62, 66],
  cSharpMajor: [49, 56, 61, 65, 68],
} as const;
type Chord = keyof typeof voicings;
type Section = 'signal' | 'verse' | 'lift' | 'hook' | 'break' | 'return' | 'wake';
type Note = [offset: number, pitch: number, length: number, velocity: number];
interface Chart {
  id: Section;
  name: string;
  chords: Chord[];
}

const chart: Chart[] = [
  { id: 'signal', name: 'Porch light', chords: ['fSharpMinor7', 'dSus2', 'aAdd9', 'eMajor'] },
  {
    id: 'verse',
    name: 'Half awake',
    chords: [
      'fSharpMinor7',
      'fSharpMinor7',
      'dSus2',
      'eMajor',
      'fSharpMinor7',
      'aAdd9',
      'bMinor9',
      'eMajor',
    ],
  },
  {
    id: 'lift',
    name: 'Leave the engine on',
    chords: ['dSus2', 'bMinor9', 'fSharpMinor7', 'eMajor'],
  },
  {
    id: 'hook',
    name: 'Borrowed daylight',
    chords: ['aAdd9', 'eMajor', 'fSharpMinor7', 'dSus2', 'aAdd9', 'eMajor', 'bMinor9', 'dSus2'],
  },
  { id: 'break', name: 'Underpass', chords: ['bMinor9', 'dSus2', 'fSharpMinor7', 'cSharpMajor'] },
  {
    id: 'return',
    name: 'Open road',
    chords: ['aAdd9', 'eMajor', 'fSharpMinor7', 'dSus2', 'aAdd9', 'eMajor', 'dSus2', 'eMajor'],
  },
  {
    id: 'wake',
    name: 'One light left',
    chords: ['fSharpMinor7', 'dSus2', 'eMajor', 'fSharpMinor7'],
  },
];
const bpm = 140;
const root: Record<Chord, number> = {
  fSharpMinor7: 42,
  dSus2: 50,
  aAdd9: 45,
  eMajor: 40,
  bMinor9: 47,
  cSharpMajor: 49,
};
const bassRoot: Record<Chord, number> = {
  fSharpMinor7: 30,
  dSus2: 38,
  aAdd9: 33,
  eMajor: 28,
  bMinor9: 35,
  cSharpMajor: 37,
};
const hook = (s: Section) => s === 'hook' || s === 'return';

function chordAt(
  notes: readonly number[],
  time: number,
  duration: number,
  velocity: number,
  spread = 0.029,
): Note[] {
  return notes.map((pitch, i) => [
    time + i * spread,
    pitch,
    duration - i * spread,
    Math.max(1, velocity - i * 2),
  ]);
}

function phrase(bars: Bars, notes: Note[]): StudioClip {
  const events: TimedEvent[] = [];
  notes.forEach(([beat, note, duration, velocity], i) => {
    const voice = { source: 'band', note, id: 'pick-' + i };
    events.push({ beat, event: { type: 'noteOn', ...voice, velocity: velocity / 127 } });
    events.push({
      beat: Math.min(beat + duration, bars * 4 - 0.003),
      event: { type: 'noteOff', ...voice },
    });
  });
  events.sort((a, b) => a.beat - b.beat);
  return {
    kind: 'synth',
    phrase: { ...emptyPhrase(), bars, bpm, layers: [{ id: 'band', events }] },
  };
}

// The chorus holds the opening A before climbing to C-sharp; its reply leaves a rest for a vocal.
// The last four bars answer the first statement instead of looping it.
const refrain: Note[][] = [
  [
    [0.03, 69, 1.28, 105],
    [1.58, 68, 0.34, 83],
    [2.03, 73, 1.34, 112],
  ],
  [
    [0.51, 71, 0.69, 92],
    [1.52, 68, 1.67, 98],
  ],
  [
    [0.05, 66, 0.86, 105],
    [1.28, 69, 0.39, 81],
    [1.78, 73, 1.72, 108],
  ],
  [
    [0.54, 71, 0.69, 89],
    [1.53, 69, 0.66, 98],
    [2.56, 64, 1.05, 86],
  ],
  [
    [0.02, 69, 1.2, 110],
    [1.55, 68, 0.39, 81],
    [2.03, 73, 1.48, 115],
  ],
  [
    [0.54, 76, 0.8, 101],
    [1.77, 71, 1.72, 99],
  ],
  [
    [0.03, 69, 0.84, 103],
    [1.28, 66, 0.39, 84],
    [1.81, 64, 1.45, 92],
  ],
  [
    [0.54, 66, 0.7, 101],
    [1.53, 69, 0.6, 96],
    [2.52, 68, 1.16, 85],
  ],
];

function picked(section: Section, chord: Chord, bar: number): Note[] {
  const strings = voicings[chord];
  if (hook(section)) {
    if (section === 'return' && bar === 7)
      return [
        [0.04, 71, 0.92, 106],
        [1.53, 68, 0.47, 92],
        [2.24, 66, 1.69, 114],
      ];
    if (section === 'return' && bar === 5)
      return [
        [0.05, 76, 1.18, 112],
        [1.58, 78, 0.38, 100],
        [2.05, 76, 1.43, 108],
      ];
    return refrain[bar];
  }
  if (section === 'verse') {
    if (bar === 3 || bar === 7)
      return [
        [2.54, 64, 0.39, 52],
        [3.07, 68, 0.58, 70],
      ];
    return [
      [0.035, strings[1], 1.28, 66],
      [0.79, strings[3], 0.8, 43],
      [2.55, strings[2], 1.04, 60],
    ];
  }
  if (section === 'lift') {
    const top = [66, 69, 73, 71][bar];
    return [
      [0.04, strings[1], 1.16, 71],
      [0.8, strings[3], 1.06, 67],
      [1.57, top, 1.2, 81],
      [3.26, top - 2, 0.45, 78],
    ];
  }
  if (section === 'break') {
    const line = [
      [66, 62],
      [64, 69],
      [68, 66],
      [65, 68],
    ][bar];
    return [
      [0.03, line[0], 2.34, 48],
      [2.8, line[1], 0.94, 71],
    ];
  }
  if (section === 'wake' && bar === 3) return chordAt([42, 49, 57, 61, 66], 0.02, 3.88, 72, 0.082);
  const reading = section === 'wake' ? 61 : 48;
  return [
    [0.015, strings[0], 2.55, reading + 12],
    [0.56, strings[1], 1.72, reading - 5],
    [1.04, strings[3], 1.37, reading + 7],
    [1.79, strings.at(-1)!, 1.5, reading + 15],
    [2.58, strings[2], 1.12, reading - 4],
    [3.31, strings[3], 0.49, reading + 1],
  ];
}

function strummed(section: Section, chord: Chord, bar: number, right: boolean): Note[] {
  const strings = voicings[chord],
    pedal = root[chord];
  const open = right ? strings.slice(-3) : [pedal, pedal + 7, pedal + 12];
  if (hook(section)) {
    if (right)
      return [
        ...chordAt(open, 0.067, 1.39, 108 + (bar % 3), 0.036),
        ...chordAt([...open].reverse(), 1.79, 0.39, 82, 0.017),
        ...chordAt(open, 2.55, bar % 2 ? 1.25 : 0.68, 99, 0.028),
      ];
    return [
      ...chordAt(open, 0.014, 1.37, 115, 0.015),
      [1.51, pedal, 0.18, 85],
      ...chordAt(open, 2.028, 0.72, 105, 0.017),
      ...chordAt(open.slice(0, 2), bar % 2 ? 3.53 : 3.26, 0.36, 96, 0.012),
    ];
  }
  if (section === 'lift')
    return right
      ? chordAt(open, 0.069, bar === 3 ? 2.41 : 3.35, 67 + 5 * bar, 0.06)
      : [
          [0.028, pedal, 0.21, 75],
          [1.52, pedal, 0.23, 81],
          [2.038, pedal + 7, 0.33, 85],
          [2.79, pedal, 0.23, 78],
        ];
  if (section === 'verse' && !right)
    return [
      [0.018, pedal, 0.19, 75],
      [0.77, pedal, 0.14, 53],
      [2.03, pedal + 7, 0.29, 76],
      ...(bar % 2 ? [[3.27, pedal, 0.2, 67] as Note] : []),
    ];
  if (section === 'break' && right) return chordAt(open, 0.08, 2.73, 46, 0.075);
  if (section === 'wake' && bar < 2 && right) return chordAt(open, 0.067, 2.84, 78 - bar * 11);
  return [];
}

function bass(section: Section, chord: Chord, bar: number): Note[] {
  const key = bassRoot[chord];
  if (section === 'signal')
    return bar === 3
      ? [
          [2.55, 40, 0.67, 72],
          [3.57, 35, 0.33, 68],
        ]
      : [];
  if (section === 'wake')
    return bar === 3
      ? [[0.015, 30, 2.95, 87]]
      : [
          [0, key, 2.43, 89],
          [3.51, key + 7, 0.29, 71],
        ];
  if (section === 'break')
    return bar === 3
      ? [
          [0.03, key, 1.39, 75],
          [3.52, key, 0.28, 88],
        ]
      : [[0.025, key, 2.58, 66]];
  if (hook(section))
    return [
      [0.012, key, 0.74, 115],
      [0.87, key, 0.2, 80],
      [1.54, key + 12, 0.39, 94],
      [2.02, key, 0.7, 113],
      [2.81, key + 7, 0.24, 84],
      [3.51, bar % 2 ? key + 12 : key + 7, 0.38, 99],
    ];
  return [
    [0.03, key, 1.47, 96],
    [1.8, key + 7, 0.36, 71],
    [2.53, key, 0.82, 89],
    [3.59, key + 12, 0.3, 81],
  ];
}

function atmosphere(section: Section, chord: Chord, bar: number, upper: boolean): Note[] {
  const strings = voicings[chord];
  if (upper) {
    if (section !== 'break' && section !== 'return' && !(section === 'wake' && bar < 2)) return [];
    const top = {
      fSharpMinor7: 69,
      dSus2: 69,
      aAdd9: 73,
      eMajor: 71,
      bMinor9: 66,
      cSharpMajor: 68,
    }[chord];
    return [[0.09, top, 3.46, section === 'break' ? 66 : 82]];
  }
  if (
    (section === 'signal' && bar < 2) ||
    (section === 'verse' && bar % 4 < 2) ||
    (section === 'wake' && bar > 1)
  )
    return [];
  return chordAt([strings[2], strings[3]], 0.11, 3.52, section === 'break' ? 58 : 80, 0.054);
}

type MelodicPart = (section: Section, chord: Chord, bar: number) => Note[];
function melodicClips(play: MelodicPart) {
  const clips: Record<string, StudioClip> = {};
  for (const section of chart) {
    const notes = section.chords.flatMap((chord, bar) =>
      play(section.id, chord, bar).map(
        ([offset, pitch, length, velocity]): Note => [bar * 4 + offset, pitch, length, velocity],
      ),
    );
    if (notes.length) clips[section.id] = phrase(section.chords.length as Bars, notes);
  }
  return clips;
}

function drums(section: Chart, kickOnly: boolean): StudioClip | undefined {
  const hits: DrumHit[] = [];
  for (let bar = 0; bar < section.chords.length; bar++) {
    const id = section.id,
      begin = 4 * bar;
    const hit = (offset: number, note: number, velocity: number) => {
      if ((note === 36) === kickOnly) hits.push({ beat: begin + offset, note, velocity });
    };
    if (id === 'signal') {
      if (bar === 3) {
        hit(2.76, 45, 73);
        hit(3.25, 47, 78);
        hit(3.77, 50, 93);
      }
      continue;
    }
    if (id === 'wake' && bar >= 2) continue;
    if (id === 'break') {
      hit(0.005, 36, 88);
      if (bar < 3) {
        hit(2.029, 37, 69);
        hit(3.539, 44, 57);
      } else {
        hit(2.03, 38, 77);
        hit(2.781, 45, 83);
        hit(3.04, 47, 90);
        hit(3.55, 50, 98);
      }
      continue;
    }
    const big = hook(id);
    const kickTimes = big
      ? bar % 2
        ? [0, 0.75, 2, 2.75, 3.5]
        : [0, 1.5, 2, 3.25]
      : bar % 2
        ? [0, 1.75, 2.51, 3.53]
        : [0, 1.51, 2.76];
    kickTimes.forEach((at, i) =>
      hit(at + 0.004 * (i % 2), 36, i === 0 || at === 2 ? (big ? 119 : 108) : big ? 102 : 87),
    );
    // Verse leaves the first backbeat open. The chorus switches to a full backbeat.
    for (const at of big || id === 'lift' ? [1, 3] : [2])
      hit(at + 0.024, big ? 40 : 38, big ? 117 : 99);
    hit(1.782, 38, big ? 43 : 35);
    for (let step = 0; step < 8; step++) {
      const upbeat = step % 2 === 1;
      const cymbal =
        big && bar % 4 === 0 && step === 0
          ? 49
          : id === 'return' && !upbeat
            ? 51
            : big && step === 7
              ? 46
              : 42;
      hit(
        step * 0.5 + (upbeat ? 0.027 : 0.008),
        cymbal,
        upbeat ? 54 + (bar % 3) * 4 : big ? 86 : 73,
      );
    }
    if ((id === 'lift' && bar === 3) || (big && bar === 7)) {
      hit(2.79, 47, 76);
      hit(3.28, 45, 87);
      hit(3.525, 43, 94);
      hit(3.79, 41, 108);
    }
  }
  if (hits.length)
    return {
      kind: 'drums',
      beats: 4 * section.chords.length,
      hits: hits.sort((a, b) => a.beat - b.beat),
    };
}

function kitClips(kickOnly: boolean) {
  const clips: Record<string, StudioClip> = {};
  for (const section of chart) {
    const clip = drums(section, kickOnly);
    if (clip) clips[section.id] = clip;
  }
  return clips;
}

function program(name: string) {
  const result = FACTORY_PRESETS.find((p) => p.name === name);
  if (!result) throw Error('The Borrowed Daylight session requires ' + name + '.');
  return result;
}

export function borrowedDaylight(): StudioState {
  const steel = FACTORY_PRESETS.find((p) => p.id === 'factory-recorded-steel-session');
  if (!steel) throw Error('The Session Steel instrument is missing.');
  const kit = program('Subduction');
  function track(
    id: string,
    name: string,
    patch: Patch,
    clips: Record<string, StudioClip>,
    gain: number,
    pan: number,
    group: string,
    room: number,
    kind: StudioTrack['kind'] = 'synth',
  ): StudioTrack {
    return {
      id,
      name,
      kind,
      patch: structuredClone(patch),
      clips,
      gain,
      pan,
      mute: false,
      solo: false,
      route: { ...directRoute, group, room },
    };
  }
  const pickedTrack = track(
    'bd-pick',
    'Steel • picked theme',
    steel,
    melodicClips(picked),
    0.97,
    -0.08,
    'guitars',
    0.09,
  );
  const left = track(
    'bd-fifth',
    'Steel • low fifths',
    { ...steel, drive: 0.32, release: 0.095, cutoff: 3900 },
    melodicClips((s, c, b) => strummed(s, c, b, false)),
    0.72,
    -0.64,
    'guitars',
    0.055,
  );
  const right = track(
    'bd-high',
    'Steel • open strings',
    { ...steel, drive: 0.11, release: 0.21, cutoff: 7100 },
    melodicClips((s, c, b) => strummed(s, c, b, true)),
    0.66,
    0.69,
    'guitars',
    0.1,
  );
  left.devices = { ...neutralChannel, low: -3, midHz: 310, mid: -2, high: -1 };
  right.devices = { ...neutralChannel, low: -4, midHz: 1100, mid: 1.3, high: -1.5 };
  const electric = track(
    'bd-bass',
    'Pickup bass',
    program('Fingerboard'),
    melodicClips(bass),
    0.92,
    0,
    'bed',
    0,
  );
  const low = track(
    'bd-air',
    'Night air',
    program('Velvet Oo'),
    melodicClips((s, c, b) => atmosphere(s, c, b, false)),
    0.39,
    -0.25,
    'bed',
    0.16,
  );
  const high = track(
    'bd-viola',
    'Bowed answer',
    program('Bowed Mercury'),
    melodicClips((s, c, b) => atmosphere(s, c, b, true)),
    0.37,
    0.32,
    'bed',
    0.16,
  );
  const kick = track('bd-kick', 'Ground kick', kit, kitClips(true), 0.69, 0, 'pulse', 0, 'drums');
  const backbeat = track(
    'bd-kit',
    'Room kit',
    kit,
    kitClips(false),
    0.67,
    -0.035,
    'kit',
    0.09,
    'drums',
  );
  return {
    assets: [],
    masterGain: 0.76,
    conductor: { tempo: [{ beat: 0, bpm }], meter: [] },
    scenes: chart.map(({ id, name, chords }) => ({ id, name, bars: chords.length as Bars })),
    arrangement: chart.map(({ id }) => ({ id: 'daylight-' + id, sceneId: id, repeats: 1 })),
    tracks: [pickedTrack, left, right, electric, low, high, kick, backbeat],
    routing: {
      ...defaultRouting,
      roomGain: 0.44,
      groups: [
        { id: 'pulse', name: 'Kick', gain: 1, mute: false },
        { id: 'kit', name: 'Kit', gain: 1, mute: false },
        { id: 'guitars', name: 'Steel guitars', gain: 1, mute: false },
        {
          id: 'bed',
          name: 'Bass & air',
          gain: 1,
          mute: false,
          duck: { key: 'pulse', threshold: -26, ratio: 2, attack: 9, release: 135 },
        },
      ],
    },
    automation: [
      {
        target: 'gain',
        trackId: 'bd-pick',
        points: [
          { beat: 0, value: 0.97, curve: 'hold' },
          { beat: 16, value: 0.73, curve: 'hold' },
          { beat: 48, value: 0.77, curve: 'linear' },
          { beat: 64, value: 0.98, curve: 'hold' },
          { beat: 96, value: 0.86, curve: 'linear' },
          { beat: 112, value: 1, curve: 'hold' },
          { beat: 144, value: 0.94, curve: 'hold' },
        ],
      },
      {
        target: 'gain',
        trackId: 'bd-air',
        points: [
          { beat: 0, value: 0.2, curve: 'linear' },
          { beat: 48, value: 0.3, curve: 'linear' },
          { beat: 64, value: 0.44, curve: 'hold' },
          { beat: 96, value: 0.27, curve: 'linear' },
          { beat: 112, value: 0.48, curve: 'hold' },
          { beat: 144, value: 0.28, curve: 'linear' },
          { beat: 152, value: 0.14, curve: 'hold' },
        ],
      },
    ],
  };
}
