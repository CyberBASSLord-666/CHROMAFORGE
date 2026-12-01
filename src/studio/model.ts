import { parseGrains, type GrainSettings } from './granular';
import { parseClipLaunch, parseClipFollow, retainFollowTargets, validateFollowTargets, type ClipLaunch, type ClipFollow } from './clipLaunch';
import { parseClipGroove, type ClipGroove } from './clipGroove';
import { parseGrooves, type Groove } from '../loop/groove';
import { parseMonitorPatch, type MonitorPatch } from '../native/monitorPatch';
import { parseDrumRack, trackSampleIds, type DrumRack } from './drumRack';
import { TRACK_LIMIT } from './trackLimit';
import { parseFrozenTrack, FREEZE_POOL, type FrozenTrack } from './freeze';
import { parseLocators, type SongLocator } from './locators';
import { clonePatch } from '../model/userInstrument';
import { parseLinearRegions, type LinearRegion } from './linearRegions';
import {parseMidiDestination,type MidiDestination} from './midiDestination';
import { parseMixLanes, type MixLane } from './mixAutomation';
import { parseRoute, parseRouting, type StudioRouting, type TrackRoute } from './routing';
import type { ArrangementStep } from './arrangementStep';
import { parseSampleSlices, type SampleSlices } from './sampleSlices';
import { parseChannelSettings, type ChannelSettings } from './channelSettings';
import { parseConductor, type StudioConductor } from './conductor';
import { parseContinuity, type ClipContinuity } from './continuity';
import { emptyPhrase, parsePhrase, type Bars, type Phrase, type TimedEvent } from '../loop/phrase';
import { FACTORY_PRESETS, parsePatch } from '../model/presets';
import { bool, bounded, choice, newId, record, textField, type Patch } from '../model/types';

export type TrackKind = 'synth' | 'drums' | 'sample';
export interface SampleClip {
  launch?: ClipLaunch;
  granular?: GrainSettings;
  kind: 'sample';
  assetId: string;
  slices?: SampleSlices;
  trimStart?: number;
  trimEnd?: number;
  gain?: number;
  reverse?: boolean;
  transpose?: number;
}
export interface DrumHit {
  beat: number;
  note: number;
  velocity: number;
  duration?: number;
}
export type TimedDrumClip = {
  kind: 'drums';
  beats: number;
  hits: DrumHit[];
  steps?: never;
};
export type DrumClip = (
  | TimedDrumClip
  | { kind: 'drums'; steps: boolean[][]; hits?: never; beats?: never }
) & { launch?: ClipLaunch; groove?: ClipGroove };
export const DRUM_HIT_LIMIT = 16384;
export type StudioClip = (
  | { kind: 'synth'; phrase: Phrase; continuity?: ClipContinuity }
  | DrumClip
  | SampleClip
) & { launch?: ClipLaunch; groove?: ClipGroove };
export interface MidiProgram {
  program: number;
  bankMsb?: number;
  bankLsb?: number;
}
function parseMidiProgram(raw: unknown): MidiProgram {
  const data = record(raw);
  const midiByte = (value: unknown) => {
    const n = bounded(value, 0, 127, 'MIDI program or bank');
    if (!Number.isInteger(n)) throw Error('MIDI program and bank numbers must be integers');
    return n;
  };
  return {
    program: midiByte(data.program),
    ...(data.bankMsb === undefined ? {} : { bankMsb: midiByte(data.bankMsb) }),
    ...(data.bankLsb === undefined ? {} : { bankLsb: midiByte(data.bankLsb) }),
  };
}
export interface StudioTrack {
  nativeMonitor?: MonitorPatch;
  drumRack?: DrumRack;
  frozen?: FrozenTrack;
  regions?: LinearRegion[];
  midiOut?:MidiDestination;
  route?: TrackRoute;
  devices?: ChannelSettings;
  midiProgram?: MidiProgram;
  id: string;
  name: string;
  kind: TrackKind;
  patch: Patch;
  gain: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  clips: Record<string, StudioClip>;
}
export interface StudioScene {
  id: string;
  name: string;
  bars: Bars;
  follow?: ClipFollow;
}
export interface StudioAsset {
  id: string;
  name: string;
  mime: string;
  data: string;
}
export { stepBeats, type ArrangementStep } from './arrangementStep';
export interface StudioState {
  grooves?: Groove[];
  grooveAmount?: number;
  locators?: SongLocator[];
  automation?: MixLane[];
  routing?: StudioRouting;
  conductor?: StudioConductor;
  masterGain: number;
  tracks: StudioTrack[];
  scenes: StudioScene[];
  arrangement: ArrangementStep[];
  assets: StudioAsset[];
}
export { TRACK_LIMIT };
export const SCENE_LIMIT = 32,
  ARRANGEMENT_LIMIT = 64;
export const ASSET_BYTES = 2 * 1024 * 1024,
  ASSET_POOL_CHARS = 4 * 1024 * 1024,
  ASSET_LIMIT = 128;
export const SAMPLE_TYPES = [
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/mpeg',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/flac',
  'audio/x-flac',
  'audio/aac',
] as const;
export const DRUM_ROWS = ['Kick', 'Snare', 'Hi-hat', 'Clap'];
export const emptySteps = (): boolean[][] => DRUM_ROWS.map(() => Array<boolean>(16).fill(false));
export const emptyStudio = (): StudioState => ({
  masterGain: 1,
  scenes: [{ id: 'scene-1', name: 'Scene 1', bars: 2 }],
  tracks: [],
  arrangement: [],
  assets: [],
});
export function newTrack(kind: TrackKind, name: string, patch: Patch): StudioTrack {
  return {
    id: newId(),
    name,
    kind,
    patch: clonePatch(patch),
    gain: 0.72,
    pan: 0,
    mute: false,
    solo: false,
    clips: {},
  };
}

function id(value: unknown, label: string) {
  const key = textField(value, label, 96);
  if (!/^[a-zA-Z0-9_-]+$/.test(key) || Object.hasOwn(Object.prototype, key))
    throw Error('Invalid ' + label);
  return key;
}
function list(raw: unknown, limit: number, label: string) {
  if (!Array.isArray(raw) || raw.length > limit) throw Error('Invalid or oversized ' + label);
  return raw.map(record);
}
function unique(items: { id: string }[], label: string) {
  const ids = new Set(items.map((x) => x.id));
  if (ids.size !== items.length) throw Error('Duplicate ' + label + ' ID');
  return ids;
}
function parseBars(raw: unknown): Bars {
  if (raw !== 1 && raw !== 2 && raw !== 4 && raw !== 8) throw Error('Invalid scene length');
  return raw;
}
function parseDrums(c: Record<string, unknown>): DrumClip {
  if (c.hits !== undefined || c.beats !== undefined) {
    const beats = bounded(c.beats, 1, 32, 'percussion pattern length');
    if (c.steps !== undefined)
      throw Error('A drum clip must use either timed hits or a step pattern.');
    const hits = list(c.hits, DRUM_HIT_LIMIT, 'percussion hits')
      .map((h) => {
        const beat = bounded(h.beat, 0, beats, 'percussion beat');
        const note = bounded(h.note, 0, 127, 'percussion note'),
          velocity = bounded(h.velocity, 1, 127, 'percussion velocity');
        if (beat >= beats || !Number.isInteger(note) || !Number.isInteger(velocity))
          throw Error('Invalid percussion hit position, key or velocity.');
        const hit: DrumHit = { beat, note, velocity };
        if (h.duration !== undefined) {
          const duration = bounded(h.duration, Number.MIN_VALUE, 64, 'percussion duration');
          hit.duration = duration;
        }
        return hit;
      })
      .sort((a, b) => a.beat - b.beat);
    return { kind: 'drums', beats, hits };
  }
  if (!Array.isArray(c.steps) || c.steps.length !== 4) throw Error('Drum clips need four lanes');
  const steps = c.steps.map((row) => {
    if (!Array.isArray(row) || row.length !== 16 || row.some((v) => typeof v !== 'boolean'))
      throw Error('Drum lanes need sixteen on/off steps');
    return [...row] as boolean[];
  });
  return { kind: 'drums', steps };
}
export function parseStudio(value: unknown): StudioState {
  const raw = record(value);
  const grooves = raw.grooves === undefined ? undefined : parseGrooves(raw.grooves);
  const grooveIds = new Set(grooves?.map(groove => groove.id));
  const grooveControls = new Map<string, string>();
  const routing = raw.routing === undefined ? undefined : parseRouting(raw.routing);
  const scenes = list(raw.scenes, SCENE_LIMIT, 'scenes').map((s) => ({
    id: id(s.id, 'scene ID'),
    name: textField(s.name, 'scene name'),
    bars: parseBars(s.bars),
    ...(s.follow === undefined ? {} : { follow: parseClipFollow(s.follow) }),
  }));
  if (!scenes.length) throw Error('A Studio needs a scene');
  const sceneIds = unique(scenes, 'scene');
  for (const scene of scenes) validateFollowTargets(scene.follow, sceneIds);
  let encodedSize = 0;
  const assets = list(raw.assets, ASSET_LIMIT, 'sample pool').map((a) => {
    const data = a.data;
    if (
      typeof data !== 'string' ||
      !data.length ||
      data.length % 4 ||
      (encodedSize += data.length) > ASSET_POOL_CHARS ||
      data.length > Math.ceil(ASSET_BYTES / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
      (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) > ASSET_BYTES
    )
      throw Error('Invalid or oversized audio sample');
    return {
      id: id(a.id, 'sample ID'),
      name: textField(a.name, 'sample name', 180),
      mime: choice(a.mime, SAMPLE_TYPES, 'sample format'),
      data,
    };
  });
  const assetIds = unique(assets, 'sample');
  let events = 0;
  const tracks = list(raw.tracks, TRACK_LIMIT, 'tracks').map((t) => {
    const kind = choice(t.kind, ['synth', 'drums', 'sample'] as const, 'track type');
    const clips: Record<string, StudioClip> = {};
    for (const [scene, candidate] of Object.entries(record(t.clips))) {
      if (!sceneIds.has(scene)) throw Error('Clip refers to a missing scene');
      const c = record(candidate);
      if (c.kind !== kind) throw Error('Clip type must match its track');
      if (kind === 'synth') {
        const phrase = parsePhrase(c.phrase);
        for (const layer of phrase.layers) events += layer.events.length;
        if (events > 64000) throw Error('Studio exceeds 64,000 performance events');
        const continuity = parseContinuity(c.continuity, phrase);
        events += continuity?.releases.length ?? 0;
        if (events > 64000) throw Error('Studio exceeds 64,000 performance events');
        clips[scene] = { kind, phrase, ...(continuity ? { continuity } : {}) };
      } else if (kind === 'drums') {
        const drums = parseDrums(c);
        events += drums.hits?.length ?? 0;
        if (events > 64000) throw Error('Studio exceeds 64,000 performance events');
        clips[scene] = drums;
      } else {
        const assetId = id(c.assetId, 'clip sample');
        if (!assetIds.has(assetId)) throw Error('Clip refers to a missing audio sample');
        const clip: SampleClip = { kind, assetId };
        if (c.trimStart !== undefined)
          clip.trimStart = bounded(c.trimStart, 0, 1, 'sample trim start');
        if (c.trimEnd !== undefined) clip.trimEnd = bounded(c.trimEnd, 0, 1, 'sample trim end');
        if ((clip.trimStart ?? 0) >= (clip.trimEnd ?? 1))
          throw Error('Sample end must be after its start');
        if (c.gain !== undefined) clip.gain = bounded(c.gain, 0, 2, 'sample gain');
        if (c.reverse !== undefined) clip.reverse = bool(c.reverse, 'sample reverse');
        if (c.transpose !== undefined) {
          clip.transpose = bounded(c.transpose, -24, 24, 'sample transpose');
          if (!Number.isInteger(clip.transpose)) throw Error('Transpose must use whole semitones');
        }
        if (c.granular !== undefined) clip.granular = parseGrains(c.granular);
        if (c.slices !== undefined) clip.slices = parseSampleSlices(c.slices);
        clips[scene] = clip;
      }
      if (c.launch !== undefined) clips[scene].launch = parseClipLaunch(c.launch);
      if (c.groove !== undefined) {
        if (kind === 'sample') throw Error('Persistent grooves apply to melodic and drum clips.');
        const groove = parseClipGroove(c.groove);
        if (!grooveIds.has(groove.id)) throw Error('Clip refers to a missing project groove.');
        const controls = JSON.stringify([groove.timing, groove.velocity, groove.quantize]);
        if (grooveControls.has(groove.id) && grooveControls.get(groove.id) !== controls)
          throw Error('Clips assigned to one groove must share timing, velocity and quantization controls.');
        grooveControls.set(groove.id, controls);
        clips[scene].groove = groove;
      }
    }
    const populated = new Set(Object.keys(clips));
    for (const clip of Object.values(clips)) validateFollowTargets(clip.launch?.follow, populated);
    if (t.drumRack !== undefined && kind !== 'drums') throw Error('A sample drum rack belongs on a drum track.');
    const drumRack = t.drumRack === undefined ? [] : parseDrumRack(t.drumRack, assetIds);
    if(t.midiOut!==undefined && kind!=='synth')throw Error('Only melodic phrase tracks can send hardware MIDI.');
    return {
      ...(drumRack.length ? { drumRack } : {}),
      ...(t.nativeMonitor === undefined ? {} : {nativeMonitor: parseMonitorPatch(t.nativeMonitor)}),
      ...(t.frozen === undefined ? {} : { frozen: parseFrozenTrack(t.frozen) }),
      ...(t.regions === undefined
        ? {}
        : { regions: parseLinearRegions(t.regions, clips, { scenes }) }),
      ...(t.midiOut === undefined ? {} : { midiOut: parseMidiDestination(t.midiOut) }),
      ...(t.route === undefined ? {} : { route: parseRoute(t.route, routing) }),
      ...(t.midiProgram === undefined ? {} : { midiProgram: parseMidiProgram(t.midiProgram) }),
      ...(t.devices === undefined ? {} : { devices: parseChannelSettings(t.devices) }),
      id: id(t.id, 'track ID'),
      name: textField(t.name, 'track name'),
      kind,
      clips,
      patch: parsePatch(t.patch),
      gain: bounded(t.gain, 0, 1, 'track level'),
      pan: bounded(t.pan, -1, 1, 'track pan'),
      mute: bool(t.mute, 'mute'),
      solo: bool(t.solo, 'solo'),
    };
  });
  unique(tracks, 'track');
  if (tracks.reduce((n, t) => n + (t.frozen?.asset.bytes ?? 0), 0) > FREEZE_POOL)
    throw Error('Frozen tracks exceed the 96 MiB playback cache.');
  const arrangement = list(raw.arrangement, ARRANGEMENT_LIMIT, 'arrangement').map(
    (a): ArrangementStep => {
      const sceneId = id(a.sceneId, 'arrangement scene');
      if (!sceneIds.has(sceneId)) throw Error('Arrangement refers to a missing scene');
      const repeats = bounded(a.repeats, 1, 16, 'repeat count');
      if (!Number.isInteger(repeats)) throw Error('Repeat count must be a whole number');
      const beats = a.beats === undefined ? undefined : bounded(a.beats, 1e-6, 32, 'section beats');
      const launch = a.launch;
      if (launch !== undefined && launch !== 'restart' && launch !== 'continue')
        throw Error('Invalid scene launch mode.');
      return {
        id: id(a.id, 'step ID'),
        sceneId,
        repeats,
        ...(beats === undefined ? {} : { beats }),
        ...(launch === undefined ? {} : { launch }),
      };
    },
  );
  unique(arrangement, 'arrangement step');
  const automation =
    raw.automation === undefined
      ? []
      : parseMixLanes(raw.automation, new Set(tracks.map((t) => t.id)), tracks);
  return {
    ...(grooves === undefined ? {} : { grooves }),
    ...(raw.grooveAmount === undefined ? {} : { grooveAmount: bounded(raw.grooveAmount, 0, 1.3, 'global groove amount') }),
    ...(raw.locators === undefined ? {} : { locators: parseLocators(raw.locators) }),
    ...(automation.length ? { automation } : {}),
    ...(raw.conductor === undefined ? {} : { conductor: parseConductor(raw.conductor) }),
    ...(routing ? { routing } : {}),
    masterGain:
      raw.masterGain === undefined ? 1 : bounded(raw.masterGain, 0, 1.5, 'Studio master gain'),
    tracks,
    scenes,
    arrangement,
    assets,
  };
}
export function removeUnusedAssets(state: StudioState): StudioState {
  const used = new Set(state.tracks.flatMap(trackSampleIds));
  // Removing a Session source clip also removes its placements on the ruler.
  const tracks = state.tracks.map((track) => {
    const targets = new Set(Object.keys(track.clips));
    let clips = track.clips;
    for (const [id, clip] of Object.entries(track.clips)) {
      const follow = retainFollowTargets(clip.launch?.follow, targets);
      if (follow !== clip.launch?.follow) clips = { ...clips, [id]: { ...clip, launch: { ...clip.launch!, follow } } };
    }
    const t = clips === track.clips ? track : { ...track, clips };
    return t.regions?.some((r) => !t.clips[r.sceneId])
      ? { ...t, regions: t.regions.filter((r) => t.clips[r.sceneId]) }
      : t;
  });
  const targets = new Set(state.scenes.map(scene => scene.id));
  const scenes = state.scenes.map(scene => {
    const follow = retainFollowTargets(scene.follow, targets);
    return follow === scene.follow ? scene : { ...scene, follow };
  });
  return { ...state, tracks, scenes, assets: state.assets.filter((a) => used.has(a.id)) };
}
export function removeScene(state: StudioState, sceneId: string): StudioState {
  if (state.scenes.length === 1) return state;
  return removeUnusedAssets({
    ...state,
    scenes: state.scenes.filter((s) => s.id !== sceneId),
    arrangement: state.arrangement.filter((s) => s.sceneId !== sceneId),
    tracks: state.tracks.map((t) => {
      const clips = { ...t.clips };
      delete clips[sceneId];
      return { ...t, clips };
    }),
  });
}
export function moveStep(state: StudioState, index: number, delta: -1 | 1): StudioState {
  const dest = index + delta;
  if (
    index < 0 ||
    index >= state.arrangement.length ||
    dest < 0 ||
    dest >= state.arrangement.length
  )
    return state;
  const arrangement = [...state.arrangement];
  [arrangement[index], arrangement[dest]] = [arrangement[dest], arrangement[index]];
  return { ...state, arrangement };
}

function score(notes: [number, number, number, number][]): StudioClip {
  const phrase = emptyPhrase();
  const events: TimedEvent[] = [];
  notes.forEach(([beat, note, duration, velocity], i) => {
    const voice = { source: 'score', id: 'n' + i, note };
    events.push(
      { beat, event: { type: 'noteOn', ...voice, velocity } },
      { beat: beat + duration, event: { type: 'noteOff', ...voice } },
    );
  });
  phrase.layers = [{ id: 'score', events: events.sort((a, b) => a.beat - b.beat) }];
  return { kind: 'synth', phrase };
}
function rhythm(patterns: string[]): StudioClip {
  return {
    kind: 'drums',
    steps: patterns.map((row) => [...row].map((c) => c === 'x')),
  };
}
export function demoStudio(): StudioState {
  const scenes: StudioScene[] = ['Pulse', 'Lift', 'Afterglow'].map((name, i) => ({
    name,
    id: 'scene-' + i,
    bars: 2,
  }));
  const [a, b, c] = scenes.map((s) => s.id);
  const bass = newTrack('synth', 'Subduction', FACTORY_PRESETS[1]);
  bass.gain = 0.73;
  bass.clips[a] = score([
    [0, 48, 0.74, 0.9],
    [1.5, 48, 0.34, 0.65],
    [2.5, 55, 0.45, 0.75],
    [3.5, 50, 0.3, 0.72],
    [4, 44, 1.2, 0.85],
    [6, 51, 0.7, 0.7],
    [7, 46, 0.48, 0.8],
  ]);
  bass.clips[b] = score([
    [0, 48, 0.75, 0.9],
    [1, 60, 0.4, 0.65],
    [2, 55, 1, 0.82],
    [3.5, 51, 0.3, 0.77],
    [4, 46, 0.7, 0.9],
    [5, 58, 0.36, 0.65],
    [6, 53, 0.7, 0.7],
    [7.25, 50, 0.5, 0.8],
  ]);
  const keys = newTrack('synth', 'Glass Orchard', FACTORY_PRESETS[2]);
  keys.gain = 0.62;
  keys.pan = 0.18;
  keys.clips[b] = score(
    [60, 67, 70, 75, 68, 72, 79, 70].map((n, i) => [i + 0.5, n, 0.28, i % 2 ? 0.7 : 0.83]),
  );
  keys.clips[c] = score([
    [0, 60, 1.55, 0.68],
    [0, 67, 1.55, 0.6],
    [0, 70, 1.55, 0.54],
    [4, 56, 2, 0.7],
    [4, 63, 2, 0.64],
    [4, 67, 2, 0.58],
  ]);
  const drums = newTrack('drums', 'Circuit kit', FACTORY_PRESETS[0]);
  drums.gain = 0.66;
  drums.clips[a] = rhythm([
    'x-------x-x-----',
    '----x-------x---',
    'x-x-x-x-x-x-x-x-',
    '----------------',
  ]);
  drums.clips[b] = rhythm([
    'x-----x-x-----x-',
    '----x-------x--x',
    'x-xxx-x-x-xxx-xx',
    '------------x---',
  ]);
  drums.clips[c] = rhythm([
    'x-------x-------',
    '------------x---',
    '--x---x---x---x-',
    '----------------',
  ]);
  return {
    scenes,
    tracks: [drums, bass, keys],
    masterGain: 1,
    arrangement: [a, b, c, b].map((sceneId, i) => ({
      id: 'part-' + i,
      sceneId,
      repeats: 1,
    })),
    assets: [],
  };
}
