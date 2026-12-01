import { bool, bounded, record, textField } from '../model/types';
import { parseChannelSettings, type ChannelSettings } from './channelSettings';

export interface DuckSettings {
  key: string;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
}
export const defaultDuck = { threshold: -24, ratio: 4, attack: 6, release: 140 };
function parseDuck(input: unknown): DuckSettings {
  const d = record(input);
  return {
    key: textField(d.key, 'sidechain key group'),
    threshold: bounded(d.threshold, -60, 0, 'sidechain threshold'),
    ratio: bounded(d.ratio, 1, 20, 'sidechain ratio'),
    attack: bounded(d.attack, 0.2, 100, 'sidechain attack'),
    release: bounded(d.release, 10, 1200, 'sidechain release'),
  };
}
export interface MixGroup {
  devices?: ChannelSettings;
  duck?: DuckSettings;
  id: string;
  name: string;
  gain: number;
  mute: boolean;
}
export interface StudioRouting {
  echoDevices?: ChannelSettings;
  roomDevices?: ChannelSettings;
  groups: MixGroup[];
  echoGain: number;
  roomGain: number;
  delayBeats: number;
  feedback: number;
  crossfader?: number;
}
export interface TrackRoute {
  group: string | null;
  echo: number;
  room: number;
  side?: 'A' | 'B';
}
export const directRoute: TrackRoute = { group: null, echo: 0, room: 0 };
export const defaultRouting: StudioRouting = {
  groups: [],
  echoGain: 0.55,
  roomGain: 0.48,
  delayBeats: 0.75,
  feedback: 0.32,
};
export function parseRouting(raw: unknown): StudioRouting {
  const r = record(raw);
  if (!Array.isArray(r.groups) || r.groups.length > 8)
    throw Error('A Studio mixer supports up to eight groups.');
  const groups = r.groups.map((input) => {
    const g = record(input);
    return {
      id: textField(g.id, 'group ID'),
      ...(g.devices === undefined ? {} : { devices: parseChannelSettings(g.devices) }),
      ...(g.duck === undefined ? {} : { duck: parseDuck(g.duck) }),
      name: textField(g.name, 'group name'),
      gain: bounded(g.gain, 0, 1.5, 'group level'),
      mute: bool(g.mute, 'group mute'),
    };
  });
  if (new Set(groups.map((g) => g.id)).size !== groups.length)
    throw Error('Mixer group IDs must be unique.');
  for (const group of groups)
    if (group.duck && !groups.some((key) => key.id === group.duck?.key && key.id !== group.id))
      throw Error('Choose a different existing group as the sidechain source.');
  return {
    groups,
    ...(r.echoDevices === undefined ? {} : { echoDevices: parseChannelSettings(r.echoDevices) }),
    ...(r.roomDevices === undefined ? {} : { roomDevices: parseChannelSettings(r.roomDevices) }),
    echoGain: bounded(r.echoGain, 0, 1.5, 'echo return'),
    roomGain: bounded(r.roomGain, 0, 1.5, 'room return'),
    delayBeats: bounded(r.delayBeats, 0.125, 2, 'echo beat division'),
    ...(r.crossfader === undefined
      ? {}
      : { crossfader: bounded(r.crossfader, 0, 1, 'crossfader') }),
    feedback: bounded(r.feedback, 0, 0.82, 'echo feedback'),
  };
}
export function parseRoute(raw: unknown, mixer?: StudioRouting): TrackRoute {
  const r = record(raw);
  const group = r.group === null ? null : textField(r.group, 'group destination');
  if (group !== null && !mixer?.groups.some((g) => g.id === group))
    throw Error('A Studio track refers to a missing mixer group.');
  if (r.side !== undefined && r.side !== 'A' && r.side !== 'B')
    throw Error('Unknown crossfader side.');
  return {
    ...(r.side === undefined ? {} : { side: r.side }),
    group,
    echo: bounded(r.echo, 0, 1, 'echo send'),
    room: bounded(r.room, 0, 1, 'room send'),
  };
}

// Equal power crossfading. Hard endpoints are digital silence even on a floating point bus.
export function crossfadeGain(route?: TrackRoute, mixer?: StudioRouting) {
  if (!route?.side) return 1;
  const position = mixer?.crossfader ?? 0.5;
  if (position === 0 || position === 1) return route.side === (position === 0 ? 'A' : 'B') ? 1 : 0;
  const angle = (position * Math.PI) / 2;
  return route.side === 'A' ? Math.cos(angle) : Math.sin(angle);
}
