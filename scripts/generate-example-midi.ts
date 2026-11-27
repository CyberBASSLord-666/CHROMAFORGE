// Original score for Studio's downloadable multitrack example.
// Regenerate from the repository root with node --import tsx scripts/generate-example-midi.ts.
import { writeLibraryScores } from './library-scores';
import { mkdir, writeFile } from 'node:fs/promises';
import { ascii, conductorTrack, finishMidi, tickAt, Track } from '../src/loop/smf';

const tempo = 116;
const bars = 24;
type Note = [beat: number, pitch: number, length: number, velocity: number];
type Cell = [beat: number, tone: number, length: number, velocity: number][];
type Harmony = { bass: number; pad: number[]; melody: number[] };

const harmonies: Record<string, Harmony> = {
  Em9: { bass: 40, pad: [55, 59, 62, 66], melody: [71, 74, 76, 78, 79] },
  A13: { bass: 33, pad: [55, 59, 61, 66], melody: [69, 71, 73, 76, 78] },
  G6: { bass: 43, pad: [55, 59, 62, 64], melody: [67, 71, 74, 76, 79] },
  Bm7: { bass: 35, pad: [54, 57, 62, 69], melody: [69, 71, 74, 78, 81] },
  Dmaj9: { bass: 38, pad: [54, 57, 61, 64], melody: [69, 73, 74, 76, 78] },
  Fsm7: { bass: 42, pad: [54, 57, 61, 64], melody: [69, 73, 76, 78, 81] },
};
const form = [
  'Em9',
  'Em9',
  'A13',
  'A13',
  'G6',
  'Dmaj9',
  'Bm7',
  'A13',
  'Em9',
  'A13',
  'Fsm7',
  'Bm7',
  'G6',
  'Dmaj9',
  'A13',
  'Bm7',
  'G6',
  'Bm7',
  'A13',
  'A13',
  'Em9',
  'G6',
  'A13',
  'Em9',
];
const question: Cell = [
  [0.5, 0, 0.19, 80],
  [0.75, 2, 0.44, 101],
  [1.75, 1, 0.2, 77],
  [2.5, 4, 0.3, 94],
  [3.25, 3, 0.45, 83],
];
const answer: Cell = [
  [0.25, 2, 0.3, 90],
  [1, 1, 0.63, 84],
  [2.25, 0, 0.2, 72],
  [2.75, 1, 0.22, 76],
  [3.25, 2, 0.65, 96],
];
const lift: Cell = [
  [0, 2, 0.35, 95],
  [0.75, 3, 0.23, 84],
  [1.25, 4, 0.6, 102],
  [2.25, 2, 0.2, 82],
  [2.75, 0, 0.35, 93],
  [3.5, 1, 0.2, 77],
];
const tail: Cell = [
  [0.75, 2, 0.7, 79],
  [2, 1, 0.6, 76],
  [3.25, 0, 0.45, 80],
];
const saw: Note[] = [],
  strings: Note[] = [],
  choir: Note[] = [],
  bass: Note[] = [],
  drums: Note[] = [];

for (let bar = 0; bar < bars; bar++) {
  const { bass: root, pad, melody } = harmonies[form[bar]];
  const at = bar * 4,
    main = bar >= 8 && bar < 16,
    bridge = bar >= 16 && bar < 20;
  const last = bar === bars - 1;
  const cell = last
    ? []
    : bridge
      ? tail
      : main && bar % 2 === 0
        ? lift
        : bar % 2 === 0
          ? question
          : answer;
  for (const [position, tone, length, velocity] of cell)
    saw.push([at + position, melody[tone], length, velocity]);
  if (last) saw.push([at, 79, 0.48, 94], [at + 0.75, 78, 0.35, 82], [at + 1.5, 76, 2.1, 99]);

  // Close-position string voicings leave room for the moving bass.
  pad.forEach((pitch, voice) =>
    strings.push([at + voice / 64, pitch, last ? 3.82 : 3.65, 56 + voice * 3 + (main ? 4 : 0)]),
  );
  // The choir answers the hook first, then carries the middle of the breakdown.
  if (bar % 4 === 3 || main || bridge || last) {
    const entry = bridge || last ? 0.25 : 1.5;
    const length = last ? 3.5 : bridge ? 3.1 : 1.7;
    choir.push(
      [at + entry, pad[1] + 12, length, bridge ? 75 : 64],
      [at + entry + 0.03, pad[3] + 12, length - 0.03, bridge ? 66 : 55],
    );
  }

  if (bridge) {
    bass.push([at, root, 1.62, 87], [at + 2.75, root + 7, 0.65, 76]);
  } else if (last) {
    bass.push([at, root, 0.65, 104], [at + 1, root + 12, 0.25, 90], [at + 1.5, root, 2.28, 99]);
  } else {
    bass.push(
      [at, root, 0.62, 101],
      [at + 0.75, root + 12, 0.19, 79],
      [at + 1.75, root + 7, 0.23, 86],
      [at + 2, root, 0.57, 97],
      [at + 2.75, root + 12, 0.29, 85],
      [at + 3.5, bar % 2 ? root + 7 : root, 0.33, 88],
    );
  }

  const hit = (beat: number, note: number, velocity: number, gate = 0.11) =>
    drums.push([at + beat, note, gate, velocity]);
  if (last) {
    hit(0, 36, 107);
    hit(0.5, 42, 65);
    hit(1, 38, 91);
    hit(1.5, 36, 100);
    hit(1.5, 46, 89, 0.48);
  } else if (bridge) {
    hit(0, 36, 94);
    hit(2, 39, 77);
    hit(1.5, 42, 58);
    hit(3.5, 42, 66);
  } else {
    for (const beat of main || bar >= 20 ? [0, 1, 2, 3] : [0, 2, 2.75])
      hit(beat, 36, beat === 0 ? 107 : 92);
    hit(1, 38, 94);
    hit(3, 39, 99);
    for (let eighth = 0; eighth < 8; eighth++) {
      const offbeat = eighth % 2 === 1;
      const open = main && eighth === 7;
      hit(
        eighth / 2 + (offbeat ? 0.025 : 0),
        open ? 46 : 42,
        offbeat ? 77 : 56 + (eighth % 3) * 3,
        open ? 0.28 : 0.09,
      );
    }
    if (bar % 4 === 3) {
      hit(3.5, 38, 57);
      hit(3.75, 38, 76);
    }
  }
}

function part(
  name: string,
  channel: number,
  program: number | null,
  volume: number,
  pan: number,
  notes: Note[],
  endBeat = bars * 4,
) {
  const track = new Track();
  track.meta(0, 3, ascii(name));
  if (program !== null) track.event(0, [0xc0 | channel, program]);
  track.event(0, [0xb0 | channel, 7, volume]);
  track.event(0, [0xb0 | channel, 10, pan]);
  const events = notes.flatMap(([beat, pitch, length, velocity]) => [
    { tick: tickAt(beat), pitch, velocity },
    { tick: tickAt(beat + length), pitch, velocity: 0 },
  ]);
  events.sort((a, b) => a.tick - b.tick || a.velocity - b.velocity || a.pitch - b.pitch);
  for (const { tick, pitch, velocity } of events)
    track.event(tick, [(velocity ? 0x90 : 0x80) | channel, pitch, velocity]);
  return track.finish(tickAt(endBeat));
}

const conductor = conductorTrack('Midnight Switchboard', tempo);
for (const [bar, name] of [
  [0, 'Dial tone'],
  [8, 'Crossed wires'],
  [16, 'Last call'],
] as const)
  conductor.meta(tickAt(bar * 4), 6, ascii(name));
const song = finishMidi([
  conductor.finish(tickAt(bars * 4)),
  part('Pocket Saw', 0, 81, 92, 67, saw),
  part('Nightline Strings', 1, 50, 77, 47, strings),
  part('Afterhours Choir', 2, 52, 73, 84, choir),
  part('Pavement Bass', 3, 39, 97, 64, bass),
  part('Switchboard Drums', 9, null, 97, 64, drums),
]);
const directory = new URL('../public/examples/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('midnight-switchboard.mid', directory), song);

// Glass Voltage. The glass ostinato goes from four square beats to 2+2+3
// eighths, then opens into a 3+2 closing phrase. The lead ties across the
// final meter change and Studio's internal beat-32 scene boundary.
const glassEnd = 45;
const glassMallets: Note[] = [],
  ribbon: Note[] = [],
  current: Note[] = [],
  voltageKit: Note[] = [];
const changes = [
  { at: 0, bpm: 112, n: 4, d: 4, name: 'Refraction' },
  { at: 16, bpm: 132, n: 7, d: 8, name: 'Seven sparks' },
  { at: 30, bpm: 90, n: 5, d: 4, name: 'Open circuit' },
];
const glassConductor = new Track();
glassConductor.meta(0, 3, ascii('Glass Voltage'));
for (const c of changes) {
  const t = tickAt(c.at),
    us = Math.round(60000000 / c.bpm);
  glassConductor.meta(t, 81, [us >>> 16, (us >>> 8) & 255, us & 255]);
  glassConductor.meta(t, 88, [c.n, Math.log2(c.d), c.d === 8 ? 12 : 24, 8]);
  glassConductor.meta(t, 6, ascii(c.name));
}
const roots = [38, 43, 41, 45, 38, 41, 43, 45, 38, 34, 38];
const colors = [
  [62, 65, 69, 76],
  [62, 65, 69, 71],
  [60, 64, 67, 69],
  [61, 64, 67, 71],
  [62, 65, 69, 76],
  [60, 64, 67, 72],
  [62, 65, 69, 71],
  [61, 64, 67, 71],
  [62, 65, 69, 76],
  [62, 65, 69, 72],
  [62, 65, 69, 74],
];
let barStart = 0;
for (let i = 0; i < roots.length; i++) {
  const odd = i >= 4 && i < 8,
    wide = i >= 8,
    span = odd ? 3.5 : wide ? 5 : 4;
  const root = roots[i],
    chord = colors[i],
    last = i === roots.length - 1;
  const pulse = wide
    ? [0, 0.75, 1.5, 2.5, 3, 4]
    : odd
      ? [0, 0.5, 1, 1.5, 2, 2.5, 3]
      : [0, 0.75, 1.5, 2.25, 3, 3.5];
  pulse.forEach((beat, k) => {
    glassMallets.push([
      barStart + beat,
      chord[(k + (i % 2)) % 4],
      last && k === 5 ? 0.72 : 0.24,
      [84, 64, 77, 69, 88, 60, 67][k],
    ]);
  });
  current.push(
    [barStart, root, wide ? 1.35 : 0.7, 99],
    [barStart + (odd ? 2 : wide ? 3 : 2), root + 7, 0.45, 78],
  );
  if (!last) current.push([barStart + span - 0.5, root + 12, 0.33, 72]);
  if (i < 8) {
    const melody = i % 2 === 0 ? [chord[2] + 12, chord[1] + 12] : [chord[0] + 12, chord[3]];
    ribbon.push(
      [barStart + 0.25, melody[0], odd ? 0.65 : 1.05, 75],
      [barStart + (odd ? 1.25 : 2), melody[1], i === 7 ? 0.52 : 0.8, 70],
    );
  } else if (i === 9) {
    ribbon.push([barStart + 0.3, 77, 1.35, 80], [barStart + 2.2, 72, 1.82, 68]);
  } else if (last) {
    ribbon.push([barStart, 74, 3.86, 82]);
  }
  const kick = (beat: number, v: number) => voltageKit.push([barStart + beat, 36, 0.12, v]);
  kick(0, 105);
  if (!last) kick(odd ? 2.5 : 2.75, 83);
  for (const beat of odd ? [1.5] : wide ? [2, 4] : [1, 3])
    voltageKit.push([barStart + beat, 38, 0.1, odd ? 86 : 91]);
  for (let k = 0; k < span * 2; k++)
    voltageKit.push([
      barStart + k * 0.5 + (k % 2 ? 0.015 : 0),
      k === span * 2 - 1 && !last ? 46 : 42,
      0.09,
      k % 2 ? 43 : 64,
    ]);
  barStart += span;
}
ribbon.push([29.5, 76, 5, 93]);
const glass = finishMidi([
  glassConductor.finish(tickAt(glassEnd)),
  part('Prism Mallets', 0, 11, 91, 47, glassMallets, glassEnd),
  part('Arc Ribbon', 1, 80, 87, 72, ribbon, glassEnd),
  part('Current Bass', 2, 38, 94, 64, current, glassEnd),
  part('Voltage Kit', 9, null, 92, 64, voltageKit, glassEnd),
]);
await writeFile(new URL('glass-voltage.mid', directory), glass);

await writeLibraryScores(directory);
