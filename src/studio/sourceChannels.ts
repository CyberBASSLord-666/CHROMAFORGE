import { trackSampleIds } from './drumRack';
import type { StudioTrack } from './model';

export type SourceChannels = 1 | 2;

/** A track keeps one source layout across its clips. Otherwise an unstarted
 * stereo BufferSource changes a mono track's panning law merely by being queued.
 * Missing metadata is conservatively stereo; preparation resolves every source
 * before a mono layout is selected. Inserts may widen this source later. */
export function trackSourceChannels(
  track: StudioTrack,
  channels: (assetId: string) => number | undefined,
): SourceChannels {
  if (track.kind === 'synth' || track.drumRack?.some(pad => !!pad.pan || pad.devices?.enabled)) return 2;
  return trackSampleIds(track).some(id => channels(id) !== 1) ? 2 : 1;
}
