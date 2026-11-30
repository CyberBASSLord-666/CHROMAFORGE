import { MAX_SAMPLED_PROJECT_BYTES, readSamplePool, samplePoolWriter } from '../model/project';
import { bounded, newId, record } from '../model/types';
import { parseTimeline, TIMELINE_LIMITS } from '../timeline/model';
import { exportAudioPackage, importAudioPackage, type PackageTransferOptions } from '../timeline/package';
import type { TimelineTimeClipboard } from '../timeline/songTime';
import { trackSampleIds } from './drumRack';
import { REGION_END_LIMIT, REGION_MIN_LENGTH } from './linearRegions';
import { parseStudio, TRACK_LIMIT, type StudioTrack } from './model';
import type { StudioTimeClipboard } from './songTimeClipboard';

export interface SongClipboard {
  studio: StudioTimeClipboard;
  timeline: TimelineTimeClipboard;
  /** Imported lanes have an independent identity for the lifetime of this clipboard. */
  portable?: true;
}

function passageDocument(clipboard: SongClipboard) {
  const { studio, timeline } = clipboard;
  const source = studio.source;
  const tracks = source.tracks.filter((track) =>
    track.regions?.length || source.automation?.some((lane) => lane.trackId === track.id));
  const assets = new Set(tracks.flatMap(trackSampleIds));
  const selectedGroups = new Set(tracks.map((track) => track.route?.group).filter(Boolean));
  const groups = source.routing?.groups ?? [];
  // Also keep groups used as sidechain keys, including linked keys further up the routing tree.
  for (const id of selectedGroups) {
    const key = groups.find((group) => group.id === id)?.duck?.key;
    if (key) selectedGroups.add(key);
  }
  const { banks, reference } = samplePoolWriter();
  const captured = {
    ...source,
    tracks: tracks.map((track) => ({ ...track, patch: reference(track.patch) })),
    assets: source.assets.filter((asset) => assets.has(asset.id)),
    ...(source.routing ? { routing: { ...source.routing, groups: groups.filter((g) => selectedGroups.has(g.id)) } } : {}),
  };
  const sampleInstruments = [...banks.values()];
  if (sampleInstruments.reduce((n, bank) => n + bank.samples.reduce((v, s) => v + s.pcm.length, 0), 0) > MAX_SAMPLED_PROJECT_BYTES)
    throw Error('The passage instrument recordings exceed 64 MiB.');
  return JSON.stringify({
    version: 1, studio: { ...studio, source: captured }, timeline,
    ...(sampleInstruments.length ? { sampleInstruments } : {}),
  });
}

/** Validate both workspaces before committing any incoming recording to storage. */
function readPassage(json: string): SongClipboard {
  const doc = record(JSON.parse(json));
  if (doc.version !== 1) throw Error('Unsupported song passage version.');
  const s = record(doc.studio), t = record(doc.timeline), src = record(s.source);
  const start = bounded(s.start, 0, REGION_END_LIMIT, 'source beat');
  const end = bounded(s.end, start + REGION_MIN_LENGTH, REGION_END_LIMIT, 'passage end');
  const materialLength = bounded(s.materialLength, 0, end - start, 'Studio passage length');
  const bpm = bounded(s.bpm, 30, 300, 'passage tempo');
  const lengthBeats = bounded(t.lengthBeats, 0, TIMELINE_LIMITS.lengthBeats, 'audio passage length');
  if (!lengthBeats) throw Error('The passage must have a positive audio duration.');
  const banks = doc.sampleInstruments === undefined ? null : readSamplePool(doc.sampleInstruments, TRACK_LIMIT);
  if (!Array.isArray(src.tracks) || src.tracks.length > TRACK_LIMIT || !Array.isArray(src.scenes))
    throw Error('Invalid Studio lanes in the passage.');
  // The project validator requires one scene. A Timeline-only slice legitimately has none.
  const placeholder = { id: 'empty-passage', name: 'Empty passage', bars: 1 };
  const source = parseStudio({
    ...src, scenes: src.scenes.length ? src.scenes : [placeholder],
    tracks: src.tracks.map((candidate) => {
      const track = record(candidate);
      if (track.frozen || track.nativeMonitor || track.midiOut)
        throw Error('A portable passage must contain editable tracks without external output assignments.');
      return { ...track, patch: banks ? banks.restore(track.patch) : track.patch };
    }),
  });
  banks?.finish();
  const studioAssets = new Set(source.tracks.flatMap(trackSampleIds));
  if (source.assets.some((asset) => !studioAssets.has(asset.id)))
    throw Error('The passage contains an unreferenced Studio sample.');
  if (!src.scenes.length) {
    if (source.arrangement.length || source.tracks.some((track) => Object.keys(track.clips).length))
      throw Error('The passage refers to an absent Studio scene.');
    source.scenes = [];
  }
  if (source.tracks.some((track) => !track.regions || track.regions.some((r) =>
    r.startBeat + r.lengthBeats > materialLength + 1e-7)))
    throw Error('A Studio region falls outside the copied passage.');
  const timeline = parseTimeline({ version: 1, lengthBeats: Math.max(1, lengthBeats), tracks: t.tracks,
    tempo: t.tempo, assets: t.assets, compGroups: t.groups });
  if (timeline.tracks.some((track) => track.takes.some((take) =>
    take.startBeat + take.warp.at(-1)!.beat > lengthBeats + 1e-7)))
    throw Error('A recording falls outside the copied passage.');
  const used = new Set(timeline.tracks.flatMap((track) => track.takes.map((take) => take.assetId)));
  if (timeline.assets.some((a) => !used.has(a.id))) throw Error('The passage contains an unreferenced recording.');

  // Allocate fresh track and routing IDs once per import. Repeated pastes reuse
  // these lanes, while separately imported files and other tabs remain independent.
  const trackIds = new Map(source.tracks.map((track) => [track.id, newId()]));
  const groupIds = new Map(source.routing?.groups.map((group) => [group.id, newId()]));
  const tracks: StudioTrack[] = source.tracks.map((track) => ({
    ...track, id: trackIds.get(track.id)!,
    ...(track.route ? { route: { ...track.route, group: track.route.group ? groupIds.get(track.route.group)! : null } } : {}),
  }));
  const routing = source.routing && { ...source.routing, groups: source.routing.groups.map((group) => ({
    ...group, id: groupIds.get(group.id)!,
    ...(group.duck ? { duck: { ...group.duck, key: groupIds.get(group.duck.key)! } } : {}),
  })) };
  const audioIds = new Map(timeline.tracks.map((track) => [track.id, newId()]));
  return {
    portable: true,
    studio: { start, end, materialLength, bpm, source: {
      ...source, tracks, ...(routing ? { routing } : {}),
      automation: source.automation?.map((lane) => lane.trackId ? { ...lane, trackId: trackIds.get(lane.trackId)! } : lane),
    } },
    timeline: { lengthBeats, tempo: timeline.tempo, assets: timeline.assets,
      tracks: timeline.tracks.map((track) => ({ ...track, id: audioIds.get(track.id)! })),
      groups: (timeline.compGroups ?? []).map((group) => ({ ...group, id: newId(),
        trackIds: group.trackIds.map((id) => audioIds.get(id)!),
        passes: group.passes.map((pass) => ({ ...pass, takes: pass.takes.map((take) => ({
          ...take, trackId: audioIds.get(take.trackId)!,
        })) })),
      })),
    },
  };
}

export async function exportPassage(clipboard: SongClipboard, options: PackageTransferOptions = {}) {
  return exportAudioPackage('passage', passageDocument(clipboard), clipboard.timeline.assets, options);
}
export async function importPassage(file: Blob, options: PackageTransferOptions = {}) {
  return importAudioPackage('passage', file, readPassage, (clipboard) => clipboard.timeline.assets, options);
}
