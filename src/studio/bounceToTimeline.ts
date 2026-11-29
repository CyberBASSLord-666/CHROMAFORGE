import { inspectTimelineAudio, persistAudioBatch } from '../timeline/assets';
import {
  addTimelineTake,
  DEFAULT_TIMELINE_BEATS,
  newTimelineTrack,
  TIMELINE_LIMITS,
  type TimelineState,
} from '../timeline/model';
import type { StudioTrack } from './model';
import type { RenderOptions } from './playback';

export interface BounceRequest {
  trackId: string;
  tailSeconds: number;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
}

/** Store the same isolated float stem used by WAV exports, then atomically publish
 * the track and its populated comp as a single Timeline edit. */
export async function bounceToTimeline(
  timeline: TimelineState,
  track: StudioTrack,
  request: BounceRequest,
  render: (options: RenderOptions) => Promise<Blob>,
  checkSession: () => void,
  commit: (next: TimelineState) => void,
) {
  const check = () => {
    request.signal.throwIfAborted();
    checkSession();
  };
  check();
  if (timeline.tracks.length >= TIMELINE_LIMITS.tracks)
    throw Error(`Timeline already has ${TIMELINE_LIMITS.tracks} tracks. Remove a track before bouncing.`);
  if (track.id !== request.trackId) throw Error('The selected Studio track changed.');
  const base = track.name.slice(0, 126) + ' · bounce';
  const taken = new Set(timeline.tracks.map((t) => t.name));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base + ' (' + i + ')';
  const wav = await render({
    trackId: track.id,
    studioTrackOnlyLength: true,
    tailSeconds: request.tailSeconds,
    signal: request.signal,
    onProgress: (f) => request.onProgress(f * 0.8),
  });
  check();
  let bytes = 0;
  const audio = await inspectTimelineAudio(wav, name + '.wav', {
    signal: request.signal,
    onBytesRead: (n) => {
      bytes += n;
      request.onProgress(0.8 + (0.18 * bytes) / wav.size);
    },
  });
  check();
  const printsOnly = timeline.tracks.length > 0 && timeline.tracks.every((t) => t.studioPrint);
  const unusedGrid =
    !timeline.tracks.length &&
    !timeline.assets.length &&
    timeline.lengthBeats === DEFAULT_TIMELINE_BEATS &&
    timeline.tempo.length === 1;
  const destination = {
    ...newTimelineTrack(name),
    mute: true,
    ...(printsOnly || unusedGrid ? { studioPrint: true as const } : {}),
  };
  const next = addTimelineTake(
    { ...timeline, tracks: [...timeline.tracks, destination] },
    destination.id,
    audio.ref,
    0,
  );
  await persistAudioBatch([audio], false, request.signal);
  check();
  commit(next);
  return { next, name };
}
