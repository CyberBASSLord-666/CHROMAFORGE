import { loadKilnBells } from '../design/instrumentFiles';
import { emptyPhrase, type TimedEvent } from '../loop/phrase';
import { FACTORY_PRESETS } from '../model/presets';
import { applyUserInstrument, type UserInstrument } from '../model/userInstrument';
import { emptyStudio, newTrack, type DrumHit, type StudioClip, type StudioState } from './model';

const tempo = 132;
const scenes = ['Strike', 'Answer', 'Open sky', 'Afterimage'];
const chords = [[50, 57, 60, 64], [46, 53, 57, 62], [53, 60, 64, 67], [48, 55, 62, 64]];
const melody = [
  [[0, 74], [0.75, 69], [1.25, 72], [2.5, 77], [3.25, 76]],
  [[0.25, 74], [1, 69], [1.75, 65], [2.5, 72], [3.5, 70]],
  [[0, 69], [0.75, 72], [1.5, 77], [2.25, 76], [3, 79], [3.75, 77]],
  [[0, 76], [1.25, 67], [1.75, 72], [2.7, 74], [3.5, 67]],
];
type Note = [beat: number, note: number, duration: number, velocity: number];

function phrase(notes: Note[]): StudioClip {
  const events: TimedEvent[] = [];
  for (const [index, [beat, note, duration, velocity]] of notes.entries()) {
    const voice = { source: 'glasshouse', id: 'n' + index, note };
    events.push(
      { beat, event: { type: 'noteOn', ...voice, velocity } },
      { beat: beat + duration, event: { type: 'noteOff', ...voice } },
    );
  }
  return {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bars: 2,
      bpm: tempo,
      layers: [{ id: 'hand', events: events.sort((a, b) => a.beat - b.beat) }],
    },
  };
}

function percussion(bar: number, section: number): DrumHit[] {
  const start = 4 * bar;
  const hits: DrumHit[] = [];
  for (const beat of section === 2 ? [0, 1.55, 2.5, 3.7] : [0, 1.55, 2.5]) {
    if (section !== 0 || bar !== 0 || beat === 0)
      hits.push({ beat: start + beat, note: 36, velocity: beat === 0 ? 112 : 91 });
  }
  for (const beat of [1.012, 3.018]) {
    if (section !== 0 || bar !== 0 || beat > 2)
      hits.push({ beat: start + beat, note: 38, velocity: section === 2 ? 110 : 94 });
  }
  for (let eighth = 0; eighth < 8; eighth++) {
    const offbeat = eighth % 2 !== 0;
    if (section === 0 && offbeat) continue;
    hits.push({
      beat: start + eighth * 0.5 + (offbeat ? 0.025 : 0),
      note: eighth === 7 && section === 2 ? 46 : 42,
      velocity: offbeat ? 55 : 76,
    });
  }
  if (section === 2 && bar === 1)
    hits.push(
      { beat: start + 3.75, note: 45, velocity: 91 },
      { beat: start + 3.875, note: 43, velocity: 98 },
    );
  return hits;
}

function factory(id: string) {
  const patch = FACTORY_PRESETS.find((item) => item.id === id);
  if (!patch) throw Error('Missing sound for Glasshouse at Dusk: ' + id);
  return patch;
}

export function glasshouseScore(bank: UserInstrument): StudioState {
  const mallet = {
    ...applyUserInstrument(factory('factory-felt-voltage'), bank),
    name: 'Glasshouse · struck bells',
    cutoff: 8100,
    attack: 0.0015,
    release: 0.49,
    reverb: 0.25,
    delay: 0.13,
    delayDivision: 0.75,
    volume: 0.81,
  };
  const bells = {
    ...newTrack('synth', 'Kiln Bells · lead', mallet),
    id: 'bells', gain: 0.98, pan: -0.06,
  };
  const bass = {
    ...newTrack('synth', 'Pulse bass', {
      ...factory('factory-subduction'), attack: 0.012, release: 0.09, cutoff: 870, volume: 0.75,
    }),
    id: 'low', gain: 0.72,
  };
  const keys = {
    ...newTrack('synth', 'Wide suspended keys', {
      ...factory('factory-polar-drift'),
      attack: 0.28, release: 0.75, cutoff: 1420, volume: 0.64, reverb: 0.23,
    }),
    id: 'air', gain: 0.55, pan: 0.12,
  };
  const kit = {
    ...newTrack('drums', 'Broken kick and hats', factory('factory-prism-current')),
    id: 'kit', gain: 0.63,
  };
  const studio: StudioState = {
    ...emptyStudio(), masterGain: 0.87, tracks: [bells, bass, keys, kit], scenes: [],
  };

  for (const [section, name] of scenes.entries()) {
    const id = 's' + section;
    studio.scenes.push({ id, name, bars: 2 });
    studio.arrangement.push({ id: 'a' + section, sceneId: id, repeats: 1 });
    const lead: Note[] = [], low: Note[] = [], pad: Note[] = [], hits: DrumHit[] = [];
    for (let bar = 0; bar < 2; bar++) {
      const start = bar * 4;
      const chordIndex = (section * 2 + bar) % chords.length;
      const chord = chords[chordIndex];
      for (const [i, [beat, note]] of melody[chordIndex].entries()) {
        const accent = (i + section) % 3 === 0 ? 0.81 : 0.56;
        const onset = start + beat + (i % 2 ? 0.009 : 0);
        lead.push([onset, note, 0.24 + (i % 3) * 0.14, accent + (bar ? 0.045 : 0)]);
      }
      if (section > 0) lead.push([start + 3.06, chord[1] + 12, 0.18, 0.36]);
      for (const [i, beat] of [0, 0.72, 1.5, 2.5, 3.25].entries()) {
        if (section === 0 && bar === 0 && i % 2) continue;
        const bassNote = i === 4 ? chord[0] : chord[0] - 12;
        low.push([start + beat, bassNote, i === 0 ? 0.57 : 0.2, 0.7 - (i % 3) * 0.07]);
      }
      for (const [i, note] of chord.entries()) {
        const roll = i * 0.023;
        pad.push([start + roll, note, 3.54 - roll, 0.43 + (i % 2) * 0.05]);
      }
      hits.push(...percussion(bar, section));
    }
    bells.clips[id] = phrase(lead);
    bass.clips[id] = phrase(low);
    keys.clips[id] = phrase(pad);
    kit.clips[id] = { kind: 'drums', beats: 8, hits: hits.sort((a, b) => a.beat - b.beat) };
  }
  return studio;
}

export async function loadGlasshouse(signal?: AbortSignal) {
  return glasshouseScore(await loadKilnBells(signal));
}
