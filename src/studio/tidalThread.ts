import { emptyPhrase, type TimedEvent } from '../loop/phrase';
import { FACTORY_PRESETS } from '../model/presets';
import type { ExpressionDimension } from '../model/types';
import { emptyStudio, newTrack, type DrumHit, type StudioClip, type StudioState } from './model';

export const TIDAL_BPM = 106;
const sections = ['First light', 'Undertow', 'Crest', 'Still water', 'Crossing', 'Safe harbour'];

// Two changing upper structures per section. All pitches are concert MIDI notes.
// The bass occasionally chooses a different root underneath a repeated melody.
const harmony = [
  [
    [42, 57, 61, 68],
    [38, 54, 61, 66],
  ], // F#m(add9), Dmaj9
  [
    [45, 56, 61, 68],
    [40, 56, 62, 66],
  ], // Amaj9, E9
  [
    [42, 57, 64, 69],
    [38, 57, 61, 68],
  ], // F#m7, Dmaj7#11
  [
    [47, 54, 57, 64],
    [37, 56, 59, 64],
  ], // Bm11, C#m7
  [
    [38, 57, 61, 66],
    [40, 56, 62, 68],
  ], // Dmaj9, E13
  [
    [42, 57, 61, 68],
    [42, 54, 57, 61],
  ], // F#m9, F#m
];
type Curve = [offset: number, value: number][];
type Touch = Partial<Record<ExpressionDimension, Curve>>;

function phrase(events: TimedEvent[]): StudioClip {
  return {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bpm: TIDAL_BPM,
      bars: 2,
      layers: [{ id: 'performance', events: events.sort((a, b) => a.beat - b.beat) }],
    },
  };
}
function note(
  rows: TimedEvent[],
  at: number,
  length: number,
  pitch: number,
  velocity: number,
  touch?: Touch,
) {
  const finger = { source: 'tidal', id: 'v' + rows.length, note: pitch };
  rows.push({ beat: at, event: { type: 'noteOn', ...finger, velocity } });
  if (touch)
    for (const dimension of ['pitch', 'pressure', 'slide'] as const) {
      const points = touch[dimension];
      if (!points) continue;
      for (let i = 0; i < points.length; i++) {
        const [offset, to] = points[i],
          [last, from] = points[Math.max(0, i - 1)];
        const steps = Math.max(1, Math.ceil((offset - last) * 16));
        for (let step = 1; step <= steps; step++) {
          const t = step / steps;
          const smooth = t * t * (3 - 2 * t);
          rows.push({
            beat: at + last + (offset - last) * t,
            event: {
              type: 'noteExpression',
              ...finger,
              dimension,
              value: from + (to - from) * smooth,
            },
          });
        }
      }
    }
  rows.push({ beat: at + length, event: { type: 'noteOff', ...finger } });
}
function preset(id: string) {
  const p = FACTORY_PRESETS.find((p) => p.id === id);
  if (!p) throw Error('Missing Tidal Thread sound ' + id);
  return p;
}
function drums(bar: number, section: number): DrumHit[] {
  const rows: DrumHit[] = [];
  const start = 4 * bar;
  function hit(beat: number, pitch: number, velocity: number) {
    rows.push({ beat: start + beat, note: pitch, velocity });
  }
  if (section === 0 || section === 3 || (section === 5 && bar === 1)) {
    if (section !== 3 || bar === 0) hit(0, 36, section === 5 ? 92 : 63);
    if (bar === 1 && section !== 5) {
      hit(2.51, 37, 48);
      hit(3.54, 42, 44);
    }
    return rows;
  }
  for (const [beat, v] of [
    [0, 108],
    [1.77, 76],
    [2.51, 94],
  ])
    hit(beat, 36, v);
  if (section === 4 && bar === 1) hit(3.78, 36, 77);
  hit(1.024, section === 1 ? 37 : 38, 91);
  hit(3.026, 38, 101);
  if (section === 2 || section === 4) hit(2.86, 38, 39);
  for (let eighth = 0; eighth < 8; eighth++) {
    const off = eighth % 2 === 1;
    hit(
      eighth / 2 + (off ? 0.037 : 0),
      eighth === 7 && bar === 1 ? 46 : 42,
      off ? 46 + eighth * 2 : 76 - eighth,
    );
  }
  return rows;
}

/** Original 12-bar score. The upper reed bends into its target over a stationary
 * lower note. Dynamics and independent slide shape the swelling dyads. */
export function tidalThread(): StudioState {
  const lead = {
    ...newTrack('synth', 'Bending reeds', {
      ...preset('factory-prism-current'),
      name: 'Tidal Thread · breath reeds',
      mode: 'poly' as const,
      osc1: 'triangle' as const,
      osc2: 'sawtooth' as const,
      mix: 0.16,
      tune1: 0,
      tune2: 0,
      sub: 0,
      detune: 3,
      noise: 0.012,
      attack: 0.05,
      decay: 0.23,
      sustain: 0.64,
      release: 0.25,
      cutoff: 1900,
      resonance: 0.9,
      filterAmount: 0.23,
      lfoDepth: 0,
      drive: 0.07,
      delay: 0.13,
      delayDivision: 0.75,
      reverb: 0.15,
      chorus: 0.08,
      volume: 0.76,
    }),
    id: 'tidal-reeds',
    gain: 0.94,
    pan: -0.08,
  };
  const low = {
    ...newTrack('synth', 'Undertow bass', {
      ...preset('factory-subduction'),
      cutoff: 1000,
      attack: 0.012,
      release: 0.12,
      volume: 0.71,
    }),
    id: 'tidal-bass',
    gain: 0.77,
  };
  const keys = {
    ...newTrack('synth', 'Felt voicings', {
      ...preset('factory-felt-voltage'),
      attack: 0.022,
      release: 0.64,
      cutoff: 2900,
      reverb: 0.17,
      volume: 0.68,
    }),
    id: 'tidal-felt',
    gain: 0.62,
    pan: 0.24,
  };
  const bells = {
    ...newTrack('synth', 'Harbour lights', {
      ...preset('factory-glass-orchard'),
      release: 0.42,
      delay: 0.22,
      reverb: 0.18,
      volume: 0.62,
    }),
    id: 'tidal-lights',
    gain: 0.52,
    pan: -0.36,
  };
  const kit = {
    ...newTrack('drums', 'Broken tide kit', preset('factory-prism-current')),
    id: 'tidal-kit',
    gain: 0.69,
  };
  const song: StudioState = {
    ...emptyStudio(),
    scenes: [],
    tracks: [lead, low, keys, bells, kit],
    masterGain: 0.9,
  };
  for (const [i, title] of sections.entries()) {
    const id = 'tide-' + i;
    song.scenes.push({ id, name: title, bars: 2 });
    song.arrangement.push({ id: 'pass-' + i, sceneId: id, repeats: 1 });
    const reeds: TimedEvent[] = [],
      bass: TimedEvent[] = [],
      felt: TimedEvent[] = [],
      lights: TimedEvent[] = [],
      hits: DrumHit[] = [];
    for (let bar = 0; bar < 2; bar++) {
      const at = 4 * bar,
        [root, inner, middle, upper] = harmony[i][bar];
      const open = i === 0 || i === 3,
        coda = i === 5 && bar === 1;
      const length = coda ? 3.35 : open ? 2.78 : 1.82;
      // Hold the lower reed and scoop the upper reed up into its written tone.
      note(reeds, at, length + 0.1, inner + 12, 0.49, {
        pitch: [[0, 0]],
        slide: [
          [0, 0.39],
          [length * 0.7, 0.57],
        ],
        pressure: [
          [0, 0.12],
          [length * 0.65, 0.34],
        ],
      });
      const degree = i === 3 ? -2 : i === 2 || i === 4 ? 3 : 2;
      note(reeds, at + 0.052, length, upper + 12 - degree, 0.66, {
        pitch: [
          [0, 0],
          [0.17, 0],
          [open ? 1.25 : 0.66, degree],
          [length - 0.11, degree],
        ],
        pressure: [
          [0, 0.07],
          [length * 0.52, open ? 0.48 : 0.72],
          [length - 0.08, 0.19],
        ],
        slide: [
          [0, 0.37],
          [length * 0.62, open ? 0.65 : 0.82],
          [length - 0.05, 0.46],
        ],
      });
      if (!open && !coda) {
        note(reeds, at + 2.29, 0.42, upper + 12, 0.64);
        note(reeds, at + 2.98, 0.63, bar ? middle + 12 : upper + 10, 0.56, {
          pitch: [
            [0, 0],
            [0.48, bar ? -1 : 0.36],
          ],
        });
      }
      if (!coda) {
        note(bass, at, open ? 1.84 : 0.63, root, open ? 0.51 : 0.78);
        if (!open)
          for (const [offset, p, d, v] of [
            [1.48, root + 12, 0.22, 0.54],
            [2.02, root, 0.46, 0.7],
            [3.38, root + 7, 0.29, 0.58],
          ])
            note(bass, at + offset, d, p, v);
      } else note(bass, at, 2.4, root, 0.69);
      for (const [j, p] of [inner - 12, middle - 12, upper - 12].entries())
        note(
          felt,
          at + (open ? 0.12 : 0.28) + j * 0.025,
          coda ? 2.65 : open ? 1.73 : 0.55,
          p,
          0.42 + j * 0.04,
        );
      if (!open && !coda)
        for (const [j, p] of [middle - 12, upper - 12].entries())
          note(felt, at + 2.73 + j * 0.017, 0.45, p, 0.44);
      if (!coda) {
        note(lights, at + 2.56, 0.27, middle + 24, 0.38);
        if (bar === 1 || i === 2 || i === 4) {
          note(lights, at + 3.28, 0.22, inner + 24, 0.42);
          note(lights, at + 3.79, 0.16, upper + 12, 0.31);
        }
      }
      hits.push(...drums(bar, i));
    }
    lead.clips[id] = phrase(reeds);
    low.clips[id] = phrase(bass);
    keys.clips[id] = phrase(felt);
    bells.clips[id] = phrase(lights);
    kit.clips[id] = { kind: 'drums', beats: 8, hits: hits.sort((a, b) => a.beat - b.beat) };
  }
  return song;
}
