import { inspectTimelineAudio, persistAudioBatch, type PreparedAudio } from '../timeline/assets';
import { linkedTimelineSeconds } from '../timeline/dsp';
import {
  addTimelineTake,
  DEFAULT_TIMELINE_BEATS,
  newTimelineTrack,
  secondsToBeat,
  takeEnd,
  TIMELINE_LIMITS,
  type TimelineState,
} from '../timeline/model';
import { BOUNCE_RATE, MAX_BOUNCE_SECONDS, bounceDurationLimit } from './bounce';
import { arrangementSeconds } from './clock';
import type { StudioState } from './model';
import type { RenderOptions } from './playback';
import { renderWindow, type RenderRange } from './renderRange';

export interface ConsolidateRequest {
  range: RenderRange;
  /** Stable ruler lane IDs, including the Studio or audio prefix. */
  lanes: string[];
  signal: AbortSignal;
  onProgress: (fraction: number, track: string) => void;
}

export async function consolidateRange(
  studio: StudioState,
  timeline: TimelineState,
  bpm: number,
  request: ConsolidateRequest,
  render: (options: RenderOptions) => Promise<Blob>,
  checkSession: () => void,
  commit: (after: TimelineState) => void,
) {
  const check = () => {
    request.signal.throwIfAborted();
    checkSession();
  };
  check();
  const { range, lanes, signal } = request;
  if (!lanes.length || new Set(lanes).size !== lanes.length)
    throw Error('Choose one or more different tracks to consolidate.');
  if (timeline.tracks.length + lanes.length > TIMELINE_LIMITS.tracks)
    throw Error('There are not enough free Timeline lanes for all selected tracks.');
  const tracks = lanes.map((lane) => {
    const instrument = studio.tracks.find((t) => 'studio/' + t.id === lane);
    if (instrument) return { name: instrument.name, stem: { trackId: instrument.id } };
    const audio = timeline.tracks.find((t) => 'audio/' + t.id === lane);
    if (audio) return { name: audio.name, stem: { timelineTrackId: audio.id } };
    throw Error('A selected track is missing. Choose the tracks again.');
  });
  const songSeconds = Math.max(
    arrangementSeconds(studio, bpm),
    linkedTimelineSeconds(timeline, true),
  );
  const window = renderWindow(studio, bpm, songSeconds, range);
  if (window.endSeconds > MAX_BOUNCE_SECONDS) throw Error(bounceDurationLimit);
  const startFrame = Math.round(window.startSeconds * BOUNCE_RATE);
  const endFrame = Math.round(window.endSeconds * BOUNCE_RATE);
  const frames = endFrame - startFrame;
  if (frames < 1) throw Error('Select at least one audio frame to consolidate.');
  if (frames * 8 + 58 > TIMELINE_LIMITS.assetBytes)
    throw Error(
      'The consolidated WAV would exceed the maximum audio file size. Choose a shorter range.',
    );
  const at = secondsToBeat(window.startSeconds, timeline.tempo);
  const prepared: PreparedAudio[] = [];
  const ids: string[] = [];
  let next = timeline;
  // A muted backup on a previously unused grid must not extend the audible song.
  const printGrid = timeline.tracks.length
    ? timeline.tracks.every((t) => t.studioPrint)
    : !timeline.assets.length &&
      timeline.lengthBeats === DEFAULT_TIMELINE_BEATS &&
      timeline.tempo.length === 1;
  for (const [index, track] of tracks.entries()) {
    check();
    const progress = (value: number) =>
      request.onProgress((index + value) / tracks.length, track.name);
    progress(0);
    const wav = await render({
      ...track.stem,
      range,
      tailSeconds: 0,
      timelineClip: true,
      includeMutedPrints: true,
      signal,
      onProgress: (n) => progress(n * 0.84),
    });
    check();
    const base = track.name.slice(0, 65) + ' · consolidated';
    let name = base;
    for (let n = 2; next.tracks.some((t) => t.name === name); n++) name = base + ' (' + n + ')';
    let inspected = 0;
    const audio = await inspectTimelineAudio(wav, name + '.wav', {
      signal,
      onBytesRead: (n) => {
        inspected += n;
        progress(0.84 + (inspected / wav.size) * 0.14);
      },
    });
    check();
    if (
      audio.layout.format !== 3 ||
      audio.layout.bits !== 32 ||
      audio.ref.channels !== 2 ||
      audio.ref.sampleRate !== BOUNCE_RATE ||
      audio.ref.frames !== frames
    )
      throw Error('The rendered stem did not match the selected stereo audio range.');
    const dest = {
      ...newTimelineTrack(name),
      mute: true,
      ...(printGrid ? { studioPrint: true as const } : {}),
    };
    next = addTimelineTake({ ...next, tracks: [...next.tracks, dest] }, dest.id, audio.ref, at);
    // A partial-bar selection does not append silence through the next bar.
    const take = next.tracks.at(-1)!.takes[0];
    next = { ...next, lengthBeats: Math.max(timeline.lengthBeats, takeEnd(take)) };
    ids.push(dest.id);
    if (!prepared.some((p) => p.ref.id === audio.ref.id)) prepared.push(audio);
  }
  check();
  await persistAudioBatch(prepared, false, signal);
  check();
  commit(next);
  return { next, trackIds: ids };
}
