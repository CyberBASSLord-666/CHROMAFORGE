import { parseEqBands, type EqBand } from './parametricEq';
import { parseTrackEffects, type TrackEffect } from './trackEffects';
import { bool, bounded, record } from '../model/types';

export interface ChannelSettings {
  parametric?: EqBand[];
  effects?: TrackEffect[];
  enabled: boolean;
  low: number;
  mid: number;
  high: number;
  midHz: number;
  width: number;
  compressor: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeup: number;
}

export const neutralChannel: Readonly<ChannelSettings> = Object.freeze({
  enabled: true,
  low: 0,
  mid: 0,
  high: 0,
  midHz: 1000,
  width: 100,
  compressor: false,
  threshold: -18,
  ratio: 4,
  attack: 10,
  release: 180,
  makeup: 0,
});
export function parseChannelSettings(raw: unknown): ChannelSettings {
  const s = record(raw);
  const bands = s.parametric === undefined ? undefined : parseEqBands(s.parametric);
  const effects = s.effects === undefined ? undefined : parseTrackEffects(s.effects);
  return {
    ...(bands?.length ? {parametric:bands} : {}),
    ...(effects?.length ? {effects} : {}),
    enabled: bool(s.enabled, 'channel devices'),
    compressor: bool(s.compressor, 'compressor'),
    low: bounded(s.low, -18, 18, 'low shelf'),
    mid: bounded(s.mid, -18, 18, 'mid gain'),
    high: bounded(s.high, -18, 18, 'high shelf'),
    midHz: bounded(s.midHz, 100, 12000, 'mid frequency'),
    width: bounded(s.width, 0, 200, 'stereo width'),
    threshold: bounded(s.threshold, -60, 0, 'threshold'),
    ratio: bounded(s.ratio, 1, 20, 'ratio'),
    attack: bounded(s.attack, 1, 500, 'attack'),
    release: bounded(s.release, 10, 1000, 'release'),
    makeup: bounded(s.makeup, -12, 12, 'makeup gain'),
  };
}
