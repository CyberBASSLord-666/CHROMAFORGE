import { neutralChannel } from '../channelSettings';
import { program, session, strike, type Hit, type Note, type Part, type Section } from './score';

// Bass and upper voicings are scored separately. Keeping a common B-flat or G
// through a change lets the bass walk while the piano hardly moves.
// prettier-ignore
const harmony = {
  eb:[39,[55,58,62,67]], cm:[36,[55,58,63,67]], ab:[32,[55,60,63,70]],
  bb:[34,[53,58,62,65]], fm:[41,[55,60,63,68]], gm:[43,[53,58,62,67]],
  bbD:[38,[53,58,62,65]], ebG:[31,[55,58,63,67]], abC:[36,[55,60,63,68]],
  g:[43,[53,59,62,68]], db:[37,[53,56,61,65]],
} as const;
type Chord = keyof typeof harmony;
// prettier-ignore
const chart:Section<Chord>[]=[
  {id:'postcard',name:'Postcard for one',chords:['eb','bbD','cm','ab']},
  {id:'street',name:'The slow street',chords:['eb','bbD','cm','ab','fm','ebG','ab','bb']},
  {id:'stairs',name:'Four flights up',chords:['cm','bb','ab','g']},
  {id:'horizon',name:'The long way back',chords:['ab','eb','bb','cm','fm','ebG','ab','bb']},
  {id:'wake',name:'Wake behind us',chords:['cm','abC','db','bb']},
  {id:'room',name:'A room with the light off',chords:['cm','ebG','fm','g']},
  {id:'distance',name:'The distance opens',chords:['cm','gm','ab','ebG','fm','ab','bb','bbD']},
  {id:'homeward',name:'All the windows',chords:['ab','eb','bb','cm','fm','ebG','ab','bb']},
  {id:'echo',name:'The last hill',chords:['cm','bbD','eb','ab']},
  {id:'door',name:'At the door',chords:['fm','bb','eb','eb']},
];
const triplet = 1 / 3;
const full = (id: string) => id === 'horizon' || id === 'homeward';

// The breath before the fourth and fifth notes is the recurring lift. Phrases
// have a written ending each time, with a high G replacing the first cadence.
// prettier-ignore
const theme:Note[][]=[
  [[0.09,67,0.85,98],[1.37,70,0.47,91],[2.02,75,1.4,106]],
  [[0.72,74,0.7,95],[1.72,70,1.65,98]],
  [[0.06,65,0.89,95],[1.36,70,0.46,92],[2.04,74,1.28,104],[3.72,72,0.22,77]],
  [[0.05,67,2.3,99],[3.37,70,0.46,84]],
  [[0.11,68,0.82,98],[1.38,72,0.45,94],[2.03,77,1.41,107]],
  [[0.72,75,0.69,99],[1.7,70,1.69,96]],
  [[0.06,72,1.18,99],[1.69,70,0.64,92],[2.74,67,0.63,86]],
  [[0.08,65,1.58,95],[2.7,62,0.65,89]],
];
// prettier-ignore
const waiting:Note[][]=[
  [[0.07,67,0.99,87],[1.72,70,1.32,92]],[[0.72,65,0.72,85],[1.72,62,1.39,89]],
  [[0.04,63,1.21,88],[1.72,67,1.48,93]],[[0.72,68,1.21,89],[2.72,67,0.61,81]],
  [[0.07,65,0.96,88],[1.71,68,1.42,93]],[[0.72,67,0.7,86],[1.74,63,1.3,91]],
  [[0.08,63,0.88,86],[1.37,67,0.44,86],[2.03,70,1.4,94]],[[0.72,65,1.51,87]],
];
const piano: Part<Chord> = (s, bar, chord) => {
  const [root, keys] = harmony[chord];
  if (s.id === 'postcard') {
    const high = theme[bar].map(([t, n, d, v]): Note => [t + 0.018, n, d, v - 9]);
    return [...strike([root + 12, keys[0]], 0.018, 2.08, 75, 0.047), ...high];
  }
  if (s.id === 'room') {
    const question: Note[][] = [
      [
        [0.12, 67, 1.49, 77],
        [2.76, 70, 0.81, 74],
      ],
      [
        [0.41, 67, 0.91, 79],
        [1.82, 63, 1.36, 76],
      ],
      [
        [0.14, 65, 1.4, 81],
        [2.43, 68, 0.93, 83],
      ],
      [
        [0.06, 67, 1.21, 83],
        [2.4, 65, 0.58, 80],
        [3.43, 62, 0.43, 76],
      ],
    ];
    return [...strike([root + 12, keys[0]], 0.033, 2.63, 64, 0.054), ...question[bar]];
  }
  if (s.id === 'door') {
    if (bar === 2) return [...strike([39, 51, 55, 58, 63, 67], 0.036, 4.9, 87, 0.038), [2.74, 70, 1.01, 70]];
    if (bar === 3)
      return [
        [0.39, 67, 1.52, 76],
        [1.73, 63, 2.05, 84],
      ];
    return [
      ...strike([root + 12, keys[0], keys[1]], 0.03, 2.43, 79),
      ...theme[bar === 0 ? 6 : 7].map(([t, n, d, v]): Note => [t + 0.026, n, d, v - 9]),
    ];
  }
  if (s.id === 'echo')
    return [
      ...strike(keys.slice(0, 2), 0.08, 1.5, 80),
      ...waiting[(bar + 4) % 8].map(([t, n, d, v]): Note => [t, n + 12, d, v - 6]),
    ];
  if (s.id === 'street') {
    return [...strike(keys.slice(0, 2), 0.1, 1.35, 77), ...waiting[bar]];
  }
  if (s.id === 'distance' && bar < 4)
    return [
      ...strike(keys.slice(0, 3), 0.09, 1.61, 82),
      ...waiting[(bar + 4) % 8].map(([t, n, d, v]): Note => [t + 0.017, n + 12, d * 0.84, v - 4]),
    ];
  if (full(s.id)) {
    const stops = bar % 2 ? [0.7, 2.71] : [0.055, 1.69, 3.36];
    return stops
      .map((t, i) => strike(keys.slice(i === 0 ? 0 : 1), t, i === 0 ? 0.9 : 0.45, i === 0 ? 92 : 78, 0.014))
      .flat();
  }
  return [
    ...strike(keys.slice(0, 3), 0.07, 1.27, 84),
    [1.72, keys[3], 0.68, 83],
    [2.7, keys[1] + 12, 0.57, 89],
  ];
};
const bow: Part<Chord> = (s, bar, chord) => {
  if (full(s.id)) {
    const notes = theme[bar];
    if (s.id === 'homeward' && bar === 5)
      return [
        [0.36, 79, 1.12, 107],
        [1.76, 75, 1.54, 105],
      ];
    if (s.id === 'homeward' && bar === 7)
      return [
        [0.07, 74, 1.19, 103],
        [1.74, 72, 0.55, 97],
        [2.71, 70, 0.85, 93],
      ];
    return notes;
  }
  if (s.id === 'stairs') {
    const rise: Note[][] = [
      [
        [0.09, 63, 2.36, 86],
        [3.37, 65, 0.44, 82],
      ],
      [
        [0.08, 65, 2.26, 90],
        [3.35, 67, 0.45, 87],
      ],
      [
        [0.07, 68, 2.29, 96],
        [3.35, 70, 0.45, 91],
      ],
      [
        [0.07, 71, 1.18, 97],
        [1.71, 74, 1.26, 101],
      ],
    ];
    return rise[bar];
  }
  if (s.id === 'wake')
    return [
      [0.08, harmony[chord][1][3] + 12, 2.18, 90],
      [2.75, harmony[chord][1][2] + 12, 0.91, 87],
    ];
  if (s.id === 'room') return bar === 3 ? [[2.72, 59, 1.11, 73]] : [];
  if (s.id === 'distance') {
    const lines: Note[][] = [
      [[0.1, 55, 2.76, 83]],
      [[0.73, 58, 2.65, 86]],
      [
        [0.11, 60, 1.45, 85],
        [1.73, 63, 1.62, 88],
      ],
      [[0.08, 62, 2.59, 86]],
      [
        [0.1, 65, 1.14, 92],
        [1.71, 68, 1.47, 95],
      ],
      [
        [0.08, 67, 1.22, 95],
        [1.71, 72, 1.39, 99],
      ],
      [
        [0.07, 70, 0.97, 97],
        [1.37, 74, 0.48, 99],
        [2.04, 77, 1.42, 107],
      ],
      [
        [0.44, 74, 1.17, 100],
        [1.76, 70, 1.39, 98],
      ],
    ];
    return lines[bar];
  }
  if (s.id === 'street' && bar % 2 === 1) return [[2.1, harmony[chord][1][2], 1.65, 77 + bar]];
  if (s.id === 'echo') return theme[bar].map(([t, n, d, v]) => [t, n - 12, d, v - 10]);
  if (s.id === 'door' && bar < 2) return [[0.08, [60, 58][bar], 2.53, 76]];
  return [];
};
const bass: Part<Chord> = (s, bar, chord) => {
  const [root] = harmony[chord];
  if (s.id === 'postcard' || s.id === 'room') return [];
  if (s.id === 'door') return bar < 3 ? [[0.03, root, 1.76, 78 - bar * 4]] : [];
  if (s.id === 'street' && bar < 2) return [];
  const next = harmony[s.chords[bar + 1] ?? chord][0];
  const up = next > root;
  if (full(s.id))
    return [
      [0.012, root, 0.84, 105],
      [1.37, root + 7, 0.39, 86],
      [2.032, root, 0.62, 99],
      ...(bar % 2
        ? ([
            [2.74, root + 12, 0.36, 89],
            [3.43, next + (up ? -1 : 1), 0.4, 93],
          ] as Note[])
        : ([[3.036, root + 7, 0.61, 85]] as Note[])),
    ];
  if (s.id === 'wake')
    return [
      [0.02, root, 0.72, 96],
      [1.72, root + 12, 0.39, 88],
      [2.72, root + 7, 0.62, 92],
    ];
  if (s.id === 'distance' && bar < 4)
    return [
      [0.03, root, 1.56, 88],
      [2.73, root + 7, 0.63, 79],
    ];
  return [
    [0.02, root, 1.47, 93],
    [2.08, root + 7, 0.69, 82],
    ...(bar % 2 ? ([[3.38, next + (up ? -1 : 1), 0.41, 86]] as Note[]) : []),
  ];
};
const stringBed: Part<Chord> = (s, bar, chord) => {
  const keys = harmony[chord][1];
  if (s.id === 'street') return bar < 4 ? [] : strike([keys[1], keys[3]], 0.15, 3.34, 71 + bar, 0.07);
  if (full(s.id))
    return strike(
      [keys[0], keys[2], keys[3]],
      0.06,
      bar === 7 ? 2.94 : 3.66,
      s.id === 'homeward' ? 91 : 85,
      0.04,
    );
  if ((s.id === 'distance' && bar >= 3) || s.id === 'stairs' || s.id === 'echo')
    return strike([keys[0], keys[2]], 0.12, 3.44, 76 + bar, 0.055);
  if (s.id === 'door' && bar === 2) return strike([55, 63], 0.12, 4.4, 73, 0.06);
  return [];
};
const saws: Part<Chord> = (s, bar, chord) => {
  const keys = harmony[chord][1].slice(1);
  if (!full(s.id) && s.id !== 'wake' && !(s.id === 'distance' && bar > 5)) return [];
  const stops =
    s.id === 'wake'
      ? [0.7, 2.72]
      : s.id === 'homeward' && bar % 2 === 0
        ? [0.69, 1.68, 2.69, 3.36]
        : [0.69, 1.69, 2.69, 3.69];
  return stops
    .filter((t) => bar !== 7 || t < 3)
    .flatMap((t, i) => strike(keys, t, i === 0 ? 0.34 : 0.24, i % 2 ? 77 : 87, 0.009));
};
function kit(s: Section<Chord>, bar: number): Hit[] {
  const id = s.id;
  if (id === 'postcard' || id === 'room' || id === 'door') return [];
  if (id === 'echo')
    return bar < 2
      ? [
          [0.02, 36, 92],
          [2.05, 37, 78],
          [3.7, 44, 53],
        ]
      : [];
  if (id === 'street' && bar < 2) return [];
  const wide = full(id),
    lift = id === 'stairs' || (id === 'distance' && bar >= 4);
  const hits: Hit[] = [[0.012, 36, wide ? 111 : 91]];
  if (wide) {
    for (const t of [1.015, 2.013, 3.02]) hits.push([t, 36, t < 2 ? 92 : 102]);
    hits.push([1.053, 38, 108], [3.048, 38, 113]);
  } else if (id === 'wake') {
    hits.push([1.72, 36, 88], [2.045, 40, 103], [3.39, 36, 83]);
  } else {
    hits.push([2.057, lift ? 38 : 37, lift ? 97 : 82]);
    if (bar % 2) hits.push([2.73, 36, 81]);
  }
  for (let i = 0; i < 4; i++) {
    const accent = i === 0 || i === 2;
    hits.push([i + 0.025, wide && id === 'homeward' ? 51 : 42, accent ? 66 : 48]);
    if (wide || lift || bar % 2 === 1)
      hits.push([i + 2 * triplet + 0.024, i === 3 && bar % 2 ? 46 : 42, wide ? 69 : 49]);
  }
  if (wide && bar === 0) hits.push([0.023, 49, 81]);
  if (s.chords.length - 1 === bar || (id === 'homeward' && bar === 3)) {
    return hits
      .filter(([t, p]) => t < 2.9 || p === 36)
      .concat([
        [3.02, 38, 79],
        [3.37, 48, 84],
        [3.71, 43, 97],
      ]);
  }
  if (wide && bar % 2) hits.push([2.38, 38, 39]);
  return hits;
}
export function longWay() {
  const { studio, notes, drums } = session(chart, 102, 1.43);
  const keys = notes('lw-piano', 'Postcard piano', program('room-upright'), 0.97, -0.17, 0.17, piano);
  keys.midiProgram = { program: 0 };
  keys.devices = { ...neutralChannel, low: -1.9, midHz: 230, mid: -1.6, high: 0.4 };
  const cello = program('Bowed Mercury');
  Object.assign(cello, {
    attack: 0.082,
    release: 0.31,
    detune: 4,
    cutoff: 1940,
    glide: 0.025,
    lfoDepth: 0.019,
    delay: 0.062,
    reverb: 0.19,
  });
  notes('lw-bow', 'Bowed theme', cello, 0.75, 0.065, 0.14, bow).midiProgram = { program: 41 };
  notes('lw-bass', 'Pocket bass', program('pocket-bass'), 0.98, -0.008, 0.024, bass).midiProgram = {
    program: 32,
  };
  const strings = program('Polar Drift');
  Object.assign(strings, {
    mode: 'poly',
    attack: 0.29,
    release: 0.54,
    osc1: 'sawtooth',
    osc2: 'triangle',
    tune2: 0,
    sub: 0,
    noise: 0.013,
    cutoff: 1360,
    resonance: 0.85,
    detune: 6,
    lfoDepth: 0.018,
    delay: 0,
    chorus: 0.21,
    reverb: 0.16,
  });
  notes('lw-strings', 'Chamber swell', strings, 0.47, -0.34, 0.17, stringBed).midiProgram = { program: 49 };
  const saw = program('Prism Current');
  Object.assign(saw, {
    mode: 'poly',
    osc1: 'sawtooth',
    osc2: 'sawtooth',
    tune1: 0,
    tune2: 0,
    detune: 11,
    sub: 0,
    noise: 0,
    attack: 0.019,
    decay: 0.21,
    sustain: 0.49,
    release: 0.16,
    cutoff: 1480,
    resonance: 1.3,
    filterAmount: 0.19,
    filterAttack: 0.01,
    filterDecay: 0.19,
    drive: 0.046,
    chorus: 0.21,
    delay: 0.055,
    reverb: 0.073,
    lfoDepth: 0.013,
  });
  notes('lw-saws', 'Window chords', saw, 0.6, 0.36, 0.095, saws).midiProgram = { program: 81 };
  drums('lw-kit', 'Room pulse', 0.75, -0.018, 0.08, kit);
  return studio;
}
