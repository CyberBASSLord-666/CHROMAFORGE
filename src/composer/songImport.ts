import { mpeParts } from './mpeImport';
import type { TimedEvent } from '../loop/phrase';
import type { SongLocator } from '../studio/locators';
import { CONDUCTOR_LIMITS, parseConductor, type StudioConductor } from '../studio/conductor';
import { phraseFingerprint } from '../studio/continuity';
import { FACTORY_PRESETS } from '../model/presets';
import type { ControlTarget } from '../model/types';
import { emptyPhrase, MAX_EVENTS, type Bars } from '../loop/phrase';
import { EXPORT_CC, PPQ } from '../loop/smf';
import {
  newTrack,
  parseStudio,
  DRUM_HIT_LIMIT,
  SCENE_LIMIT,
  TRACK_LIMIT,
  type DrumHit,
  type StudioState,
  type StudioTrack,
} from '../studio/model';
import { midiTrackWindowReader, readMidi, type MidiMessage } from './midiImport';

// Each row follows MIDI's eight-program General MIDI family order, wire values 0–127.
// The second row in each pair is a local synth interpretation of each playing role.
const GM = [
  [
    'Piano',
    'Acoustic Grand Piano|Bright Acoustic Piano|Electric Grand Piano|Honky-tonk Piano|Electric Piano 1|Electric Piano 2|Harpsichord|Clavinet',
    'Tape Upright|Felt Voltage|Velvet Tines|Tape Upright|Velvet Tines|Dusty Wurly|Hammer Dulcet|Short Clav',
  ],
  [
    'Chromatic percussion',
    'Celesta|Glockenspiel|Music Box|Vibraphone|Marimba|Xylophone|Tubular Bells|Dulcimer',
    'Glass Orchard|Courier Bell|Glass Beads|Ceramic Bowl|Cold Marimba|Dry Bamboo|Diver Bell|Hammer Dulcet',
  ],
  [
    'Organ',
    'Drawbar Organ|Percussive Organ|Rock Organ|Church Organ|Reed Organ|Accordion|Harmonica|Tango Accordion',
    'Drawbar Break|Drawbar Break|Drawbar Break|Chapel Stops|Air Harmonium|Harbor Reed|Harbor Reed|Air Harmonium',
  ],
  [
    'Guitar',
    'Nylon String Guitar|Steel String Guitar|Jazz Guitar|Clean Electric Guitar|Muted Electric Guitar|Overdriven Guitar|Distortion Guitar|Guitar Harmonics',
    'Thumb Piano|Bridge Pickup|Last Tram|Bridge Pickup|Short Clav|Iron String|Power Pair|Glass Beads',
  ],
  [
    'Bass',
    'Acoustic Bass|Fingered Electric Bass|Picked Electric Bass|Fretless Bass|Slap Bass 1|Slap Bass 2|Synth Bass 1|Synth Bass 2',
    'Cellar Strings|Octave Cabinet|Blunt Edge|Valve Walk|Basement Rubber|Carbon Copy|Subduction|Terminal Reese',
  ],
  [
    'Strings',
    'Violin|Viola|Cello|Contrabass|Tremolo Strings|Pizzicato Strings|Orchestral Harp|Timpani',
    'Bowed Mercury|Bowed Mercury|Cellar Strings|Cellar Strings|Slow Aurora|Bridge Pickup|Hammer Dulcet|Skin Drum',
  ],
  [
    'Ensemble',
    'String Ensemble 1|String Ensemble 2|Synth Strings 1|Synth Strings 2|Choir Aahs|Voice Oohs|Synth Voice|Orchestra Hit',
    'Bronze Section|Polar Drift|Tape Horizon|Sky Gate|Distant Choir|Silver Choir|Fault Choir|Substrate Hit',
  ],
  [
    'Brass',
    'Trumpet|Trombone|Tuba|Muted Trumpet|French Horn|Brass Section|Synth Brass 1|Synth Brass 2',
    'Salted Horn|Bronze Section|Blunt Edge|Harbor Reed|Salted Horn|Parade Brass|Parade Brass|Voltage Crown',
  ],
  [
    'Reed',
    'Soprano Sax|Alto Sax|Tenor Sax|Baritone Sax|Oboe|English Horn|Bassoon|Clarinet',
    'Harbor Reed|Harbor Reed|Salted Horn|Valve Walk|Harbor Reed|Salted Horn|Cellar Strings|Harbor Reed',
  ],
  [
    'Pipe',
    'Piccolo|Flute|Recorder|Pan Flute|Blown Bottle|Shakuhachi|Whistle|Ocarina',
    'Copper Wire|Harbor Reed|Copper Wire|Air Harmonium|Sea Lantern|Harbor Reed|Copper Wire|Sea Lantern',
  ],
  [
    'Synth lead',
    'Square Lead|Saw Lead|Calliope Lead|Chiff Lead|Charang Lead|Voice Lead|Fifths Lead|Bass and Lead',
    'Copper Wire|Cobalt Stack|Drawbar Break|Raster Sweep|Iron String|Harbor Reed|Power Pair|Voltage Crown',
  ],
  [
    'Synth pad',
    'New Age Pad|Warm Pad|Polysynth Pad|Choir Pad|Bowed Pad|Metallic Pad|Halo Pad|Sweep Pad',
    'Polar Drift|Room Tone|Prism Current|Silver Choir|Folded Light|Tape Horizon|Sky Gate|Slow Aurora',
  ],
  [
    'Synth effects',
    'Rain|Soundtrack|Crystal|Atmosphere|Brightness|Goblins|Echoes|Sci-Fi',
    'Lunar Dust|Slow Aurora|Glass Orchard|Moth Wing|Folded Light|Fault Choir|Inlet Current|Neon Feedback',
  ],
  [
    'World instruments',
    'Sitar|Banjo|Shamisen|Koto|Kalimba|Bagpipe|Fiddle|Shanai',
    'Hammer Dulcet|Short Clav|Bridge Pickup|Hammer Dulcet|Thumb Piano|Harbor Reed|Bowed Mercury|Harbor Reed',
  ],
  [
    'Pitched percussion',
    'Tinkle Bell|Agogo|Steel Drums|Woodblock|Taiko Drum|Melodic Tom|Synth Drum|Reverse Cymbal',
    'Courier Bell|Ferro Rod|Ceramic Bowl|Dry Bamboo|Skin Drum|Skin Drum|Loading Dock|Paper Hats',
  ],
  [
    'Sound effects',
    'Guitar Fret Noise|Breath Noise|Seashore|Bird Tweet|Telephone Ring|Helicopter|Applause|Gunshot',
    'Neon Feedback|Moth Wing|Lunar Dust|Diver Bell|Courier Bell|Loading Dock|Paper Hats|Substrate Hit',
  ],
] as const;
const presetByName = new Map(FACTORY_PRESETS.map((p) => [p.name, p]));
const presetById = new Map(FACTORY_PRESETS.map((p) => [p.id, p]));
const programs = GM.flatMap(([family, names, patches]) =>
  names
    .split('|')
    .map((name, i) => ({ family, name, patchId: presetByName.get(patches.split('|')[i])!.id })),
);
const channelControls = new Map<number, ControlTarget>([
  [74, 'cutoff'],
  [71, 'resonance'],
  [91, 'reverb'],
  [93, 'chorus'],
]);
const knownCC = new Map(
  Object.entries(EXPORT_CC).map(([target, cc]) => [cc, target as ControlTarget]),
);
type Kind = 'synth' | 'drums';
export interface SongImportPart {
  id: string;
  name: string;
  channel: number;
  noteCount: number;
  program: number;
  programName: string;
  family: string;
  kind: Kind;
  patchId: string;
  unmappedDrums: number;
  programChanges: number;
}
export interface SongPartChoice {
  id: string;
  kind: Kind;
  patchId: string;
}
interface ChannelInput {
  mpeEvents?: TimedEvent[];
  local: MidiMessage[];
  shared: MidiMessage[];
  automation: MidiMessage[];
  pan: number;
  unsupported: Set<number>;
  movingPan: boolean;
  labelled: Set<number>;
}
export interface SongImportPreview {
  liveSource?: string;
  locators?: SongLocator[];
  parts: SongImportPart[];
  bars: number;
  scenes: number;
  tempo: number;
  sourceTempo: number;
  tempoChanges: number;
  conductor: StudioConductor;
  sourceTempoError?: string;
  nonFourFour: boolean;
  warnings: string[];
  /** Parsed sources are retained so changing voices or track selection never rereads a file. */
  sources: Map<string, ChannelInput>;
  sceneBars: Bars[];
}
const isOn = (m: MidiMessage) => m.kind === 9 && m.b > 0;
const isOff = (m: MidiMessage) => m.kind === 8 || (m.kind === 9 && m.b === 0);
function layout(bars: number): Bars[] {
  if (bars > SCENE_LIMIT * 8)
    throw Error(
      'This song exceeds 256 four-beat bars. Export a shorter MIDI file from your sequencer.',
    );
  const result: Bars[] = [];
  let rest = bars;
  while (rest > 0) {
    const size =
      result.length === SCENE_LIMIT - 1
        ? ([1, 2, 4, 8] as const).find((n) => n >= rest)!
        : ([8, 4, 2, 1] as const).find((n) => n <= rest)!;
    result.push(size);
    rest -= size;
  }
  return result;
}
function merge(a: MidiMessage[], b: MidiMessage[]): MidiMessage[] {
  if (!a.length) return b;
  if (!b.length) return a;
  const out: MidiMessage[] = [];
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length)
    out.push(j >= b.length || (i < a.length && a[i].beat <= b[j].beat) ? a[i++] : b[j++]);
  return out;
}
function upperBeat(messages: MidiMessage[], beat: number): number {
  let lo = 0,
    hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (messages[mid].beat <= beat) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function lastAt(messages: MidiMessage[], beat: number): MidiMessage | undefined {
  return messages[upperBeat(messages, beat) - 1];
}
const cleanName = (s: string) =>
  s
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .trim()
    .slice(0, 88);
interface Shared {
  messages: MidiMessage[];
  programs: MidiMessage[];
  changes: number[];
  pan: MidiMessage[];
}
export function previewMidiSong(bytes: Uint8Array): SongImportPreview {
  return previewParsedSong(readMidi(bytes));
}

export function previewParsedSong(song: ReturnType<typeof readMidi>, liveSource?: string): SongImportPreview {
  const parts: SongImportPart[] = [],
    sources = new Map<string, ChannelInput>(),
    warnings: string[] = [];
  const shared = new Map<string, Shared>(),
    global: MidiMessage[] = [];
  const voiced: {
    mpeEvents?: TimedEvent[];
    drumKit?: boolean;
    index: number;
    channel: number;
    port: number;
    name: string;
    messages: MidiMessage[];
    labelled: Set<number>;
  }[] = [];
  let lastAttack = 0;
  for (const [index, p] of mpeParts(song.parts).entries()) {
    const channels = new Map<number, MidiMessage[]>();
    for (const m of p.messages) {
      const address = (m.port ?? 0) * 16 + (p.mpeManager ?? m.channel);
      let list = channels.get(address);
      if (!list) {
        list = [];
        channels.set(address, list);
      }
      list.push(m);
      if (isOn(m)) lastAttack = Math.max(lastAttack, m.beat);
    }
    for (const [address, list] of channels) {
      const ch = address % 16,
        port = Math.floor(address / 16);
      if (list.some(isOn))
        voiced.push({
          mpeEvents: p.mpeEvents ?? p.identifiedNotes,
          drumKit: p.drumKit,
          index: p.index ?? index,
          channel: ch,
          port,
          name: cleanName(p.name),
          messages: list,
          labelled: new Set(p.automationCCs),
        });
      else if (p.name === 'CHROMAFORGE automation') {
        for (const m of list)
          if (m.kind === 11 && knownCC.has(m.a))
            global.push({ ...m, automation: knownCC.get(m.a) });
      } else {
        const key = port + '/' + ch;
        let group = shared.get(key);
        if (!group) {
          group = { messages: [], programs: [], changes: [0], pan: [] };
          shared.set(key, group);
        }
        for (const m of list) if (!isOff(m)) group.messages.push(m);
      }
    }
  }
  const partCount = new Map<number, number>();
  for (const v of voiced) partCount.set(v.index, 1 + (partCount.get(v.index) ?? 0));
  const bars = Math.max(1, Math.ceil(song.beats / 4), Math.floor(lastAttack / 4) + 1),
    sceneBars = layout(bars);
  for (const g of shared.values()) {
    g.messages.sort((a, b) => a.beat - b.beat);
    for (const m of g.messages) {
      if (m.kind === 12) {
        g.changes.push(
          g.changes.at(-1)! + (g.programs.length && g.programs.at(-1)!.a !== m.a ? 1 : 0),
        );
        g.programs.push(m);
      }
      if (m.kind === 11 && m.a === 10) g.pan.push(m);
    }
  }
  global.sort((a, b) => a.beat - b.beat);
  for (const item of voiced) {
    const { channel, name, messages, port, labelled } = item,
      first = messages.find(isOn)!;
    const other = shared.get(port + '/' + channel),
      id = 'm' + item.index + 'p' + port + 'c' + channel;
    const getInitial = (candidates: MidiMessage[] | undefined, kind: number, a?: number) => {
      let last = candidates && lastAt(candidates, first.beat);
      for (const m of messages) {
        if (m === first) break;
        if (m.kind === kind && (a === undefined || m.a === a) && (!last || m.beat >= last.beat))
          last = m;
      }
      return last;
    };
    const selected = getInitial(other?.programs, 12)?.a ?? 0;
    const gm = programs[selected];
    const isDrums = !!item.drumKit || ((!item.mpeEvents || !!liveSource) && (channel === 9 || /\b(drums?|drumkit|drum kit|percussion)\b/i.test(name)));
    let programChanges = 0,
      unmappedDrums = 0,
      noteCount = 0,
      started = false;
    const unsupported = new Set<number>();
    let movingPan = (other?.pan.at(-1)?.beat ?? -1) > first.beat;
    for (const m of messages) {
      if (isOn(m)) {
        started = true;
        noteCount++;
        if (m.a < 35 || m.a > 81) unmappedDrums++;
      }

      if (m.kind === 11 && m.a === 10 && started) movingPan = true;
      if (
        m.kind === 11 &&
        ![0, 1, 7, 10, 11, 32, 64, 6, 38, 100, 101, 120, 123].includes(m.a) &&
        !channelControls.has(m.a) &&
        !labelled.has(m.a)
      )
        unsupported.add(m.a);
    }
    const localPrograms = messages.filter((m) => m.kind === 12);
    let localIndex = 0;
    for (const m of messages) {
      if (m === first) break;
      if (m.kind === 12) localIndex++;
    }
    // Program events on a note-free setup track precede same-tick messages
    // on the voiced track. Count changes only after its opening sound.
    const sharedPrograms = other?.programs ?? [];
    let sharedIndex = other ? upperBeat(sharedPrograms, first.beat) : 0,
      activeProgram = selected;
    const consumeShared = (until: number) => {
      if (sharedIndex === until) return;
      if (sharedPrograms[sharedIndex].a !== activeProgram) programChanges++;
      // Count changes in long controller-only tracks in constant time per range.
      programChanges += other!.changes[until] - other!.changes[sharedIndex + 1];
      activeProgram = sharedPrograms[until - 1].a;
      sharedIndex = until;
    };
    for (; localIndex < localPrograms.length; localIndex++) {
      const m = localPrograms[localIndex];
      consumeShared(upperBeat(sharedPrograms, m.beat));
      if (m.a !== activeProgram) {
        activeProgram = m.a;
        programChanges++;
      }
    }
    consumeShared(sharedPrograms.length);
    const pan = getInitial(other?.pan, 11, 10)?.b ?? 64;
    sources.set(id, {
      mpeEvents: item.mpeEvents,
      local: messages,
      shared: other?.messages ?? [],
      automation: global,
      labelled,
      unsupported,
      movingPan,
      pan: (pan - 64) / (pan < 64 ? 64 : 63),
    });
    const baseName = !name || /^Track \d+$/.test(name) ? (isDrums ? 'GM drums' : gm.name) : name;
    const trackName =
      (partCount.get(item.index) ?? 0) > 1
        ? baseName.slice(0, 78) + ' · Ch ' + (channel + 1)
        : baseName;
    parts.push({
      id,
      name: trackName,
      channel: channel + 1,
      noteCount,
      program: selected,
      programName: gm.name,
      family: gm.family,
      kind: isDrums ? 'drums' : 'synth',
      patchId: gm.patchId,
      unmappedDrums,
      programChanges,
    });
  }
  if (song.invalidMeterEvents)
    throw Error(
      'The file contains an unsupported MIDI time signature. Use a positive numerator, a denominator up to 128, and a valid notation unit.',
    );
  const tempoMarkers = effectiveMarkers(song.tempos, { beat: 0, bpm: 120 });
  const meterMarkers = effectiveMarkers(song.meters, { beat: 0, numerator: 4, denominator: 4 });
  const sourceTempo = tempoMarkers[0].bpm;
  const tempo = Math.max(30, Math.min(300, Math.round(sourceTempo)));
  const tempoChanges = tempoMarkers.slice(1).filter((t, i) => t.bpm !== tempoMarkers[i].bpm).length;
  const sourceTempoError = song.invalidTempoEvents
    ? 'The file contains an invalid MIDI tempo.'
    : tempoMarkers.length > CONDUCTOR_LIMITS.markers
      ? 'The file contains more than 2,048 tempo markers.'
      : tempoMarkers.some((t) => t.bpm < CONDUCTOR_LIMITS.minBpm || t.bpm > CONDUCTOR_LIMITS.maxBpm)
        ? 'The source tempo falls outside 10–1,000 BPM.'
        : undefined;
  const endBeat = song.beats > lastAttack ? song.beats : lastAttack + 1 / song.ppq;
  const conductor = parseConductor({
    tempo: sourceTempoError ? [] : tempoMarkers,
    meter: meterMarkers,
    endBeat,
    sourcePpq: song.ppq,
  });
  if (song.ignoredSysex)
    warnings.push('Device-specific SysEx messages are omitted. Studio uses its local instruments.');
  if (sourceTempoError)
    warnings.push(sourceTempoError + ' Keep project tempo to import the original beat positions.');
  if (parts.some((p) => p.programChanges))
    warnings.push(
      'Some parts change program after their first note. Each Studio track uses its selected sound for the full song.',
    );
  if (parts.some((p) => p.kind === 'drums' && p.unmappedDrums))
    warnings.push(
      'Percussion outside GM notes 35–81 uses a fallback drum sound; its note numbers are retained.',
    );
  if (sceneBars.length > 1)
    warnings.push(
      'Held notes follow adjacent imported scenes in Arrange. Launch a scene on its own to hear its starting notes.',
    );
  if (parts.length > TRACK_LIMIT)
    warnings.push(`Select up to ${TRACK_LIMIT} parts. Only the selected tracks will enter Studio.`);
  const arrangedBars = sceneBars.reduce<number>((n, x) => n + x, 0);
  if (arrangedBars * 4 > song.beats + 1e-8)
    warnings.push(
      'The last scene has editable space beyond the song end. Arrangement playback stops at the source length.',
    );
  if ([...sources.values()].some((s) => s.movingPan))
    warnings.push(
      'Studio retains the opening pan. Later MIDI pan changes cannot be automated on the mixer.',
    );
  const unsupported = new Set([...sources.values()].flatMap((s) => [...s.unsupported]));
  if (unsupported.size)
    warnings.push(
      'Unassigned controllers are omitted: ' +
        [...unsupported]
          .sort((a, b) => a - b)
          .map((n) => 'CC' + n)
          .join(', ') +
        '.',
    );
  if (song.locatorOverflow)
    warnings.push('The first 512 named MIDI markers were imported as song locators.');
  return {
    ...(liveSource ? { liveSource } : {}),
    ...(song.locators?.length
      ? { locators: song.locators.map((entry, i) => ({ ...entry, id: 'midi-marker-' + i })) }
      : {}),
    parts,
    bars,
    scenes: sceneBars.length,
    sceneBars,
    sources,
    tempo,
    sourceTempo,
    conductor,
    ...(sourceTempoError ? { sourceTempoError } : {}),
    tempoChanges,
    nonFourFour: song.varyingMeter,
    warnings,
  };
}
/** Concurrent SMF metadata can contain several changes on one tick. The final
 * event on that tick governs the following time interval. */
function effectiveMarkers<T extends { beat: number }>(markers: T[], initial: T): T[] {
  const result = [initial];
  for (const marker of markers) {
    if (result[result.length - 1].beat === marker.beat) result[result.length - 1] = marker;
    else result.push(marker);
  }
  return result;
}

function applyChannelSetup(track: StudioTrack, messages: MidiMessage[], warnings: string[]) {
  let sounding = false,
    program = 0,
    hasProgram = false;
  let msb: number | undefined,
    lsb: number | undefined,
    bankMsb: number | undefined,
    bankLsb: number | undefined;
  let volume = 127,
    expression = 127,
    level = 1,
    movingLevel = false;
  let rpnHi = 127,
    rpnLo = 127,
    semitones = 2,
    cents = 0,
    openingBend = 2,
    movingBend = false;
  let nonstandardFine = false,
    otherDataEntry = false;
  for (const m of messages) {
    if (isOn(m) && !sounding) {
      sounding = true;
      level = (volume * expression) / (127 * 127);
      openingBend = semitones + cents / 100;
      continue;
    }
    if (m.kind === 12 && !sounding) {
      // Bank selectors are pending until a program change actually applies them.
      hasProgram = true;
      program = m.a;
      bankMsb = msb;
      bankLsb = lsb;
    }
    if (m.kind !== 11) continue;
    if (m.a === 0) msb = m.b;
    else if (m.a === 32) lsb = m.b;
    else if (m.a === 7 || m.a === 11) {
      const old = volume * expression;
      if (m.a === 7) volume = m.b;
      else expression = m.b;
      if (sounding && old !== volume * expression) movingLevel = true;
    } else if (m.a === 101) rpnHi = m.b;
    else if (m.a === 100) rpnLo = m.b;
    else if (m.a === 98 || m.a === 99) {
      rpnHi = 127;
      rpnLo = 127;
    } else if (m.a === 6 || m.a === 38) {
      if (rpnHi !== 0 || rpnLo !== 0) {
        otherDataEntry = true;
        continue;
      }
      const previous = semitones + cents / 100;
      if (m.a === 6) semitones = m.b;
      else {
        nonstandardFine ||= m.b > 99;
        cents = Math.min(99, m.b);
      }
      if (sounding && previous !== semitones + cents / 100) movingBend = true;
    }
  }
  if (track.kind === 'drums') {
    track.gain *= level;
    if (movingLevel)
      warnings.push(
        track.name +
          ' uses its opening channel volume and expression. Later drum level changes cannot be automated.',
      );
    return;
  }
  // Without an explicit program change, GM starts on program zero in bank zero.
  track.midiProgram = {
    program,
    ...(hasProgram && bankMsb !== undefined ? { bankMsb } : {}),
    ...(hasProgram && bankLsb !== undefined ? { bankLsb } : {}),
  };
  track.patch.bendRange = Math.min(24, Math.max(1, openingBend));
  if (track.patch.bendRange !== openingBend || nonstandardFine)
    warnings.push(
      track.name +
        ' uses the nearest supported bend sensitivity (1–24 semitones, fine adjustment up to 99 cents).',
    );
  if (movingBend)
    warnings.push(
      track.name +
        ' keeps its opening bend sensitivity; later RPN pitch-range changes are omitted.',
    );
  if (otherDataEntry)
    warnings.push(
      track.name +
        ' contains additional RPN/NRPN data entry that its Studio instrument cannot apply.',
    );
}
function expressiveMessages(
  input: ChannelInput,
  combined: MidiMessage[],
  level: number,
): MidiMessage[] {
  let volume = 127,
    expression = 127;
  const mapped: MidiMessage[] = [];
  const keys = new Uint32Array(128);
  let pedal = false;
  for (const m of combined) {
    if (m.kind !== 11) {
      if (isOn(m)) keys[m.a]++;
      if (isOff(m) && keys[m.a]) keys[m.a]--;
      mapped.push(m);
      continue;
    }
    if (m.a === 120 || m.a === 123) {
      // All Notes Off respects the pedal. All Sound Off also releases its latched
      // voices, then restores the pedal position for notes played afterwards.
      if (m.a === 120 && pedal) mapped.push({ ...m, a: 64, b: 0 });
      for (let n = 0; n < keys.length; n++) {
        for (let i = 0; i < keys[n]; i++) mapped.push({ ...m, kind: 8, a: n, b: 0 });
        keys[n] = 0;
      }
      if (m.a === 120 && pedal) mapped.push({ ...m, a: 64, b: 127 });
      continue;
    }
    if (m.a === 64) pedal = m.b >= 64;
    let target: ControlTarget | undefined,
      value = m.b / 127;
    if (input.labelled.has(m.a)) target = knownCC.get(m.a);
    else if (m.a === 7 || m.a === 11) {
      if (m.a === 7) volume = m.b;
      else expression = m.b;
      target = 'volume';
      value = level * (volume / 127) * (expression / 127);
    } else target = channelControls.get(m.a);
    if (target) mapped.push({ ...m, automation: target, value });
    else if (m.a === 64 || m.a === 1) mapped.push(m);
  }
  return merge(input.automation, mapped);
}
function drumClips(
  track: StudioTrack,
  input: ChannelInput,
  scenes: StudioState['scenes'],
  messages: string[],
): number {
  const held = new Map<number, { hits: DrumHit[]; times: number[]; next: number }>();
  let index = 0,
    start = 0,
    count = 0,
    zeroLength = 0;
  for (const m of input.local) {
    if (isOff(m)) {
      const q = held.get(m.a);
      if (!q) continue;
      const i = q.next++,
        duration = m.beat - q.times[i];
      if (duration > 64)
        throw Error(
          'A drum release exceeds 64 beats. Choose a synth track or shorten the drum note in your sequencer.',
        );
      if (duration <= 0) zeroLength++;
      q.hits[i].duration = duration || 1 / PPQ;
      if (q.next === q.hits.length) held.delete(m.a);
      continue;
    }
    if (!isOn(m)) continue;
    while (index < scenes.length && m.beat >= start + scenes[index].bars * 4) {
      start += scenes[index++].bars * 4;
    }
    const scene = scenes[index];
    if (!scene) throw Error('A drum hit falls outside the arrangement.');
    let clip = track.clips[scene.id];
    if (!clip) clip = track.clips[scene.id] = { kind: 'drums', beats: scene.bars * 4, hits: [] };
    if (clip.kind !== 'drums' || !clip.hits) throw Error('Invalid drum clip.');
    if (clip.hits.length >= DRUM_HIT_LIMIT)
      throw Error('An imported drum clip exceeds 16,384 hits.');
    const hit: DrumHit = { beat: m.beat - start, note: m.a, velocity: m.b };
    clip.hits.push(hit);
    count++;
    let q = held.get(m.a);
    if (!q) {
      q = { hits: [], times: [], next: 0 };
      held.set(m.a, q);
    }
    q.hits.push(hit);
    q.times.push(m.beat);
  }
  if (zeroLength)
    messages.push(
      track.name +
        ' has ' +
        zeroLength +
        ' zero-length drum stroke(s); their MIDI releases use one export tick.',
    );
  return count;
}
export function buildStudioSong(
  preview: SongImportPreview,
  choices: SongPartChoice[],
  bpm: number,
  tempoPolicy: 'source' | 'project' = 'source',
): { studio: StudioState; warnings: string[] } {
  if (tempoPolicy !== 'source' && tempoPolicy !== 'project')
    throw Error('Choose a Studio tempo policy.');
  if (tempoPolicy === 'source' && preview.sourceTempoError)
    throw Error(preview.sourceTempoError + ' Choose project tempo.');
  if (!Number.isInteger(bpm) || bpm < 30 || bpm > 300)
    throw Error('Choose a whole-number Studio tempo from 30 to 300 BPM.');
  if (
    !choices.length ||
    choices.length > TRACK_LIMIT ||
    new Set(choices.map((c) => c.id)).size !== choices.length
  )
    throw Error(`Select 1–${TRACK_LIMIT} distinct parts.`);
  const studio: StudioState = {
    ...(preview.locators?.length ? { locators: preview.locators } : {}),
    masterGain: 1,
    conductor: {
      ...preview.conductor,
      tempo: tempoPolicy === 'source' ? preview.conductor.tempo : [],
    },
    scenes: preview.sceneBars.map((bars, i) => ({
      id: 'midi-scene-' + (i + 1),
      name: 'Scene ' + (i + 1),
      bars,
    })),
    tracks: [],
    assets: [],
    arrangement: [],
  };
  studio.arrangement = studio.scenes.map((s, i) => ({
    id: 'midi-step-' + (i + 1),
    sceneId: s.id,
    repeats: 1,
  }));
  const warnings = [...preview.warnings];
  let events = 0,
    carried = 0;
  for (const c of choices) {
    const part = preview.parts.find((p) => p.id === c.id),
      input = preview.sources.get(c.id);
    if (!part || !input || (c.kind !== 'synth' && c.kind !== 'drums'))
      throw Error('Choose a part from the MIDI preview.');
    const patch = c.kind === 'drums' ? FACTORY_PRESETS[0] : presetById.get(c.patchId);
    if (!patch) throw Error('Choose an available factory sound for ' + part.name + '.');
    const track = newTrack(c.kind, part.name, patch);
    track.pan = input.pan;
    const combined = merge(input.shared, input.local);
    const setup = input.mpeEvents ? combined.filter(m => isOn(m) ||
      (m.channel === part.channel-1 && (m.kind !== 11 || ![6,38,100,101].includes(m.a)))) : combined;
    applyChannelSetup(track, setup, warnings);
    if (c.kind === 'drums') {
      events += drumClips(track, input, studio.scenes, warnings);
      if (part.unmappedDrums)
        warnings.push(
          part.name + ' uses a fallback percussion sound for ' + part.unmappedDrums + ' hit(s).',
        );
    } else {
      let mpeEvents = input.mpeEvents;
      if (mpeEvents) {
        const extra = expressiveMessages(input, setup, patch.volume)
          .filter(m => m.automation && (input.automation.includes(m) ||
            (!input.labelled.has(m.a) && (m.a === 7 || m.a === 11))))
          .map((m): TimedEvent => ({beat:m.beat, event:{type:'automation', source:'mpe-mixer',
            target:m.automation!, value:m.value ?? m.b/127}}));
        mpeEvents = [...mpeEvents, ...extra].sort((a,b)=>a.beat-b.beat);
      }
      const reader = midiTrackWindowReader(
        { name: part.name, mpeEvents, messages: mpeEvents ? combined : expressiveMessages(input, combined, patch.volume) },
        0,
      );
      let start = 0;
      for (const scene of studio.scenes) {
        const result = reader(
          start,
          scene.bars * 4,
          false,
          Math.min(MAX_EVENTS, 64000 - events),
          scene === studio.scenes.at(-1),
        );
        start += scene.bars * 4;
        if (
          !result.expressionChanges &&
          !result.boundary.releases.length &&
          !result.layer.events.some((x) => x.event.type === 'noteOn')
        )
          continue;
        events += result.layer.events.length + result.boundary.releases.length;
        carried += result.reattacks;
        const phrase = { ...emptyPhrase(), bars: scene.bars, bpm, layers: [result.layer] };
        track.clips[scene.id] = {
          kind: 'synth',
          phrase,
          continuity: {
            ...result.boundary,
            chain: track.id,
            index: studio.scenes.indexOf(scene),
            fingerprint: phraseFingerprint(phrase),
          },
        };
      }
    }
    if (events > 64000)
      throw Error(
        'Selected parts exceed the Studio limit of 64,000 events. Select fewer parts or shorten the file.',
      );
    studio.tracks.push(track);
  }
  if (carried)
    warnings.push(
      carried +
        ' held note transition(s) continue across adjacent imported scenes. Launching a scene alone restarts its held notes.',
    );
  return { studio: parseStudio(studio), warnings };
}
