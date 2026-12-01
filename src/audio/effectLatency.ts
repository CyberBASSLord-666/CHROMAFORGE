import type { ChannelSettings } from '../studio/channelSettings';
import type { DrumPad } from '../studio/drumRack';
import { MAX_EFFECT_DEPTH, MAX_EFFECT_UNITS, MAX_RACK_CHAINS, MAX_TRACK_EFFECTS, type TrackEffect } from '../studio/trackEffects';

/** Browser-native, measured delays. Musical delay, room tails and chorus
 * modulation belong to the sound and are not compensated. */
export interface ProductionEffectLatency {
  readonly sampleRate: number;
  readonly oversampling: number;
  readonly compressor: number;
}

function validateCalibration(calibration: ProductionEffectLatency) {
  if (!Number.isFinite(calibration.sampleRate) || calibration.sampleRate <= 0)
    throw Error('Use a positive finite effect calibration sample rate.');
  for (const value of [calibration.oversampling, calibration.compressor])
    if (!Number.isSafeInteger(value) || value < 0 || value > Math.ceil(calibration.sampleRate * 0.05))
      throw Error('Invalid measured browser effect latency.');
}

/** Pure counterpart of TrackEffects.latencyFrames, bounded even if a caller
 * accidentally passes an unparsed cyclic graph. A muted branch remains built
 * and aligned, so muting never changes a rack's signal delay. */
export function trackEffectsLatencyFrames(effects: readonly TrackEffect[] | undefined,
  calibration: ProductionEffectLatency): number {
  validateCalibration(calibration);
  let units = 0;
  const visit = (chain: readonly TrackEffect[], depth: number): number => {
    if (depth > MAX_EFFECT_DEPTH) throw Error('Effect graph exceeds the rack depth limit.');
    if (chain.length > MAX_TRACK_EFFECTS) throw Error('Effect graph exceeds the serial chain limit.');
    let frames = 0;
    for (const effect of chain) {
      if (++units > MAX_EFFECT_UNITS) throw Error('Effect graph exceeds the device limit.');
      if (!effect.enabled) continue;
      if (effect.kind === 'saturation') frames += calibration.oversampling;
      else if (effect.kind === 'rack') {
        if (depth >= MAX_EFFECT_DEPTH || effect.chains.length < 1 || effect.chains.length > MAX_RACK_CHAINS)
          throw Error('Effect graph exceeds the rack depth or branch limit.');
        frames += Math.max(0, ...effect.chains.map(branch => visit(branch.effects, depth + 1)));
      }
    }
    return frames;
  };
  return visit(effects ?? [], 0);
}

/** Compute before allocating an offline export; use calibration measured at
 * that export's sample rate. This mirrors the original ChannelDevices bypass
 * and native compressor, including its unity-ratio intrinsic lookahead. */
export function channelSettingsLatencyFrames(settings: Readonly<ChannelSettings> | undefined,
  calibration: ProductionEffectLatency): number {
  validateCalibration(calibration);
  if (!settings?.enabled) return 0;
  return (settings.compressor ? calibration.compressor : 0) + trackEffectsLatencyFrames(settings.effects, calibration);
}

/** All configured pad strips participate, including pads not struck in the
 * current clip. The fallback factory signal receives the same alignment. */
export function drumRackLatencyFrames(rack: readonly DrumPad[] | undefined,
  calibration: ProductionEffectLatency): number {
  validateCalibration(calibration);
  if (rack && rack.length > 16) throw Error('A drum rack supports up to 16 custom pads.');
  const pending = (rack ?? []).flatMap(pad => pad.devices?.effects ?? []);
  let units = 0;
  while (pending.length) {
    const effect = pending.pop()!;
    if (++units > MAX_EFFECT_UNITS) throw Error('A drum rack supports up to 64 stored effect devices across its pads.');
    if (effect.kind === 'rack') {
      if (effect.chains.length > MAX_RACK_CHAINS) throw Error('Effect graph exceeds the branch limit.');
      for (const chain of effect.chains) {
        if (chain.effects.length > MAX_TRACK_EFFECTS) throw Error('Effect graph exceeds the serial chain limit.');
        pending.push(...chain.effects);
      }
    }
  }
  return Math.max(0, ...(rack ?? []).map(pad => channelSettingsLatencyFrames(pad.devices, calibration)));
}
