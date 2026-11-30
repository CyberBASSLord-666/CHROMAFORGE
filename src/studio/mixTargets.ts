import type { StudioState } from './model';
import { neutralChannel, type ChannelSettings } from './channelSettings';
import { defaultRouting } from './routing';

export type InsertTarget = Exclude<keyof ChannelSettings, 'enabled' | 'compressor' | 'parametric' | 'effects'>;
export type ReturnTarget = 'echoGain' | 'roomGain' | 'feedback' | 'delayBeats';
export type SendTarget = 'echoSend' | 'roomSend';
export type MixTarget =
  | 'gain'
  | 'pan'
  | 'masterGain'
  | 'crossfader'
  | SendTarget
  | ReturnTarget
  | InsertTarget;
export interface MixAddress {
  target: MixTarget;
  trackId?: string;
}
function control(
  label: string,
  min: number,
  max: number,
  unit: string,
  scope: 'global' | 'track',
  factor = 1,
) {
  return { label, min, max, unit, scope, factor };
}
export const mixControls = {
  masterGain: control('Studio master level', 0, 1.5, '%', 'global', 100),
  crossfader: control('A/B crossfader', 0, 1, '%', 'global', 100),
  echoGain: control('Echo return level', 0, 1.5, '%', 'global', 100),
  roomGain: control('Room return level', 0, 1.5, '%', 'global', 100),
  delayBeats: control('Echo delay division', 0.125, 2, 'beats', 'global'),
  feedback: control('Echo feedback', 0, 0.82, '%', 'global', 100),
  gain: control('Level', 0, 1, '%', 'track', 100),
  pan: control('Pan', -1, 1, '%', 'track', 100),
  echoSend: control('Echo send', 0, 1, '%', 'track', 100),
  roomSend: control('Room send', 0, 1, '%', 'track', 100),
  low: control('Low shelf', -18, 18, 'dB', 'track'),
  mid: control('Mid gain', -18, 18, 'dB', 'track'),
  midHz: control('Mid frequency', 100, 12000, 'Hz', 'track'),
  high: control('High shelf', -18, 18, 'dB', 'track'),
  width: control('Stereo width', 0, 200, '%', 'track'),
  makeup: control('Compressor makeup', -12, 12, 'dB', 'track'),
  threshold: control('Compressor threshold', -60, 0, 'dB', 'track'),
  ratio: control('Compressor ratio', 1, 20, ':1', 'track'),
  attack: control('Compressor attack', 1, 500, 'ms', 'track'),
  release: control('Compressor release', 10, 1000, 'ms', 'track'),
} satisfies Record<MixTarget, ReturnType<typeof control>>;
export const mixTargets = Object.keys(mixControls) as MixTarget[];
export function isSend(target: MixTarget): target is SendTarget {
  return target === 'echoSend' || target === 'roomSend';
}
export function isReturn(target: MixTarget): target is ReturnTarget {
  return (
    target === 'echoGain' ||
    target === 'roomGain' ||
    target === 'feedback' ||
    target === 'delayBeats'
  );
}
export function isInsert(target: MixTarget): target is InsertTarget {
  return Object.hasOwn(neutralChannel, target);
}
export function legacyMixTarget(target: MixTarget) {
  return (
    target === 'masterGain' || target === 'crossfader' || target === 'gain' || target === 'pan'
  );
}
export function mixBase(studio: StudioState, addr: MixAddress) {
  const t = addr.target;
  if (t === 'masterGain') return studio.masterGain;
  if (t === 'crossfader') return studio.routing?.crossfader ?? 0.5;
  if (isReturn(t)) return (studio.routing ?? defaultRouting)[t];
  const track = studio.tracks.find((track) => track.id === addr.trackId);
  if (isInsert(t)) return (track?.devices ?? neutralChannel)[t];
  if (isSend(t)) return track?.route?.[t === 'echoSend' ? 'echo' : 'room'] ?? 0;
  return t === 'pan' ? (track?.pan ?? 0) : (track?.gain ?? 1);
}
