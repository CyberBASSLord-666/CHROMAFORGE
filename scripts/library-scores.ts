// Original scores for the bundled Studio song library. Timing is in quarter notes.
// Run scripts/generate-example-midi.ts to write the MIDI files and catalog together.
import { readFile, writeFile } from 'node:fs/promises';
import { Track, ascii, finishMidi, tickAt } from '../src/loop/smf';
import { readMidi } from '../src/composer/midiImport';

type Spec = [name: string, program: number | null, volume: number, pan: number];
type Note = [at: number, pitch: number, length: number, velocity: number];
type Message = { at: number; bytes: number[] };
type Section = {
  name: string;
  roots: number[];
  energy: number;
  tempo?: number;
  meter?: [number, number];
};
type Meta = { id: string; title: string; style: string; description: string; focus: string };
type Bar = {
  k: number;
  section: number;
  at: number;
  length: number;
  root: number;
  next: number;
  energy: number;
  last: boolean;
};
type Score = Meta & {
  bpm: number;
  meter: [number, number];
  parts: Spec[];
  sections: Section[];
  play: (b: Bar, a: Writer) => void;
};
type Writer = {
  note: (lane: number, at: number, pitch: number, length: number, vel: number) => void;
  chord: (
    lane: number,
    at: number,
    pitches: number[],
    length: number,
    vel: number,
    spread?: number,
  ) => void;
  cc: (lane: number, at: number, control: number, value: number) => void;
};
// Closely voiced harmonies and top-line inversions are written in each score.
// The sequencer below only handles track encoding, expression and section markers.
const major = [0, 4, 7, 11],
  minor = [0, 3, 7, 10],
  minor9 = [0, 3, 7, 10, 14],
  sus = [0, 5, 7, 10],
  sixth = [0, 4, 7, 9];
const chord = (root: number, intervals: number[]) => intervals.map((t) => root + t);
const noteCell = (a: Writer, lane: number, b: Bar, cell: Note[]) => {
  for (const [t, p, n, v] of cell) a.note(lane, b.at + t, p, n, v);
};
const drum = (a: Writer, b: Bar, at: number, key: number, v: number, length = 0.11) =>
  a.note(9, b.at + at, key, length, v);
const hats = (a: Writer, b: Bar, unit: number, vels: number[], swing = 0, openAt = -1) => {
  for (let i = 0; i < Math.round(b.length / unit); i++) {
    const pos = i * unit;
    drum(
      a,
      b,
      pos + (i % 2 ? swing : 0),
      i === openAt ? 46 : 42,
      vels[i % vels.length] + b.energy * 3,
      i === openAt ? 0.2 : 0.08,
    );
  }
};
const scores: Score[] = [
  {
    id: 'cathedral-relay',
    title: 'Cathedral Relay',
    style: 'Symphonic industrial rock',
    description:
      'A low choir answers bowed strings before a serrated saw bass and half-time kit take over.',
    focus: 'Solo the choir, then bring back the saw bass and the final string harmony.',
    bpm: 96,
    meter: [4, 4],
    parts: [
      ['Steel Saw Bass', 39, 90, 58],
      ['Bowed Voltage', 48, 81, 37],
      ['Relay Choir', 52, 78, 83],
      ['Iron Bridge', 30, 79, 76],
      ['Crown Lead', 81, 74, 65],
      ['Foundry Drums', null, 90, 64],
    ],
    sections: [
      { name: 'Nave', roots: [33, 29, 36, 31], energy: 0 },
      { name: 'Engines', roots: [33, 33, 29, 31, 33, 36, 29, 28], energy: 2, tempo: 132 },
      { name: 'Choir break', roots: [29, 31, 36, 28], energy: 1, tempo: 98 },
      { name: 'Signal return', roots: [33, 29, 28, 33], energy: 3, tempo: 108 },
    ],
    play(b, a) {
      const { at, root: r, section: s, k, energy: e, last } = b;
      const quality = r === 33 ? minor : r === 28 ? [0, 4, 7, 10] : major;
      const voicing = chord(r + 24, quality),
        p = voicing[2];
      if (k === 0) a.cc(2, at + 0.03, 1, [29, 48, 67, 42][s]);
      a.chord(1, at + 0.025, voicing.slice(0, 3), last ? 3.83 : 3.51, 49 + e * 5, 0.021);
      if (s !== 1 || k % 2 === 1)
        a.chord(
          2,
          at + (s === 0 ? 0.48 : 0.03),
          [voicing[1] + 12, voicing[3] + 12],
          s === 0 ? 3.21 : 3.64,
          53 + e * 4,
          0.042,
        );
      if (s === 0) {
        a.note(0, at, r, 2.7, 73);
        if (k > 1) drum(a, b, 0, 41, 61);
        return;
      }
      if (s === 2) {
        a.note(0, at, r, 2.83, 76);
        a.note(4, at + 2.03, p + 12, 1.43, 67);
        drum(a, b, 3.51, 45, 57);
        return;
      }
      const accents = [0, 0.5, 0.74, 1.5, 2, 2.49, 2.74, 3.51];
      accents.forEach((t, i) => {
        a.note(
          0,
          at + t,
          r + (i === 7 ? 12 : 0),
          i === 3 ? 0.38 : 0.18,
          [101, 77, 86, 93, 105, 77, 91, 83][i],
        );
        if (i % 2 === 0) a.chord(3, at + t + 0.012, [r + 12, r + 19], 0.24, 70 + i);
      });
      if (k % 2 === 1 || s === 3)
        noteCell(
          a,
          4,
          b,
          last
            ? [[0.06, r + 48, 2.97, 89]]
            : [
                [0.26, p + 12, 0.69, 82],
                [1.77, voicing[3] + 12, 0.4, 78],
                [2.5, voicing[1] + 12, 1.12, 94],
              ],
        );
      hats(a, b, 0.5, [76, 56, 72, 50], 0.008, 7);
      [0, 1.5, 2.75].forEach((t) => drum(a, b, t, 36, 97));
      drum(a, b, 2.02, 38, 103);
      if (k === 3)
        for (const [t, key] of [
          [3.23, 48],
          [3.5, 45],
          [3.75, 41],
        ])
          drum(a, b, t, key, 82);
    },
  },
  {
    id: 'halogen-run',
    title: 'Halogen Run',
    style: 'Liquid drum & bass',
    description:
      'A rolling two-step break carries electric piano, a long sub and a bright, displaced reed hook.',
    focus: 'Follow the displaced snare and the sub notes that anticipate the next chord.',
    bpm: 174,
    meter: [4, 4],
    parts: [
      ['Canopy Rhodes', 4, 88, 48],
      ['Tunnel Sub', 39, 88, 64],
      ['Halogen Reed', 66, 78, 78],
      ['Wake Strings', 50, 71, 84],
      ['Cut Break', null, 93, 64],
    ],
    sections: [
      { name: 'Headlights', roots: [38, 34, 41, 36], energy: 0 },
      { name: 'Running lights', roots: [38, 34, 41, 36, 38, 34, 36, 33], energy: 2 },
      { name: 'Slipstream', roots: [34, 36, 38, 38], energy: 1 },
      { name: 'Last exit', roots: [41, 36, 34, 38, 41, 36, 33, 38], energy: 3 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s } = b,
        v = chord(r + 24, r === 38 ? minor9 : sixth);
      a.chord(0, at + 0.031, v.slice(1), 1.37, 67, 0.016);
      a.chord(0, at + 2.76, v.slice(0, 3), 0.68, 58, 0.012);
      a.note(1, at + 0.015, r, s === 2 ? 3.57 : 1.42, 96);
      if (s !== 2) {
        a.note(1, at + 1.76, r + 7, 0.47, 73);
        a.note(1, at + 2.51, r + 12, 0.81, 80);
        a.note(1, at + 3.77, b.next, 0.19, 66);
      }
      if (s > 0 && s !== 2)
        noteCell(
          a,
          2,
          b,
          k % 2
            ? [
                [0.23, v[3], 0.45, 86],
                [1.02, v[2], 0.3, 74],
                [1.76, v[1], 0.8, 81],
                [3.24, v[2], 0.49, 88],
              ]
            : [
                [0.5, v[2], 0.33, 90],
                [1.27, v[3], 0.34, 76],
                [2.03, v[2] + 12, 0.63, 93],
                [3.5, v[2], 0.25, 68],
              ],
        );
      if (s === 2 || s === 3) a.chord(3, at + 0.025, [v[0] + 12, v[2] + 12], 3.55, 51, 0.036);
      if (s === 2) {
        drum(a, b, 1, 37, 64);
        drum(a, b, 3.52, 42, 60);
        return;
      }
      hats(a, b, 0.25, [62, 34, 53, 40, 70, 38, 54, 42], 0.013, k % 2 ? 14 : -1);
      for (const [t, v] of [
        [0, 102],
        [1.76, 82],
        [2.49, 97],
      ])
        drum(a, b, t, 36, v);
      drum(a, b, 1.02, 38, 98);
      drum(a, b, 3.01, 38, 105);
      drum(a, b, 2.76, 38, 42);
      if (k % 4 === 3) drum(a, b, 3.76, 40, 69);
    },
  },
  {
    id: 'low-orbit-hotel',
    title: 'Low Orbit Hotel',
    style: 'Trip-hop',
    description:
      'Dusty tines and a late backbeat leave room for a muted trumpet answering a descending bass.',
    focus: 'Listen to the space between the swung drums and the delayed trumpet entries.',
    bpm: 78,
    meter: [4, 4],
    parts: [
      ['Lobby Tines', 4, 87, 50],
      ['Velvet Bass', 33, 85, 63],
      ['Neon Trumpet', 59, 76, 78],
      ['Room Bell', 10, 66, 32],
      ['Tape Break', null, 88, 64],
    ],
    sections: [
      { name: 'Lobby', roots: [40, 36, 38, 35], energy: 0 },
      { name: 'Elevator', roots: [40, 36, 43, 35, 40, 36, 38, 35], energy: 2 },
      { name: 'Window seat', roots: [36, 38, 35, 40], energy: 1 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, r === 40 || r === 38 ? minor9 : major);
      a.chord(0, at + 0.035, [v[1], v[2], v[3], v[0] + 14], 1.57, 62, 0.032);
      if (!last) a.chord(0, at + 2.83, [v[2] - 12, v[1], v[3]], 0.63, 49, 0.032);
      a.note(1, at, r, 1.23, 82);
      a.note(1, at + 1.85, r + 7, 0.45, 64);
      a.note(1, at + 2.62, r + 3, 0.67, 71);
      if (k % 2 === 0 && s > 0)
        noteCell(a, 2, b, [
          [0.72, v[2], 0.53, 73],
          [1.68, v[3], 0.36, 62],
          [2.31, v[1], 1.26, 81],
        ]);
      if (k % 2 === 1) a.note(3, at + 2.69, v[3] + 12, 1.1, 58);
      if (last) {
        a.chord(0, at + 2, [v[0], v[2], v[1] + 12], 1.72, 61, 0.029);
        return;
      }
      hats(a, b, 0.5, [53, 34, 60, 41], 0.12);
      drum(a, b, 0, 36, 91);
      drum(a, b, 2.61, 36, 79);
      drum(a, b, 1.055, 37, 80);
      drum(a, b, 3.05, 38, 86);
      if (s === 1) drum(a, b, 3.77, 38, 41);
    },
  },
  {
    id: 'return-to-aster',
    title: 'Return to Aster',
    style: 'Uplifting trance',
    description:
      'A rising pluck hook opens into a long saw melody after a four-bar suspended breakdown.',
    focus: 'Compare the gated bass under the kick with the sustained breakdown voicing.',
    bpm: 138,
    meter: [4, 4],
    parts: [
      ['Aster Plucks', 98, 78, 41],
      ['Offbeat Bass', 38, 86, 64],
      ['Horizon Saw', 81, 78, 69],
      ['Aurora Pad', 89, 74, 82],
      ['Lift Kit', null, 88, 64],
    ],
    sections: [
      { name: 'Ascent', roots: [42, 38, 45, 40], energy: 0 },
      { name: 'Pulse', roots: [42, 38, 45, 40, 42, 38, 40, 37], energy: 1 },
      { name: 'Weightless', roots: [38, 40, 42, 37], energy: 0 },
      { name: 'Return', roots: [42, 38, 45, 40, 42, 38, 37, 42], energy: 3 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, r === 42 ? minor9 : major);
      const arp = [0, 2, 1, 3, 2, 1, 3, 2];
      if (s !== 2)
        for (let i = 0; i < 8; i++)
          a.note(
            0,
            at + i * 0.5,
            v[arp[i]] + (i === 6 ? 12 : 0),
            0.25,
            [76, 54, 70, 84, 64, 57, 88, 65][i],
          );
      a.chord(
        3,
        at + 0.02,
        v.slice(0, 4),
        s === 2 || last ? 3.82 : 3.47,
        48 + (s === 2 ? 13 : 0),
        0.03,
      );
      if (s === 2) {
        a.note(2, at + 0.35, v[2] + 12, 2.74, 68);
        if (k === 3) for (let i = 0; i < 8; i++) drum(a, b, 2 + i * 0.25, 38, 42 + i * 6);
        return;
      }
      for (let i = 0; i < 4; i++) {
        drum(a, b, i, 36, 100);
        a.note(1, at + i + 0.5, r, 0.34, i === 3 ? 80 : 91);
        drum(a, b, i + 0.5, 46, i % 2 ? 60 : 69);
      }
      drum(a, b, 1.01, 39, 82);
      drum(a, b, 3.01, 39, 88);
      if (s === 3 || k === 7)
        noteCell(
          a,
          2,
          b,
          last
            ? [[0, v[0] + 12, 3.27, 84]]
            : k % 2
              ? [
                  [0, v[3], 1.39, 77],
                  [1.52, v[2], 0.62, 68],
                  [2.5, v[1], 1.19, 78],
                ]
              : [
                  [0.03, v[2] + 12, 1.74, 86],
                  [2, v[3] + 12, 0.78, 80],
                  [3, v[1] + 12, 0.72, 74],
                ],
        );
    },
  },
  {
    id: 'carbon-arcade',
    title: 'Carbon Arcade',
    style: 'Electro-funk',
    description:
      'Rubbery slap bass trades clipped sixteenth-note figures with clavinet and a sharp brass hook.',
    focus: 'Mute the kick to hear the bass and clavinet interlock.',
    bpm: 119,
    meter: [4, 4],
    parts: [
      ['Circuit Clav', 7, 80, 38],
      ['Rubber Slap', 36, 85, 64],
      ['Neon Brass', 62, 76, 84],
      ['Laser Square', 80, 70, 71],
      ['Arcade Kit', null, 89, 64],
    ],
    sections: [
      { name: 'Coin return', roots: [36, 36, 41, 43], energy: 0 },
      { name: 'Gridlock', roots: [36, 39, 41, 43, 36, 46, 43, 36], energy: 2 },
      { name: 'Bonus room', roots: [41, 39, 43, 36], energy: 1 },
      { name: 'High score', roots: [36, 39, 43, 36], energy: 3 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s } = b,
        v = chord(r + 24, minor);
      const bass: Note[] = [
        [0, r, 0.3, 99],
        [0.76, r + 12, 0.17, 74],
        [1.26, r + 7, 0.34, 82],
        [2, r, 0.25, 96],
        [2.75, r + 10, 0.19, 82],
        [3.51, r + 12, 0.22, 76],
      ];
      noteCell(a, 1, b, bass);
      for (const [t, i] of [
        [0.26, 0],
        [1, 1],
        [1.76, 2],
        [2.51, 1],
        [3.26, 0],
      ])
        a.chord(0, at + t, [v[i], v[3]], 0.13, 64 + i * 7);
      if (s === 1 || s === 3) {
        a.chord(2, at + 0.5, [v[1], v[2], v[0] + 12], 0.28, 76);
        a.chord(2, at + 2.25, [v[2], v[3], v[1] + 12], k % 2 ? 0.64 : 0.23, 80);
      }
      if (s === 2 || k % 4 === 3)
        noteCell(a, 3, b, [
          [1.5, v[3] + 12, 0.2, 77],
          [1.77, v[2] + 12, 0.12, 59],
          [2.51, v[1] + 12, 0.47, 80],
        ]);
      hats(a, b, 0.25, [60, 30, 45, 54], 0.023);
      [0, 0.75, 2, 3.5].forEach((t, i) => drum(a, b, t, 36, i % 2 ? 76 : 101));
      drum(a, b, 1.015, 39, 92);
      drum(a, b, 3.015, 38, 94);
    },
  },
  {
    id: 'five-lanterns',
    title: 'Five Lanterns',
    style: 'Small-group jazz',
    description:
      'A walking upright and warm electric piano frame a muted horn melody in five quarter notes.',
    focus: 'Count the 3+2 bar against the ride bell and delayed piano comping.',
    bpm: 106,
    meter: [5, 4],
    parts: [
      ['Lantern Piano', 4, 85, 40],
      ['Upright Walk', 32, 86, 64],
      ['Copper Mute', 59, 76, 79],
      ['Table Vibraphone', 11, 65, 30],
      ['Brush Kit', null, 82, 62],
    ],
    sections: [
      { name: 'Head', roots: [38, 43, 36, 45], energy: 0 },
      { name: 'Night walk', roots: [38, 43, 40, 45], energy: 2 },
      { name: 'Head out', roots: [38, 43, 36, 38], energy: 1 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, r === 43 ? sus : r === 36 ? major : minor9);
      const walk = [r, r + 3, r + 7, r + 9, b.next + (b.next <= r ? -1 : 1)];
      walk.forEach((p, i) =>
        a.note(
          1,
          at + i + (i % 2 ? 0.019 : 0),
          p,
          last && i > 2 ? 0.53 : 0.77,
          [83, 66, 73, 79, 61][i],
        ),
      );
      for (const [t, len] of [
        [0.68, 0.62],
        [2.57, 0.35],
        [3.14, 1.01],
      ])
        a.chord(0, at + t, [v[1], v[3], v[2] + 12], len, 61 + (k % 3) * 3, 0.028);
      if (s !== 1)
        noteCell(
          a,
          2,
          b,
          last
            ? [[0.2, v[0] + 12, 3.95, 76]]
            : [
                [0.31, v[2], 0.56, 75],
                [1.67, v[3], 0.63, 67],
                [2.76, v[1] + 12, 0.83, 82],
                [4.05, v[0] + 12, 0.65, 69],
              ],
        );
      else
        noteCell(a, 3, b, [
          [0.2, v[1], 0.58, 68],
          [1.66, v[2], 0.69, 54],
          [2.67, v[3], 0.43, 72],
          [3.31, v[2] + 12, 0.51, 63],
          [4.18, v[3], 0.5, 77],
        ]);
      for (let i = 0; i < 5; i++) {
        drum(a, b, i, 51, i === 0 || i === 3 ? 66 : 47);
        if (i === 1 || i === 4) drum(a, b, i + 0.67, 51, 35);
      }
      drum(a, b, 0, 36, 61);
      drum(a, b, 3.04, 37, 72);
      if (k % 2) drum(a, b, 4.67, 38, 38);
    },
  },
  {
    id: 'mariana-steps',
    title: 'Mariana Steps',
    style: 'Dub techno',
    description:
      'Short offbeat chords leave long pockets of silence over a low pedal tone and splashing hats.',
    focus: 'Listen to the velocity fall across each written chord echo.',
    bpm: 122,
    meter: [4, 4],
    parts: [
      ['Subfloor', 39, 86, 64],
      ['Pressure Stabs', 89, 75, 47],
      ['Hydrophone Bell', 10, 66, 85],
      ['Depth Kit', null, 88, 64],
    ],
    sections: [
      { name: 'Descent', roots: [39, 39, 39, 34], energy: 0 },
      { name: 'Thermocline', roots: [39, 39, 46, 34, 39, 42, 46, 34], energy: 2 },
      { name: 'Still water', roots: [42, 42, 39, 34], energy: 0 },
      { name: 'Ascent', roots: [39, 42, 34, 39], energy: 2 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s } = b,
        v = chord(r + 24, minor9);
      a.note(0, at + 0.48, r, s === 2 ? 2.42 : 0.72, 87);
      if (s !== 2) a.note(0, at + 2.51, r + (k % 2 ? 7 : 0), 1.1, 72);
      for (const [t, vel] of [
        [0.77, 78],
        [1.52, 49],
        [2.27, 29],
      ])
        a.chord(1, at + t, [v[1], v[3], v[4]], 0.21, vel, 0.009);
      if (k % 2 === 1) a.note(2, at + 3.02, v[2] + 12, 1.01, 52);
      if (s === 2) return;
      for (let i = 0; i < 4; i++) {
        drum(a, b, i, 36, 95);
        if (s !== 0 || i === 3) drum(a, b, i + 0.52, 46, 49 + (i % 2) * 8);
      }
      if (s === 1 || s === 3) {
        drum(a, b, 1.03, 37, 74);
        drum(a, b, 3.04, 39, 76);
        drum(a, b, 2.78, 75, 52);
      }
    },
  },
  {
    id: 'wicker-and-wire',
    title: 'Wicker & Wire',
    style: 'Electronic folk',
    description:
      'A picked nylon pattern in six-eight carries a reed tune, mountain dulcimer and a small hand-drum ensemble.',
    focus: 'Hear two groups of three eighths under the longer reed phrase.',
    bpm: 96,
    meter: [6, 8],
    parts: [
      ['Wicker Nylon', 24, 84, 41],
      ['Mountain Dulcimer', 15, 79, 83],
      ['Reed Air', 22, 73, 66],
      ['Cello Drone', 42, 72, 54],
      ['Skin and Shaker', null, 83, 75],
    ],
    sections: [
      { name: 'Porch', roots: [38, 43, 36, 38], energy: 0 },
      { name: 'Footbridge', roots: [38, 41, 43, 36, 38, 41, 45, 38], energy: 2 },
      { name: 'Home', roots: [43, 36, 45, 38], energy: 1 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, r === 38 ? minor : sixth);
      [r + 12, v[2], v[1], r + 19, v[3], v[2]].forEach((p, i) =>
        a.note(0, at + i * 0.5 + (i % 3 === 2 ? 0.018 : 0), p, 0.43, [82, 60, 67, 75, 53, 63][i]),
      );
      a.note(3, at + 0.035, r, 2.76, s === 0 ? 54 : 65);
      if (s === 1 || k % 2 === 1) {
        a.note(1, at + 0.5, v[2] + 12, 0.25, 60);
        a.note(1, at + 1.51, v[1] + 12, 0.5, 67);
        if (k % 2) a.note(1, at + 2.49, v[3] + 12, 0.35, 55);
      }
      if (s !== 0 || k >= 2)
        noteCell(
          a,
          2,
          b,
          last
            ? [[0.12, v[0], 2.57, 78]]
            : k % 2
              ? [
                  [0.04, v[2], 0.72, 76],
                  [1.02, v[3], 0.81, 71],
                  [2.2, v[1], 0.64, 65],
                ]
              : [
                  [0.48, v[0], 0.79, 72],
                  [1.52, v[1], 0.45, 65],
                  [2.04, v[2], 0.73, 77],
                ],
        );
      if (s !== 0) {
        drum(a, b, 0, 64, 78);
        drum(a, b, 1.52, 63, 67);
        for (let i = 0; i < 6; i++) drum(a, b, i * 0.5, 69, i % 3 === 0 ? 58 : 34);
      }
    },
  },
  {
    id: 'open-circuit-rain',
    title: 'Open Circuit Rain',
    style: 'Ambient waltz',
    description:
      'A drumless miniature for felt piano, breathy flute and bowed chords. The last phrase slows into a soft landing.',
    focus: 'Follow the three-beat pulse through the space between the piano and flute.',
    bpm: 70,
    meter: [3, 4],
    parts: [
      ['Window Piano', 0, 81, 48],
      ['Rain Flute', 73, 66, 79],
      ['Grey Strings', 49, 68, 63],
    ],
    sections: [
      { name: 'First drops', roots: [36, 33, 41, 43], energy: 0 },
      { name: 'Reflections', roots: [40, 33, 41, 43], energy: 1 },
      { name: 'Clearing', roots: [36, 41, 43, 36], energy: 0, tempo: 64 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, [33, 40].includes(r) ? minor9 : major);
      a.note(0, at + 0.031, r + 12, 1.67, 61);
      a.note(0, at + 0.53, v[2], 1.35, 53);
      a.note(0, at + 1.09, v[1] + 12, 0.98, 48);
      if (!last) a.note(0, at + 2.1, v[3], 0.64, 47);
      a.chord(2, at + 0.065, [v[0], v[2], v[3]], last ? 2.81 : 2.56, s === 1 ? 52 : 43, 0.037);
      if (s === 1 || k % 2)
        noteCell(
          a,
          1,
          b,
          last
            ? [[0.22, v[0] + 12, 2.59, 59]]
            : [
                [0.63, v[2] + 12, 0.75, 58],
                [1.7, v[1] + 12, 1.05, 53],
              ],
        );
    },
  },
  {
    id: 'motor-pool-static',
    title: 'Motor Pool Static',
    style: 'Progressive synth rock',
    description:
      'A stepped organ riff in seven snaps into a straight guitar chorus and returns with toms under the final cadence.',
    focus: 'Hear the same riff change shape when seven eighths become four quarter notes.',
    bpm: 124,
    meter: [7, 8],
    parts: [
      ['Machine Organ', 18, 79, 41],
      ['Wire Guitar', 29, 79, 81],
      ['Motor Bass', 34, 86, 64],
      ['Static Lead', 84, 74, 70],
      ['Relay Toms', null, 91, 64],
    ],
    sections: [
      { name: 'Ratchet', roots: [35, 35, 38, 33, 35, 43, 38, 33], energy: 1 },
      { name: 'Open road', roots: [38, 31, 33, 35], energy: 3, meter: [4, 4], tempo: 136 },
      { name: 'Back to seven', roots: [43, 38, 33, 35], energy: 2, meter: [7, 8], tempo: 124 },
    ],
    play(b, a) {
      const { at, root: r, k, section: s, last } = b,
        v = chord(r + 24, minor);
      const line =
        s === 1
          ? [
              [0, 0],
              [0.75, 7],
              [1.5, 12],
              [2, 0],
              [2.75, 10],
              [3.5, 7],
            ]
          : [
              [0, 0],
              [0.5, 7],
              [1, 12],
              [1.5, 3],
              [2, 0],
              [2.5, 10],
              [3, 7],
            ];
      line.forEach(([pos, p], i) => {
        a.note(2, at + pos, r + p, i % 2 ? 0.24 : 0.4, i % 3 === 0 ? 96 : 76);
        if (i % 2 === 0) a.note(0, at + pos + 0.013, r + p + 24, 0.31, 66 + i);
      });
      if (s === 1 || k % 2)
        a.chord(1, at + 0.019, [r + 12, r + 19, r + 24], s === 1 ? 1.19 : 0.48, 78, 0.009);
      a.chord(1, at + (s === 1 ? 2 : 2.5), [r + 12, r + 19], last ? 0.88 : 0.53, 74);
      if (s > 0)
        noteCell(
          a,
          3,
          b,
          last
            ? [[0.13, v[0] + 12, 2.93, 83]]
            : [
                [0.25, v[2] + 12, 0.92, 82],
                [1.72, v[1] + 12, 0.62, 73],
                [2.67, v[0] + 12, 0.63, 78],
              ],
        );
      hats(a, b, 0.5, [71, 50, 61, 54], 0.006);
      drum(a, b, 0, 36, 101);
      drum(a, b, s === 1 ? 2 : 2.5, 36, 84);
      drum(a, b, 1.02, 38, 94);
      if (s === 1) drum(a, b, 3.02, 38, 99);
      else {
        drum(a, b, 2, 45, 75);
        drum(a, b, 3.02, 41, k % 2 ? 87 : 61);
      }
    },
  },
];

function encode(score: Score) {
  const conductor = new Track();
  conductor.meta(0, 3, ascii(score.title));
  const notes = score.parts.map(() => [] as Note[]);
  const controls = score.parts.map(() => [] as Message[]);
  const drumIndex = score.parts.findIndex((p) => p[1] === null);
  const lane = (n: number) => (n === 9 ? drumIndex : n);
  const a: Writer = {
    note(n, t, p, len, v) {
      notes[lane(n)].push([t, p, len, v]);
    },
    chord(n, t, voicing, len, v, spread = 0.012) {
      voicing.forEach((p, i) => a.note(n, t + i * spread, p, len, Math.max(1, v + (i % 3))));
    },
    cc(n, t, c, v) {
      controls[lane(n)].push({ at: t, bytes: [176, c, v] });
    },
  };
  let at = 0,
    index = 0,
    meter = score.meter;
  const form = score.sections.flatMap((s) => s.roots);
  for (const [section, s] of score.sections.entries()) {
    const tick = tickAt(at);
    if (section === 0 || s.tempo !== undefined) {
      const us = Math.round(60000000 / (s.tempo ?? score.bpm));
      conductor.meta(tick, 81, [us >>> 16, (us >>> 8) & 255, us & 255]);
    }
    if (section === 0 || s.meter) {
      meter = s.meter ?? meter;
      conductor.meta(tick, 88, [meter[0], Math.log2(meter[1]), meter[1] === 8 ? 12 : 24, 8]);
    }
    conductor.meta(tick, 6, ascii(s.name));
    const length = (meter[0] * 4) / meter[1];
    for (const [k, root] of s.roots.entries()) {
      score.play(
        {
          k,
          section,
          at,
          length,
          root,
          next: form[index + 1] ?? root,
          energy: s.energy,
          last: index === form.length - 1,
        },
        a,
      );
      index++;
      at += length;
    }
  }
  const end = tickAt(at);
  const tracks = score.parts.map(([name, program, volume, pan], i) => {
    const channel = program === null ? 9 : i,
      track = new Track();
    track.meta(0, 3, ascii(name));
    if (program !== null) track.event(0, [192 | channel, program]);
    track.event(0, [176 | channel, 7, volume]);
    track.event(0, [176 | channel, 10, pan]);
    const events: { t: number; bytes: number[]; priority: number }[] = [];
    for (const [t, p, l, v] of notes[i]) {
      if (!(p >= 0 && p <= 127 && l > 0 && t >= 0 && t < at && v > 0 && v <= 127))
        throw Error(score.title + ' has an invalid ' + name + ' note.');
      events.push(
        { t: tickAt(t), bytes: [144 | channel, p, v], priority: 1 },
        { t: Math.min(end, tickAt(t + l)), bytes: [128 | channel, p, 0], priority: 0 },
      );
    }
    for (const m of controls[i])
      events.push({
        t: tickAt(m.at),
        bytes: [m.bytes[0] | channel, ...m.bytes.slice(1)],
        priority: 0,
      });
    events.sort((a, b) => a.t - b.t || a.priority - b.priority);
    for (const event of events) track.event(event.t, event.bytes);
    return track.finish(end);
  });
  return finishMidi([conductor.finish(end), ...tracks]);
}

export async function writeLibraryScores(directory: URL) {
  for (const s of scores) await writeFile(new URL(s.id + '.mid', directory), encode(s));
  const entries = [
    {
      id: 'midnight-switchboard',
      title: 'Midnight Switchboard',
      style: 'Melodic synthwave',
      description:
        'Saw lead, strings and choir trade phrases above a moving bass and a tight electronic kit.',
      focus: 'Follow the hook through the breakdown and return.',
      sectionBeats: [0, 32, 64],
      sections: ['Dial tone', 'Crossed wires', 'Last call'],
    },
    {
      id: 'glass-voltage',
      title: 'Glass Voltage',
      style: 'Odd-meter electronica',
      description:
        'Vibraphone, a sustained synth lead and bass move from four into seven and five.',
      focus: 'Trace the held lead through two meter changes and a scene boundary.',
      sectionBeats: [0, 16, 30],
      sections: ['Refraction', 'Seven sparks', 'Open circuit'],
    },
    ...scores.map(({ id, title, style, description, focus, sections, meter }) => {
      let at = 0;
      const sectionBeats = sections.map((s) => {
        const start = at;
        meter = s.meter ?? meter;
        at += (s.roots.length * meter[0] * 4) / meter[1];
        return start;
      });
      return {
        id,
        title,
        style,
        description,
        focus,
        sectionBeats,
        sections: sections.map((s) => s.name),
      };
    }),
  ];
  const rows = [];
  for (const s of entries) {
    const midi = readMidi(await readFile(new URL(s.id + '.mid', directory)));
    let seconds = 0,
      beat = 0,
      bpm = 120;
    for (const t of midi.tempos) {
      seconds += ((t.beat - beat) * 60) / bpm;
      beat = t.beat;
      bpm = t.bpm;
    }
    seconds += ((midi.beats - beat) * 60) / bpm;
    rows.push({
      ...s,
      seconds: Math.round(seconds * 1000) / 1000,
      trackCount: midi.parts.filter((p) => p.messages.some((m) => m.kind === 9 && m.b > 0)).length,
    });
  }
  await writeFile(
    new URL('../src/studio/demoCatalog.json', import.meta.url),
    JSON.stringify(rows, null, 2) + '\n',
  );
}
