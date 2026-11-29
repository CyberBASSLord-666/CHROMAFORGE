import { bounded, record, textField } from '../model/types';
import { stepBeats } from './arrangementStep';
import type { StudioClip, StudioScene, StudioState, StudioTrack } from './model';

export interface LinearRegion {
  id: string;
  sceneId: string;
  startBeat: number;
  lengthBeats: number;
  /** Beat within the looping source at which the region starts. */
  offsetBeats?: number;
  /** Retain an explicit captured scene restart when materializing a lane. */
  restart?: true;
  /** Chase note tails from the loop just before this source offset. */
  priorCycle?: true;
}
export const REGION_LIMIT = 2048;
export const REGION_END_LIMIT = 32768;
export const REGION_MIN_LENGTH = 1e-6;
type SceneBank = { scenes: StudioScene[] };
export function linearRegionLength(
  studio: SceneBank,
  track: Pick<StudioTrack, 'clips'>,
  sceneId: string,
) {
  const clip = track.clips[sceneId];
  if (clip?.kind === 'synth') return clip.phrase.bars * 4;
  if (clip?.kind === 'drums') return clip.beats ?? 4;
  if (clip?.kind === 'sample' && clip.slices) return 4;
  return (studio.scenes.find((s) => s.id === sceneId)?.bars ?? 1) * 4;
}
export function parseLinearRegions(
  raw: unknown,
  clips: Record<string, StudioClip>,
  studio: SceneBank,
): LinearRegion[] {
  if (!Array.isArray(raw) || raw.length > REGION_LIMIT)
    throw Error('Choose up to 2,048 regions per track.');
  const ids = new Set<string>();
  const regions = raw
    .map((value) => {
      const r = record(value);
      const id = textField(r.id, 'region ID', 96);
      const sceneId = textField(r.sceneId, 'region source', 96);
      if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id))
        throw Error('Invalid or duplicate region ID.');
      ids.add(id);
      if (!Object.hasOwn(clips, sceneId))
        throw Error('Choose an existing source clip for the region.');
      const startBeat = bounded(r.startBeat, 0, REGION_END_LIMIT, 'region start');
      const lengthBeats = bounded(
        r.lengthBeats,
        REGION_MIN_LENGTH,
        REGION_END_LIMIT - startBeat,
        'region length',
      );
      const offsetBeats =
        r.offsetBeats === undefined
          ? 0
          : bounded(r.offsetBeats, 0, REGION_END_LIMIT, 'source offset');
      if (offsetBeats >= linearRegionLength(studio, { clips }, sceneId))
        throw Error('Choose a source offset inside the clip.');
      if (r.restart !== undefined && r.restart !== true) throw Error('Invalid region restart.');
      if (r.priorCycle !== undefined && (r.priorCycle !== true || clips[sceneId].kind !== 'synth'))
        throw Error('Only melodic clips can chase a previous loop.');
      return {
        id,
        sceneId,
        startBeat,
        lengthBeats,
        ...(offsetBeats ? { offsetBeats } : {}),
        ...(r.restart ? { restart: true as const } : {}),
        ...(r.priorCycle ? { priorCycle: true as const } : {}),
      };
    })
    .sort((a, b) => a.startBeat - b.startBeat);
  for (let i = 1; i < regions.length; i++)
    if (regions[i].startBeat < regions[i - 1].startBeat + regions[i - 1].lengthBeats - 1e-8)
      throw Error(
        'Regions on the same track overlap. Shorten one, or choose a different start beat.',
      );
  return regions;
}
/** Legacy tracks keep following the scene chain until edited in the shared ruler. */
export function regionsForTrack(studio: StudioState, track: StudioTrack): LinearRegion[] {
  if (track.regions) return track.regions;
  const bars = new Map(studio.scenes.map((s) => [s.id, s.bars]));
  const regions: LinearRegion[] = [];
  let beat = 0;
  const end = studio.conductor?.endBeat ?? Infinity;
  for (const [index, step] of studio.arrangement.entries()) {
    const beats = stepBeats(step, bars.get(step.sceneId) ?? 0);
    for (let repeat = 0; repeat < step.repeats && beat < end; repeat++) {
      if (track.clips[step.sceneId])
        regions.push({
          id: 'section-' + index + '-' + repeat,
          sceneId: step.sceneId,
          startBeat: beat,
          lengthBeats: Math.min(beats, end - beat),
          ...(step.launch === 'restart' && !repeat ? { restart: true } : {}),
        });
      beat += beats;
    }
  }
  return regions;
}
export function setTrackRegions(
  studio: StudioState,
  trackId: string,
  values: LinearRegion[],
): StudioState {
  const track = studio.tracks.find((t) => t.id === trackId);
  if (!track) throw Error('Choose an existing arrangement track.');
  const regions = parseLinearRegions(values, track.clips, studio);
  return { ...studio, tracks: studio.tracks.map((t) => (t === track ? { ...t, regions } : t)) };
}
export function regionAt(regions: LinearRegion[], beat: number): LinearRegion | undefined {
  let low = 0,
    high = regions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (regions[mid].startBeat <= beat + 1e-7) low = mid + 1;
    else high = mid;
  }
  const r = regions[low - 1];
  return r && beat < r.startBeat + r.lengthBeats - 1e-7 ? r : undefined;
}
