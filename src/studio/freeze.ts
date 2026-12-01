import { parseNativePrint, type NativePrint } from '../native/print';
import { trackSampleIds } from './drumRack';
import { parseTimelineAsset, type TimelineAsset, type TimelineState } from '../timeline/model';
import { record, bounded } from '../model/types';
import { Sha256 } from '../timeline/digest';
import { arrangementEndBeat, studioBeatToSeconds } from './conductor';
import type { StudioState, StudioTrack } from './model';

export interface FrozenTrack {
  asset: TimelineAsset;
  sourceKey: string;
  bpm: number;
  /** New caches tap the source before the mixer. The stereo WAV container can
   * carry mono PCM; restore that channel layout before inserts and panning.
   * Untagged caches retain the legacy stereo interpretation. */
  sourceChannels?: 1 | 2;
  nativeInsert?: { plugin: NativePrint; latencyFrames: number; bypass: boolean };
}
export const freezeBufferKey = (frozen: FrozenTrack) =>
  frozen.asset.id + ':' + (frozen.sourceChannels ?? 2);
export const FREEZE_SECONDS = 120;
export const FREEZE_TAIL = 12;
export const FREEZE_POOL = 96 * 1024 * 1024;
export function collectProjectAudio(project: {
  studio: StudioState;
  timeline: TimelineState;
}): TimelineAsset[] {
  const assets = new Map(project.timeline.assets.map((asset) => [asset.id, asset]));
  for (const t of project.studio.tracks)
    if (t.frozen) {
      const asset = t.frozen.asset;
      const existing = assets.get(asset.id);
      if (
        existing &&
        (asset.bytes !== existing.bytes ||
          asset.sampleRate !== existing.sampleRate ||
          asset.channels !== existing.channels ||
          asset.frames !== existing.frames)
      )
        throw Error('Two audio references disagree about the same WAV.');
      if (!existing) assets.set(asset.id, asset);
    }
  return [...assets.values()];
}
export function parseFrozenTrack(raw: unknown): FrozenTrack {
  const v = record(raw),
    asset = parseTimelineAsset(v.asset);
  if (typeof v.sourceKey !== 'string' || !/^[0-9a-f]{64}$/.test(v.sourceKey))
    throw Error('Invalid frozen track source signature.');
  if (
    asset.sampleRate !== 44100 ||
    asset.channels !== 2 ||
    asset.bytes !== asset.frames * 8 + 58 ||
    asset.duration > FREEZE_SECONDS
  )
    throw Error('Choose a stereo 44.1 kHz float WAV cache of up to two minutes.');
  const frozen: FrozenTrack = {
    asset,
    sourceKey: v.sourceKey,
    bpm: bounded(v.bpm, 30, 300, 'freeze tempo'),
  };
  if (v.sourceChannels !== undefined) {
    if (v.sourceChannels !== 1 && v.sourceChannels !== 2)
      throw Error('Choose one or two frozen source channels.');
    frozen.sourceChannels = v.sourceChannels;
  }
  if (v.nativeInsert !== undefined) {
    const insert = record(v.nativeInsert);
    const plugin = parseNativePrint(insert.plugin);
    const latencyFrames = bounded(insert.latencyFrames, 0, 88200, 'native insert delay');
    if (
      plugin.kind !== 'effect' ||
      plugin.tail !== 0 ||
      frozen.sourceChannels === 1 ||
      !Number.isInteger(latencyFrames) ||
      typeof insert.bypass !== 'boolean'
    )
      throw Error('Invalid native track insert.');
    frozen.nativeInsert = { plugin, latencyFrames, bypass: insert.bypass };
  }
  return frozen;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
const signatures = new WeakMap<object, string>();
function objectSignature(value: object) {
  let key = signatures.get(value);
  if (!key) {
    const hash = new Sha256();
    hash.update(new TextEncoder().encode(JSON.stringify(canonical(value))));
    key = hash.finish();
    signatures.set(value, key);
  }
  return key;
}
const patchSignatures = new WeakMap<StudioTrack['patch'], string>();
const clipSignatures = new WeakMap<StudioTrack['clips'], string>();
function clipSourceSignature(clips: StudioTrack['clips']) {
  let key = clipSignatures.get(clips);
  if (!key) {
    // Session launch preferences do not change an Arrangement's audio source.
    // Removing only the new property preserves every pre-launch-format key.
    key = objectSignature(Object.fromEntries(Object.entries(clips).map(([id, clip]) => {
      const { launch: _launch, ...source } = clip;
      return [id, source];
    })));
    clipSignatures.set(clips, key);
  }
  return key;
}
function patchSignature(patch: StudioTrack['patch']) {
  let key = patchSignatures.get(patch);
  if (!key) {
    key = objectSignature({
      ...patch,
      userInstrument: patch.userInstrument && objectSignature(patch.userInstrument),
    });
    patchSignatures.set(patch, key);
  }
  return key;
}
const keys = new WeakMap<StudioState, Map<StudioTrack, { bpm: number; key: string }>>();
export function freezeSourceKey(studio: StudioState, track: StudioTrack, bpm: number) {
  let table = keys.get(studio);
  if (!table) {
    table = new Map();
    keys.set(studio, table);
  }
  const cached = table.get(track);
  if (cached?.bpm === bpm) return cached.key;
  const sampleIds = new Set(trackSampleIds(track));
  const grooveIds = new Set(Object.values(track.clips).flatMap(clip => clip.groove ? [clip.groove.id] : []));
  const source = {
    version: 1,
    kind: track.kind,
    bpm: studio.conductor?.tempo.length ? undefined : bpm,
    tempo: studio.conductor?.tempo,
    end: studio.conductor?.endBeat,
    songEnd: arrangementEndBeat(studio),
    scenes: studio.scenes.map((s) => [s.id, s.bars]),
    layout: objectSignature(track.regions ?? studio.arrangement),
    clips: clipSourceSignature(track.clips),
    ...(grooveIds.size ? {
      grooves: studio.grooves?.filter(groove => grooveIds.has(groove.id)),
      grooveAmount: studio.grooveAmount ?? 1,
    } : {}),
    ...(track.drumRack?.length ? { drumRack: track.drumRack } : {}),
    patch: patchSignature(track.patch),
    samples: studio.assets
      .filter((a) => sampleIds.has(a.id))
      .map((a) => [a.id, objectSignature(a)]),
  };
  const hash = new Sha256();
  hash.update(new TextEncoder().encode(JSON.stringify(canonical(source))));
  const key = hash.finish();
  table.set(track, { bpm, key });
  return key;
}
export function freezeRoutingReason(track: StudioTrack, nativeInsert = false) {
  if (track.midiOut) return 'Turn off this track’s external MIDI output before freezing.';
  if (
    !nativeInsert &&
    track.route &&
    (track.route.group || track.route.echo || track.route.room || track.route.side)
  )
    return 'Set this track to direct output, no sends and no crossfader side before freezing.';
  return '';
}
export function freezeCurrent(studio: StudioState, track: StudioTrack, bpm: number) {
  return (
    !!track.frozen &&
    !freezeRoutingReason(track, !!track.frozen.nativeInsert) &&
    track.frozen.sourceKey === freezeSourceKey(studio, track, bpm)
  );
}
export function freezeActive(studio: StudioState, track: StudioTrack, bpm: number) {
  return !track.frozen?.nativeInsert?.bypass && freezeCurrent(studio, track, bpm);
}
export function freezeReason(
  studio: StudioState,
  track: StudioTrack,
  bpm: number,
  nativeInsert = false,
) {
  const routing = freezeRoutingReason(track, nativeInsert);
  if (routing) return routing;
  const hasClips = track.regions
    ? track.regions.length
    : studio.arrangement.some((s) => track.clips[s.sceneId]);
  if (!hasClips) return 'Place a clip on this track in the arrangement before freezing.';
  const duration = studioBeatToSeconds(studio, arrangementEndBeat(studio), bpm) + FREEZE_TAIL;
  if (duration > FREEZE_SECONDS)
    return 'Freezing supports up to 108 seconds of arrangement plus a 12-second effects tail. Longer parts can be bounced to Timeline.';
  const used = studio.tracks.reduce(
    (n, t) => n + (t.id !== track.id && t.frozen ? t.frozen.asset.bytes : 0),
    0,
  );
  return used + Math.ceil(duration * 44100) * 8 + 58 > FREEZE_POOL
    ? 'Unfreeze another track to free space in the 96 MiB playback cache.'
    : '';
}
