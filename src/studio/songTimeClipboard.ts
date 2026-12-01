import { newId } from '../model/types';
import { arrangementEndBeat, parseConductor, studioMeterMap, studioTempoMap } from './conductor';
import { REGION_END_LIMIT, REGION_MIN_LENGTH } from './linearRegions';
import { parseLocators } from './locators';
import { mixKey, parseMixLanes, type MixLane } from './mixAutomation';
import {
  TRACK_LIMIT, parseStudio,
  ASSET_LIMIT,
  ASSET_POOL_CHARS,
  SCENE_LIMIT,
  type StudioClip,
  type StudioScene,
  type StudioState,
  type StudioTrack,
} from './model';
import {
  clipTrack,
  editLane,
  editSections,
  editSteps,
  shifted,
  type Slice,
} from './songTimeSlices';
import { defaultRouting, parseRouting } from './routing';
import { hasTempoRamp, spliceTempoMap } from './tempoClock';

export interface StudioTimeClipboard {
  readonly start: number;
  readonly end: number;
  readonly bpm: number;
  /** Selected regions and sections start at zero. Automation retains its original
   * clock so interpolated values can be chased on both sides of either splice. */
  readonly source: StudioState;
  readonly materialLength: number;
}

function checkRange(start: number, end: number) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end - start < REGION_MIN_LENGTH ||
    end > REGION_END_LIMIT
  ) {
    throw Error('Choose a positive song range within 32,768 beats.');
  }
}

export function copyStudioSongTime(
  studio: StudioState,
  start: number,
  end: number,
  bpm: number,
): StudioTimeClipboard {
  checkRange(start, end);
  const materialLength = Math.max(0, Math.min(end, arrangementEndBeat(studio)) - start);
  const slice = [{ from: start, to: start + materialLength, at: 0, detached: true }];
  const { arrangement } = editSections(studio, slice, 0, 0);
  const scenes = new Set(arrangement.map((step) => step.sceneId));
  const assets = new Set<string>();
  const tracks = studio.tracks.map((track) => {
    const { regions } = clipTrack(studio, track, slice);
    const clips: Record<string, StudioClip> = {};
    for (const r of regions) {
      if (clips[r.sceneId]) continue;
      const clip = track.clips[r.sceneId];
      clips[r.sceneId] = structuredClone(clip);
      scenes.add(r.sceneId);
      if (clip.kind === 'sample') assets.add(clip.assetId);
    }
    // Local paste keeps its destination channel. A portable paste also needs the
    // source channel's playable instrument, rack recordings and mixer settings.
    const includeSound = regions.length || studio.automation?.some((lane) => lane.trackId === track.id);
    if (includeSound) for (const pad of track.drumRack ?? []) assets.add(pad.assetId);
    return {
      id: track.id,
      name: track.name,
      kind: track.kind,
      patch: track.patch,
      ...(includeSound && track.drumRack ? { drumRack: structuredClone(track.drumRack) } : {}),
      ...(track.devices ? { devices: { ...track.devices } } : {}),
      ...(track.route ? { route: { ...track.route } } : {}),
      ...(track.midiProgram ? { midiProgram: { ...track.midiProgram } } : {}),
      gain: track.gain,
      pan: track.pan,
      mute: track.mute,
      solo: track.solo,
      clips,
      regions,
    };
  });
  const source: StudioState = {
    masterGain: studio.masterGain,
    tracks,
    scenes: studio.scenes.filter((s) => scenes.has(s.id)).map((s) => ({ ...s })),
    arrangement,
    assets: studio.assets.filter((a) => assets.has(a.id)).map((a) => ({ ...a })),
    ...(studio.routing ? { routing: structuredClone(studio.routing) } : {}),
    ...(studio.conductor ? { conductor: structuredClone(studio.conductor) } : {}),
    ...(studio.locators
      ? {
          locators: studio.locators
            .filter((l) => l.beat >= start && l.beat < end)
            .map((l) => ({ ...l })),
        }
      : {}),
    ...(studio.automation ? { automation: structuredClone(studio.automation) } : {}),
  };
  return { start, end, bpm, source, materialLength };
}

// Imported and reopened JSON can order object keys differently. Compare the
// bounded, acyclic clip values without allocating large serialized event lists.
function sameClipData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a))
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameClipData(v, b[i]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameClipData(left[key], right[key]))
  );
}

/** Reuse compatible sources, recover removed sources, and allocate a new scene
 * for a changed slot so pasting never overwrites the musician's Session work. */
function recoverSources(studio: StudioState, captured: StudioState, portable: boolean) {
  const tracks = studio.tracks.map((track) => ({ ...track, clips: { ...track.clips } }));
  const byTrack = new Map(tracks.map((track) => [track.id, track]));
  for (const source of captured.tracks) {
    if (!source.regions?.length && !captured.automation?.some((l) => l.trackId === source.id))
      continue;
    if ((!portable || byTrack.has(source.id)) && byTrack.get(source.id)?.kind !== source.kind) {
      throw Error('Restore the original “' + source.name + '” track before pasting this passage.');
    }
  }

  const assets = [...studio.assets];
  const byAsset = new Map<string, string>();
  const clipSamples = new Set(captured.tracks.flatMap((track) =>
    Object.values(track.clips).flatMap((clip) => clip.kind === 'sample' ? [clip.assetId] : [])));
  for (const source of captured.assets) {
    if (!portable && !clipSamples.has(source.id)) continue;
    const same = assets.find((a) => a.id === source.id);
    const match =
      same?.data === source.data && same.mime === source.mime
        ? same
        : assets.find((a) => a.data === source.data && a.mime === source.mime);
    if (match) {
      byAsset.set(source.id, match.id);
    } else {
      const id = same ? newId() : source.id;
      assets.push({ ...source, id });
      byAsset.set(source.id, id);
    }
  }
  if (
    assets.length > ASSET_LIMIT ||
    assets.reduce((sum, a) => sum + a.data.length, 0) > ASSET_POOL_CHARS
  )
    throw Error(
      'The clipboard audio would exceed the Studio sample pool. Free unused samples first.',
    );

  let routing = studio.routing;
  if (portable) {
    for (const track of captured.tracks) {
      if (byTrack.has(track.id)) continue;
      if (tracks.length >= TRACK_LIMIT) throw Error('Free a Studio track before pasting the passage.');
      const next = {
        ...track, clips: {}, regions: [],
        ...(track.drumRack ? { drumRack: track.drumRack.map((pad) => ({ ...pad, assetId: byAsset.get(pad.assetId)! })) } : {}),
      };
      tracks.push(next);
      byTrack.set(next.id, next);
    }
    if (captured.routing) {
      const mixer = studio.routing ?? (studio.tracks.length ? defaultRouting : { ...captured.routing, groups: [] });
      const extra = captured.routing.groups.filter((group) => !mixer.groups.some((current) => current.id === group.id));
      routing = parseRouting({ ...mixer, groups: [...mixer.groups, ...extra] });
    }
  }

  const scenes = [...studio.scenes];
  const byScene = new Map<string, string>();
  for (const scene of captured.scenes) {
    const slots: { track: StudioTrack; clip: StudioClip }[] = [];
    for (const track of captured.tracks) {
      const clip = track.clips[scene.id];
      if (clip)
        slots.push({
          track: byTrack.get(track.id)!,
          clip: clip.kind === 'sample' ? { ...clip, assetId: byAsset.get(clip.assetId)! } : clip,
        });
    }
    const fits = (s: StudioScene) =>
      s.name === scene.name &&
      s.bars === scene.bars &&
      slots.every(({ track, clip }) => {
        const existing = track.clips[s.id];
        return sameClipData(existing, clip);
      });
    const original = scenes.find((s) => s.id === scene.id);
    const match = original && fits(original) ? original : scenes.find(fits);
    if (match) {
      byScene.set(scene.id, match.id);
    } else {
      if (scenes.length >= SCENE_LIMIT)
        throw Error('Free one Session scene to restore the copied clip sources.');
      const id = original ? newId() : scene.id;
      scenes.push({ ...scene, id });
      byScene.set(scene.id, id);
      for (const { track, clip } of slots) track.clips[id] = structuredClone(clip);
    }
  }

  const source: StudioState = {
    ...captured,
    scenes,
    arrangement: captured.arrangement.map((s) => ({ ...s, sceneId: byScene.get(s.sceneId)! })),
    tracks: captured.tracks.map((track) => ({
      ...track,
      clips: byTrack.get(track.id)?.clips ?? {},
      regions: track.regions!.map((r) => ({ ...r, sceneId: byScene.get(r.sceneId)! })),
    })),
  };
  return { destination: { ...studio, assets, scenes, tracks, ...(routing ? { routing } : {}) }, source };
}

export function pasteStudioSongTime(
  studio: StudioState,
  clipboard: StudioTimeClipboard,
  at: number,
  bpm: number,
  portable = false,
): StudioState {
  const length = clipboard.end - clipboard.start;
  checkRange(at, at + length);
  const oldEnd = arrangementEndBeat(studio);
  const requiredEnd =
    at <= oldEnd && oldEnd > 0
      ? oldEnd + length
      : clipboard.materialLength > 0
        ? at + length
        : oldEnd;
  if (requiredEnd > REGION_END_LIMIT) throw Error('The edited song exceeds 32,768 beats.');
  const { destination, source } = recoverSources(studio, clipboard.source, portable);
  const slices: Slice[] = [
    { from: 0, to: at, at: 0 },
    { from: clipboard.start, to: clipboard.end, at, source, detached: true },
    { from: at, to: Infinity, at: at + length },
  ];
  const material: Slice[] = [
    { from: 0, to: Math.min(oldEnd, at), at: 0 },
    { from: 0, to: clipboard.materialLength, at, source, detached: true },
    { from: at, to: oldEnd, at: at + length, detached: true },
  ];
  const tracks = destination.tracks.map((t) => clipTrack(destination, t, material));
  const regionEnd = tracks.reduce((max, track) => {
    const last = track.regions.at(-1);
    return Math.max(max, last ? last.startBeat + last.lengthBeats : 0);
  }, 0);
  const { scenes, arrangement } = editSections(destination, material, requiredEnd, regionEnd);
  const locators = parseLocators(
    slices.flatMap(
      (s) =>
        (s.source ?? studio).locators
          ?.filter((l) => l.beat >= s.from && l.beat < s.to)
          .map((l) => ({ ...l, ...(s.source ? { id: newId() } : {}), beat: shifted(l.beat, s) })) ??
        [],
    ),
  );

  const addresses = new Map<string, MixLane>();
  for (const l of source.automation ?? []) addresses.set(mixKey(l), { ...l, points: [] });
  for (const l of studio.automation ?? []) addresses.set(mixKey(l), l);
  const automation = parseMixLanes(
    [...addresses.values()].map((l) => editLane(studio, l, slices)),
    new Set(tracks.map((t) => t.id)),
    tracks,
  );

  const tempoFor = (s: Slice) => studioTempoMap(s.source ?? studio, s.source ? clipboard.bpm : bpm);
  const tempo =
    studio.conductor?.tempo.length || source.conductor?.tempo.length || bpm !== clipboard.bpm
      ? slices.some((s) => hasTempoRamp(tempoFor(s)))
        ? spliceTempoMap(slices.map((s) => ({ ...s, points: tempoFor(s) })))
        : editSteps(slices, tempoFor)
      : [];
  const meter =
    studio.conductor?.meter.length || source.conductor?.meter.length
      ? editSteps(slices, (s) => studioMeterMap(s.source ?? studio))
      : [];
  const conductor =
    studio.conductor || tempo.length || meter.length
      ? parseConductor({
          ...studio.conductor,
          tempo,
          meter,
          ...(studio.conductor?.endBeat === undefined ? {} : { endBeat: requiredEnd }),
        })
      : undefined;
  const result = {
    ...destination,
    tracks,
    scenes,
    arrangement,
    ...(locators.length || studio.locators ? { locators } : {}),
    ...(automation.length ? { automation } : {}),
    ...(conductor ? { conductor } : {}),
  };
  return portable ? parseStudio(result) : result;
}
