import type { StudioState } from './model';
import { neutralChannel, type ChannelSettings } from './channelSettings';
import { defaultRouting } from './routing';
import {
  chainControlDefinitions, effectControlDefinitions, effectParameterDescriptors, EFFECT_NAMES,
  findEffectChain, findTrackEffect, getEffectParameter,
  type TrackEffect, type TrackEffectKind,
} from './trackEffects';

export type InsertTarget = Exclude<keyof ChannelSettings, 'enabled' | 'compressor' | 'parametric' | 'effects'>;
export type ReturnTarget = 'echoGain' | 'roomGain' | 'feedback' | 'delayBeats';
export type SendTarget = 'echoSend' | 'roomSend';
export type ChannelMixTarget =
  | 'gain'
  | 'pan'
  | 'masterGain'
  | 'crossfader'
  | SendTarget
  | ReturnTarget
  | InsertTarget;
export type EffectMixTarget = `effect/${TrackEffectKind | 'chain'}/${string}`;
export type MixTarget = ChannelMixTarget | EffectMixTarget;
export interface MixAddress {
  target: MixTarget;
  trackId?: string;
  /** Stable device/parallel-chain identity. Reordering never changes an envelope's owner. */
  effectId?: string;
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
const channelControls = {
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
} satisfies Record<ChannelMixTarget, ReturnType<typeof control>>;
export const effectMixTarget = (kind: TrackEffectKind | 'chain', key: string): EffectMixTarget =>
  `effect/${kind}/${key}`;
const deviceControls = Object.fromEntries(
  Object.entries({ ...effectControlDefinitions, chain: chainControlDefinitions }).flatMap(([kind, definitions]) =>
    definitions.map((definition) => [effectMixTarget(kind as TrackEffectKind | 'chain', definition.key),
      control(definition.label, definition.min, definition.max, definition.unit ?? '', 'track', definition.factor ?? 1)])),
);
export const mixControls = { ...channelControls, ...deviceControls } as
  Record<MixTarget, ReturnType<typeof control>>;
export const channelMixTargets = Object.keys(channelControls) as ChannelMixTarget[];
export const mixTargets = Object.keys(mixControls) as MixTarget[];
export function isEffectTarget(target: MixTarget): target is EffectMixTarget {
  return target.startsWith('effect/');
}
export function effectAddressParts(address: MixAddress) {
  if (!isEffectTarget(address.target) || !address.effectId) return undefined;
  const [, kind, parameter] = address.target.split('/');
  return { kind, parameter, id: address.effectId };
}
export function effectAddressValue(effects: readonly TrackEffect[] | undefined, address: MixAddress) {
  const part = effectAddressParts(address);
  if (!part || !effects) return undefined;
  if (part.kind === 'chain') {
    const chain = findEffectChain(effects, part.id);
    return chain && (part.parameter === 'gain' ? chain.gain : part.parameter === 'pan' ? chain.pan : undefined);
  }
  const effect = findTrackEffect(effects, part.id);
  return effect?.kind === part.kind ? getEffectParameter(effect, part.parameter) : undefined;
}
export function effectAddresses(trackId: string, effects: readonly TrackEffect[] = []): MixAddress[] {
  return effects.flatMap((effect): MixAddress[] => [
    ...effectParameterDescriptors(effect).map((parameter) => ({
      target: effectMixTarget(effect.kind, parameter.key), trackId, effectId: effect.id,
    })),
    ...(effect.kind === 'rack' ? effect.chains.flatMap((chain) => [
      ...chainControlDefinitions.map((parameter) => ({
        target: effectMixTarget('chain', parameter.key), trackId, effectId: chain.id,
      })),
      ...effectAddresses(trackId, chain.effects),
    ]) : []),
  ]);
}
export function mixAddressLabel(studio: StudioState, address: MixAddress) {
  const track = studio.tracks.find((track) => track.id === address.trackId);
  const part = effectAddressParts(address);
  const describe = (effects: readonly TrackEffect[], id: string): string | undefined => {
    for (const [index, effect] of effects.entries()) {
      const label = `${EFFECT_NAMES[effect.kind]} ${index + 1}`;
      if (effect.id === id) return label;
      if (effect.kind === 'rack') for (const chain of effect.chains) {
        if (chain.id === id) return `${label} · ${chain.name}`;
        const child = describe(chain.effects, id);
        if (child) return `${label} · ${chain.name} · ${child}`;
      }
    }
    return undefined;
  };
  const owner = part && track?.devices?.effects ? describe(track.devices.effects, part.id) : undefined;
  return [track?.name, owner, mixControls[address.target].label].filter(Boolean).join(' · ');
}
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
  if (isEffectTarget(t)) return effectAddressValue(track?.devices?.effects, addr) ?? mixControls[t].min;
  if (isInsert(t)) return (track?.devices ?? neutralChannel)[t];
  if (isSend(t)) return track?.route?.[t === 'echoSend' ? 'echo' : 'room'] ?? 0;
  return t === 'pan' ? (track?.pan ?? 0) : (track?.gain ?? 1);
}
