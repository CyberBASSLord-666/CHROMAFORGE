import { ParametricEq } from './parametricEq';
import { channelCompressorLatencyFrames, TrackEffects, type EffectSampler } from './trackEffects';
import type { TrackEffect } from '../studio/trackEffects';
import type { ArrangementClock } from '../studio/tempoClock';
import type { EqBand } from '../studio/parametricEq';
import type { InsertTarget } from '../studio/mixTargets';
import { neutralChannel, type ChannelSettings } from '../studio/channelSettings';

const flat: EqBand[] = [];
const noEffects: TrackEffect[] = [];

/** Pre-fader EQ, mid/side width and feed-forward compression, shared by monitoring and WAV export. */
export class ChannelDevices {
  readonly input: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private matrix: GainNode[];
  private stereo: GainNode;
  private parametric?: ParametricEq;
  private compressor: DynamicsCompressorNode;
  private dry: GainNode;
  private wet: GainNode;
  private readonly nodes: AudioNode[] = [];
  private effects: TrackEffects;
  private compressing = false;
  private disposed = false;
  get latencyFrames() {
    return this.disposed ? 0 : this.effects.latencyFrames + (this.compressing ? channelCompressorLatencyFrames(this.ctx) : 0);
  }

  constructor(
    private ctx: BaseAudioContext,
    destination: AudioNode,
  ) {
    const own = <T extends AudioNode>(node: T): T => { this.nodes.push(node); return node; };
    try {
      this.input = own(ctx.createBiquadFilter());
      this.input.type = 'lowshelf';
      this.input.frequency.value = 160;
      this.mid = own(ctx.createBiquadFilter());
      this.mid.type = 'peaking';
      this.mid.Q.value = 0.8;
      this.high = own(ctx.createBiquadFilter());
      this.high.type = 'highshelf';
      this.high.frequency.value = 4800;
      // An explicit stereo bus duplicates a mono instrument before width processing.
      const stereo = this.stereo = own(ctx.createGain());
      stereo.channelCountMode = 'explicit';
      stereo.channelCount = 2;
      const split = own(ctx.createChannelSplitter(2)),
        merge = own(ctx.createChannelMerger(2));
      this.input.connect(this.mid).connect(this.high).connect(stereo).connect(split);
      this.matrix = [];
      for (let source = 0; source < 2; source++) {
        for (let output = 0; output < 2; output++) {
          const coefficient = own(ctx.createGain());
          split.connect(coefficient, source);
          coefficient.connect(merge, 0, output);
          this.matrix.push(coefficient);
        }
      }
      this.compressor = own(ctx.createDynamicsCompressor());
      this.compressor.knee.value = 10;
      this.dry = own(ctx.createGain());
      this.wet = own(ctx.createGain());
      const processed = own(ctx.createGain());
      merge.connect(this.dry).connect(processed);
      merge.connect(this.compressor).connect(this.wet).connect(processed);
      this.effects = new TrackEffects(ctx, processed, destination);
      this.effects.set(noEffects, true);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  get widthParams() {
    return this.matrix.map((n) => n.gain);
  }
  automationParam(target: Exclude<InsertTarget, 'width'>): AudioParam {
    switch (target) {
      case 'makeup':
        return this.wet.gain;
      case 'low':
        return this.input.gain;
      case 'mid':
        return this.mid.gain;
      case 'midHz':
        return this.mid.frequency;
      case 'high':
        return this.high.gain;
      default:
        return this.compressor[target];
    }
  }
  set(s: ChannelSettings, initial = false) {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const adjust = (p: AudioParam, value: number) => {
      if (initial) p.setValueAtTime(value, now);
      else p.setTargetAtTime(value, now, 0.008);
    };
    const eq = s.enabled ? s : neutralChannel;
    if (!this.parametric && eq.parametric?.length) {
      const candidate = new ParametricEq(this.ctx, this.high, this.stereo, { deferOutput: true });
      let directDetached = false;
      try {
        if (!initial) candidate.set(flat, true);
        candidate.set(eq.parametric, initial);
        // Keep the working direct route until the complete EQ is ready.
        this.high.disconnect(this.stereo);
        directDetached = true;
        candidate.activate();
      } catch (error) {
        candidate.dispose();
        if (directDetached) {
          try { this.high.connect(this.stereo); } catch { /* A closing context may also reject restoration. */ }
        }
        throw error;
      }
      this.parametric = candidate;
    } else this.parametric?.set(eq.parametric ?? flat, initial);
    adjust(this.input.gain, eq.low);
    adjust(this.mid.gain, eq.mid);
    adjust(this.mid.frequency, eq.midHz);
    adjust(this.high.gain, eq.high);
    const width = eq.width / 100;
    this.matrix.forEach((gain, i) =>
      adjust(gain.gain, (1 + (i === 0 || i === 3 ? width : -width)) / 2),
    );
    const compress = s.enabled && s.compressor;
    this.compressing = compress;
    adjust(this.compressor.threshold, s.threshold);
    adjust(this.compressor.ratio, s.ratio);
    adjust(this.compressor.attack, s.attack / 1000);
    adjust(this.compressor.release, s.release / 1000);
    adjust(this.wet.gain, compress ? 10 ** (s.makeup / 20) : 0);
    adjust(this.dry.gain, compress ? 0 : 1);
    this.effects.set(eq.effects ?? noEffects, initial);
  }
  setTempo(bpm: number, at: number) {
    if (!this.disposed) this.effects.setTempo(bpm, at);
  }
  scheduleEffects(clock: ArrangementClock, from: number, to: number, at: (beat: number) => number,
    sample?: EffectSampler) {
    if (this.disposed) return;
    const seconds = this.compressing ? channelCompressorLatencyFrames(this.ctx) / this.ctx.sampleRate : 0;
    this.effects.schedule(clock, from, to, seconds ? beat => at(beat) + seconds : at, sample);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try { this.parametric?.dispose(); } catch { /* Release every owned component after a child failure. */ }
    try { this.effects?.dispose(); } catch { /* A partial constructor may not have created the insert graph. */ }
    for (const node of this.nodes) { try { node.disconnect(); } catch { /* Continue after context or node teardown. */ } }
    this.nodes.length = 0;
    this.parametric = undefined;
  }
}
