import { neutralChannel } from '../channelSettings';
import { program, session, strike, type Hit, type Note, type Part, type Section } from './score';

// Drop-D guitar shapes. Each entry is [concert bass pitch, strings low to high].
// The major A is deliberately saved for the two turnarounds into the D-minor riff.
// prettier-ignore
const harmony = {
  d: [38, [50, 57, 62, 65, 69]], bb: [34, [46, 53, 58, 62, 65]],
  f: [41, [41, 53, 57, 60, 65]], c: [36, [48, 55, 60, 64, 67]],
  g: [31, [43, 50, 55, 58, 65]], a: [33, [45, 52, 57, 61, 64]],
  e: [40, [48, 55, 60, 64, 67]], df: [41, [50, 57, 62, 65, 69]],
} as const;
type Chord = keyof typeof harmony;
// prettier-ignore
const chart: Section<Chord>[] = [
  { id: 'platform', name: 'Platform lights', chords: ['d', 'bb', 'f', 'a'] },
  { id: 'verse', name: 'Under the wire', chords: ['d', 'd', 'bb', 'c', 'd', 'df', 'g', 'a'] },
  { id: 'answer', name: 'Across the valley', chords: ['d', 'c', 'bb', 'df', 'g', 'bb', 'c', 'a'] },
  { id: 'climb', name: 'Switchback', chords: ['g', 'bb', 'c', 'a'] },
  { id: 'hook', name: 'Last train', chords: ['bb', 'f', 'c', 'd', 'bb', 'df', 'g', 'a'] },
  { id: 'night', name: 'Night shift', chords: ['d', 'c', 'g', 'bb', 'd', 'e', 'bb', 'a'] },
  { id: 'crossing', name: 'Level crossing', chords: ['g', 'df', 'bb', 'c'] },
  { id: 'cut', name: 'Dead air', chords: ['bb', 'g', 'd', 'a'] },
  { id: 'return', name: 'Last train home', chords: ['bb', 'f', 'c', 'd', 'bb', 'df', 'g', 'c'] },
  { id: 'high', name: 'City in the glass', chords: ['f', 'c', 'd', 'bb', 'f', 'e', 'g', 'a'] },
  { id: 'brakes', name: 'Brake lights', chords: ['d', 'bb', 'f', 'c'] },
  { id: 'home', name: 'Empty platform', chords: ['bb', 'g', 'a', 'd'] },
];
const chorus = (id: string) => id === 'hook' || id === 'return' || id === 'high';
const climb = (id: string) => id === 'climb' || id === 'crossing';

// The little A–D–F figure from the pickup becomes the first line of the refrain.
// The second half starts one eighth later and answers by falling to the dominant.
// prettier-ignore
const refrain: Note[][] = [
  [[0.04,69,0.69,105],[0.98,74,0.39,96],[1.55,77,1.49,113],[3.45,76,0.38,85]],
  [[0.03,72,2.53,104],[3.07,69,0.39,88],[3.59,72,0.34,92]],
  [[0.08,74,0.62,107],[1.02,72,0.31,89],[1.55,67,1.32,102]],
  [[0.51,69,1.34,100],[2.58,65,0.66,88],[3.53,67,0.34,86]],
  [[0.51,69,0.36,99],[1.04,74,0.34,99],[1.53,77,1.05,110],[3.02,81,0.67,106]],
  [[0.05,79,0.74,104],[1.07,77,1.35,105],[3.04,72,0.59,89]],
  [[0.05,74,1.29,107],[1.8,70,0.71,96],[3.02,67,0.54,89]],
  [[0.06,69,1.3,100],[1.8,67,0.38,87],[2.28,64,0.37,94],[2.82,61,0.72,96]],
];
// prettier-ignore
const verseLine: Note[][] = [
  [[0.56,65,0.72,87],[1.55,69,0.42,94],[2.09,67,0.8,91]],
  [[0.14,65,1.16,85],[2.53,62,0.72,91]],
  [[0.56,65,0.66,86],[1.55,69,0.38,93],[2.06,70,0.86,98],[3.53,69,0.34,76]],
  [[0.06,67,1.89,90]],
  [[0.54,65,0.67,86],[1.54,69,0.39,93],[2.03,72,1.22,99]],
  [[0.06,69,1.35,93],[2.55,65,0.59,84]],
  [[0.17,67,0.71,90],[1.55,70,1.09,96],[3.37,69,0.36,79]],
  [[0.06,64,1.21,91],[2.55,61,0.72,86]],
];
// prettier-ignore
const opening: Note[][] = [
  [[0.04,50,0.64,92],[0.79,57,0.45,83],[1.56,62,0.51,100],[2.29,65,1.31,105]],
  [[0.05,65,1.13,88],[1.56,62,0.57,91],[2.53,58,0.67,94]],
  [[0.04,53,0.68,90],[0.79,60,0.44,80],[1.56,65,0.51,98],[2.29,69,1.09,105]],
  [[0.04,64,1.18,91],[1.56,61,0.49,89],[2.55,57,0.53,85],[3.51,60,0.19,73],[3.77,61,0.17,89]],
];

const guitar: Part<Chord> = (s, bar, chord) => {
  const { id } = s;
  const strings = harmony[chord][1];
  if (id === 'platform' || id === 'brakes')
    return opening[bar].map(([t, n, d, v]) => [t, n + (id === 'brakes' ? 12 : 0), d, v]);
  if (id === 'cut')
    return bar < 2
      ? []
      : [
          [0.04, strings[1], 1.62, 76],
          [2.84, strings[3], 0.89, 86],
        ];
  if (id === 'home')
    return bar === 3
      ? strike(strings, 0.03, 3.36, 95, 0.043)
      : [
          [0.04, strings[0], 1.17, 79],
          [1.29, strings[2], 0.87, 83],
          [2.59, strings[3], 0.63, 80],
        ];
  if (chorus(id)) {
    const down = strings.slice(0, 4);
    const up = strings.slice(2).reverse();
    if (bar === 7)
      return [
        ...strike(down, 0.02, 1.21, 102, 0.026),
        ...strike(up, 1.54, 0.36, 86),
        ...strike(down, 2.29, 0.49, 99),
      ];
    return [
      ...strike(down, 0.014, 0.93, 104, 0.026),
      ...strike(up, 1.52, 0.35, 91),
      ...strike(down, 2.03, 0.66, 98, 0.022),
      ...strike(up, bar % 2 ? 3.04 : 3.51, 0.36, 87),
    ];
  }
  if (climb(id))
    return [
      ...strike(strings.slice(0, 3), 0.02, 0.88, 89 + bar * 2),
      ...strike(strings.slice(2), 1.55, 0.66, 84 + bar * 2),
      ...strike(strings.slice(1, 4), 2.54, 0.57, 92 + bar * 2),
      ...(bar < 3 ? [] : strike(strings.slice(2), 3.51, 0.22, 96)),
    ];
  const accents =
    id === 'night'
      ? [0.29, 1.04, 2.52, 3.28]
      : id === 'answer'
        ? [0.03, 1.52, 2.53, 3.78]
        : [0.04, 0.77, 1.54, 2.8];
  return accents.map((t, i) => [
    t,
    strings[[0, 1, 3, bar % 2 ? 2 : 1][i]],
    i === 2 ? 0.72 : 0.28,
    [85, 68, 89, 74][i] + (bar % 4 === 3 ? 3 : 0),
  ]);
};
const lead: Part<Chord> = (s, bar) => {
  if (s.id === 'verse') return bar < 2 ? [] : verseLine[bar];
  if (s.id === 'answer') return verseLine[(bar + 4) % 8].map(([t, n, d, v]) => [t, n, d, v + 3]);
  if (s.id === 'night') return bar % 2 ? verseLine[bar].map(([t, n, d, v]) => [t, n - 12, d, v - 4]) : [];
  if (s.id === 'hook' || s.id === 'return')
    return s.id === 'return' && bar === 7
      ? [
          [0.05, 72, 1.25, 104],
          [1.8, 74, 0.59, 99],
          [2.56, 76, 0.82, 107],
        ]
      : refrain[bar];
  if (s.id === 'high') {
    const lines: Note[][] = [
      [
        [0.05, 77, 1.45, 108],
        [1.79, 81, 1.25, 111],
        [3.52, 79, 0.32, 93],
      ],
      [[0.07, 76, 2.61, 105]],
      [
        [0.08, 77, 0.85, 105],
        [1.55, 74, 1.33, 101],
      ],
      [
        [0.51, 70, 0.73, 95],
        [1.56, 74, 1.7, 103],
      ],
      [
        [0.05, 77, 1.43, 108],
        [1.78, 81, 1.35, 114],
      ],
      [
        [0.05, 79, 1.12, 107],
        [1.53, 76, 1.21, 99],
      ],
      [
        [0.07, 74, 0.92, 101],
        [1.55, 70, 0.68, 97],
        [2.55, 67, 0.78, 92],
      ],
      refrain[7],
    ];
    return lines[bar];
  }
  if (climb(s.id)) {
    const lines: Note[][] = [
      [
        [0.56, 67, 0.7, 92],
        [1.55, 70, 1.63, 94],
      ],
      [
        [0.55, 70, 0.75, 94],
        [1.55, 74, 1.56, 100],
      ],
      [
        [0.56, 72, 0.69, 97],
        [1.55, 76, 1.5, 105],
      ],
      [
        [0.05, 76, 1.11, 103],
        [1.55, 73, 0.65, 97],
        [2.54, 69, 0.72, 101],
      ],
    ];
    return lines[bar];
  }
  return [];
};
const bass: Part<Chord> = (s, bar, chord) => {
  const root = harmony[chord][0];
  const next = harmony[s.chords[bar + 1] ?? chord][0];
  const approach = next + (next >= root ? -1 : 1);
  if (s.id === 'platform')
    return bar < 2
      ? []
      : [
          [0.03, root, 1.64, 83],
          [2.57, root + 7, 0.63, 78],
        ];
  if (s.id === 'cut')
    return bar === 3
      ? [
          [2.83, 45, 0.51, 76],
          [3.54, 49, 0.28, 82],
        ]
      : [];
  if (s.id === 'home')
    return bar === 3
      ? [[0.01, 38, 2.85, 100]]
      : [
          [0.02, root, 1.32, 90],
          [2.56, root + 7, 0.64, 79],
        ];
  if (s.id === 'brakes')
    return [
      [0.02, root, 0.86, 94],
      [1.55, root + 12, 0.34, 88],
      [2.29, root + 7, 0.89, 94],
    ];
  if (chorus(s.id) || climb(s.id)) {
    const n: Note[] = [
      [0.012, root, 0.72, 106],
      [0.98, root, 0.41, 89],
      [1.55, root + 12, 0.38, 99],
      [2.03, root, 0.74, 104],
    ];
    n.push(bar % 2 === 0 ? [3.04, root + 7, 0.71, 93] : [3.02, root + 7, 0.28, 89]);
    if (bar % 2) n.push([3.52, approach, 0.37, 92]);
    return n;
  }
  const n: Note[] = [
    [0.014, root, 1.05, 99],
    [1.52, root + 7, 0.37, 80],
    [2.29, root, 0.73, 94],
  ];
  if (bar % 2) n.push([3.55, approach, 0.33, 84]);
  else if (s.id === 'night') n.push([3.26, root + 12, 0.36, 87]);
  return n;
};
const piano: Part<Chord> = (s, bar, chord) => {
  const keys = harmony[chord][1].slice(2);
  if (s.id === 'cut' || s.id === 'home') {
    if (s.id === 'home' && bar === 3) return strike([50, 57, 65, 69, 74], 0.061, 3.58, 88, 0.032);
    return [
      ...strike(keys, 0.07, 1.8, 82, 0.038),
      [2.58, keys[0] + 12, 0.64, 81],
      [3.57, keys[1] + 12, 0.31, 69],
    ];
  }
  if (s.id === 'night') return bar % 2 ? [] : verseLine[bar].map(([t, n, d, v]) => [t, n, d, v - 5]);
  if (s.id === 'answer') return bar % 2 ? strike(keys, 2.58, 1.01, 84) : [];
  if (s.id === 'high') return [...strike(keys, 0.06, 1.27, 96), ...strike(keys, 2.78, 0.78, 87)];
  if (chorus(s.id)) return bar % 2 ? strike(keys, 1.54, 1.29, 91) : strike(keys, 2.31, 1.34, 90);
  if (s.id === 'crossing') return strike(keys, 0.07, 2.45, 86);
  return [];
};
const wires: Part<Chord> = (s, bar, chord) => {
  const keys = harmony[chord][1];
  if (s.id === 'return')
    return bar % 2 === 0
      ? opening[(bar / 2) % 4].slice(1).map(([t, n, d, v]) => [t, n + 12, d * 0.83, v - 18])
      : [];
  if (s.id === 'high')
    return bar % 2
      ? [
          [0.04, keys[2] + 12, 1.34, 82],
          [2.52, keys[3] + 12, 0.84, 78],
        ]
      : [];
  if (s.id === 'cut' && bar < 2)
    return [
      [0.04, keys[3] + 12, 2.06, 70],
      [2.79, keys[2] + 12, 0.78, 73],
    ];
  return [];
};
function drums(s: Section<Chord>, bar: number): Hit[] {
  const id = s.id,
    big = chorus(id);
  if (id === 'cut')
    return bar === 3
      ? [
          [2.52, 37, 48],
          [3.03, 38, 60],
          [3.54, 38, 76],
          [3.78, 38, 88],
        ]
      : [];
  if (id === 'platform')
    return bar === 3
      ? [
          [2.53, 44, 52],
          [3.04, 38, 63],
          [3.55, 48, 78],
          [3.79, 43, 88],
        ]
      : [];
  if (id === 'home')
    return bar === 3
      ? [
          [0.01, 36, 99],
          [0.028, 49, 66],
        ]
      : [
          [0.01, 36, 85],
          [2.04, 37, 73],
          [3.53, 44, 50],
        ];
  if (id === 'brakes')
    return [
      [0.01, 36, 105],
      [0.03, bar === 0 ? 49 : 42, 74],
      [1.56, 36, 91],
      [2.04, 38, 106],
      [3.53, 46, 61],
    ];
  const hits: Hit[] = [
    [0.008, 36, 110],
    [big || climb(id) ? 1.031 : 1.047, 38, big ? 117 : 98],
    [3.04, 38, big ? 112 : 102],
  ];
  const kicks = big
    ? bar % 2
      ? [1.51, 2.01, 2.76, 3.51]
      : [0.77, 2.01, 2.53]
    : id === 'night'
      ? [1.77, 2.54]
      : bar % 2
        ? [1.77, 2.52]
        : [2.02, 3.53];
  kicks.forEach((t, i) => hits.push([t, 36, i === 1 ? 104 : 90]));
  for (let i = 0; i < 8; i++) {
    const off = i % 2 === 1;
    const hat = id === 'high' ? 51 : i === 7 && bar % 2 ? 46 : 42;
    hits.push([i * 0.5 + (off ? 0.026 : 0.012), hat, (off ? 50 : 74) + (bar % 2 ? 3 : 0) + (big ? 8 : 0)]);
  }
  if ((big || id === 'crossing') && bar === 0) hits.push([0.023, 49, 82]);
  if (bar % 2 === 0 && !big) hits.push([2.79, 38, 42]);
  if (bar === s.chords.length - 1 || ((big || id === 'night') && bar === 3)) {
    // Pull the hat back during the descending two-handed tom fill.
    const fill: Hit[] =
      bar % 4 === 3
        ? [
            [2.76, 38, 71],
            [3.04, 48, 89],
            [3.32, 48, 82],
            [3.56, 43, 94],
            [3.79, 43, 103],
          ]
        : [
            [3.04, 38, 89],
            [3.35, 48, 87],
            [3.68, 43, 99],
          ];
    return hits.filter(([t, n]) => t < 2.7 || n === 36).concat(fill);
  }
  return hits;
}
export function lastTrain() {
  const { studio, notes, drums: kit } = session(chart, 143, 0.9);
  const steel = notes('lt-steel', 'Platform guitar', program('steel-session'), 0.87, -0.29, 0.1, guitar);
  steel.midiProgram = { program: 25 };
  steel.devices = {
    ...neutralChannel,
    low: -2.6,
    midHz: 290,
    mid: -1.8,
    high: 0.8,
    compressor: true,
    threshold: -16.5,
    ratio: 4,
    attack: 3,
    release: 92,
    makeup: -4.5,
  };
  // Bring the exposed fingerboard closer, then tuck it below the refrain.
  studio.automation = [
    {
      trackId: steel.id,
      target: 'gain',
      points: [
        { beat: 0, value: 0.98, curve: 'hold' },
        { beat: 16, value: 0.87, curve: 'hold' },
        { beat: 96, value: 0.82, curve: 'hold' },
        { beat: 128, value: 0.87, curve: 'hold' },
        { beat: 192, value: 0.82, curve: 'hold' },
        { beat: 256, value: 0.96, curve: 'hold' },
      ],
    },
  ];
  const voice = program('Copper Wire');
  Object.assign(voice, {
    glide: 0.035,
    cutoff: 1980,
    resonance: 1.5,
    delay: 0.115,
    feedback: 0.22,
    reverb: 0.12,
    lfoDepth: 0.016,
  });
  notes('lt-lead', 'Signal lead', voice, 0.9, 0.045, 0.11, lead).midiProgram = { program: 81 };
  notes('lt-bass', 'Pocket bass', program('pocket-bass'), 1, 0, 0.02, bass).midiProgram = { program: 32 };
  notes('lt-piano', 'Room upright', program('room-upright'), 0.78, 0.29, 0.12, piano).midiProgram = {
    program: 0,
  };
  notes('lt-wire', 'Guitar reply', program('steel-session'), 0.73, 0.48, 0.18, wires).midiProgram = {
    program: 25,
  };
  kit('lt-kit', 'Platform kit', 0.79, -0.02, 0.08, drums);
  return studio;
}
