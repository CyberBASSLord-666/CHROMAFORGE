import { channelSettingsLatencyFrames, drumRackLatencyFrames, type ProductionEffectLatency } from '../audio/effectLatency';
import { timelineLatencyFrames } from '../timeline/audioGraph';
import type { TimelineState } from '../timeline/model';
import type { StudioState } from './model';

export interface StudioLatencyPlan {
  readonly sampleRate: number;
  readonly trackFrames: number;
  readonly busFrames: number;
  readonly totalFrames: number;
  readonly tracks: Readonly<Record<string, number>>;
  readonly pads: Readonly<Record<string, number>>;
  readonly signature: string;
}

/** Muted tracks and groups stay in the plan so a mute/solo gesture cannot move
 * other tracks in time. Musical echo, convolution tails and EQ phase are not
 * fixed processing latency and are deliberately outside this calculation. */
export function planStudioLatency(studio: StudioState, calibration: ProductionEffectLatency,
  timeline?: TimelineState, frozen: ReadonlySet<string> = new Set()): StudioLatencyPlan {
  const pads = Object.fromEntries(studio.tracks.map(track => [track.id,
    track.kind === 'drums' && !frozen.has(track.id) ? drumRackLatencyFrames(track.drumRack, calibration) : 0]));
  const tracks = Object.fromEntries(studio.tracks.map(track =>
    [track.id, pads[track.id] + channelSettingsLatencyFrames(track.devices, calibration)]));
  const timelineFrames = timeline ? timelineLatencyFrames(timeline, calibration) : 0;
  const trackFrames = Math.max(timelineFrames, 0, ...Object.values(tracks));
  const groups = (studio.routing?.groups ?? []).map(group =>
    [group.id, channelSettingsLatencyFrames(group.devices, calibration)] as const);
  const echo = channelSettingsLatencyFrames(studio.routing?.echoDevices, calibration),
    room = channelSettingsLatencyFrames(studio.routing?.roomDevices, calibration);
  const busFrames = Math.max(echo, room, 0, ...groups.map(([, frames]) => frames));
  const positive = (values: readonly (readonly [string, number])[]) => values.filter(([, frames]) => frames > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return { sampleRate: calibration.sampleRate, trackFrames, busFrames, totalFrames: trackFrames + busFrames,
    tracks, pads, signature: JSON.stringify([calibration.sampleRate, timelineFrames,
      positive(Object.entries(tracks)), positive(Object.entries(pads)), positive(groups), echo, room]) };
}
