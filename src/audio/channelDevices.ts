import { ParametricEq } from './parametricEq';
import { TrackEffects } from './trackEffects';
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
  private nodes: AudioNode[];
  private effects: TrackEffects;

  constructor(
    private ctx: BaseAudioContext,
    destination: AudioNode,
  ) {
    this.input = ctx.createBiquadFilter();
    this.input.type = 'lowshelf';
    this.input.frequency.value = 160;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.Q.value = 0.8;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = 4800;
    // An explicit stereo bus duplicates a mono instrument before width processing.
    const stereo = this.stereo = ctx.createGain();
    stereo.channelCountMode = 'explicit';
    stereo.channelCount = 2;
    const split = ctx.createChannelSplitter(2),
      merge = ctx.createChannelMerger(2);
    this.input.connect(this.mid).connect(this.high).connect(stereo).connect(split);
    this.matrix = [];
    for (let source = 0; source < 2; source++) {
      for (let output = 0; output < 2; output++) {
        const coefficient = ctx.createGain();
        split.connect(coefficient, source);
        coefficient.connect(merge, 0, output);
        this.matrix.push(coefficient);
      }
    }
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.knee.value = 10;
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    const processed = ctx.createGain();
    merge.connect(this.dry).connect(processed);
    merge.connect(this.compressor).connect(this.wet).connect(processed);
    this.effects = new TrackEffects(ctx, processed, destination);
    this.effects.set(noEffects, true);
    this.nodes = [
      this.input,
      this.mid,
      this.high,
      stereo,
      split,
      ...this.matrix,
      merge,
      this.compressor,
      this.dry,
      this.wet,
      processed,
    ];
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
    const now = this.ctx.currentTime;
    const adjust = (p: AudioParam, value: number) => {
      if (initial) p.setValueAtTime(value, now);
      else p.setTargetAtTime(value, now, 0.008);
    };
    const eq = s.enabled ? s : neutralChannel;
    if (!this.parametric && eq.parametric?.length) {
      this.high.disconnect(this.stereo);
      this.parametric = new ParametricEq(this.ctx, this.high, this.stereo);
      if (!initial) this.parametric.set(flat,true);
    }
    this.parametric?.set(eq.parametric ?? flat, initial);
    adjust(this.input.gain, eq.low);
    adjust(this.mid.gain, eq.mid);
    adjust(this.mid.frequency, eq.midHz);
    adjust(this.high.gain, eq.high);
    const width = eq.width / 100;
    this.matrix.forEach((gain, i) =>
      adjust(gain.gain, (1 + (i === 0 || i === 3 ? width : -width)) / 2),
    );
    const compress = s.enabled && s.compressor;
    adjust(this.compressor.threshold, s.threshold);
    adjust(this.compressor.ratio, s.ratio);
    adjust(this.compressor.attack, s.attack / 1000);
    adjust(this.compressor.release, s.release / 1000);
    adjust(this.wet.gain, compress ? 10 ** (s.makeup / 20) : 0);
    adjust(this.dry.gain, compress ? 0 : 1);
    this.effects.set(eq.effects ?? noEffects, initial);
  }
  setTempo(bpm: number, at: number) {
    this.effects.setTempo(bpm, at);
  }
  scheduleEffects(clock: ArrangementClock, from: number, to: number, at: (beat: number) => number) {
    this.effects.schedule(clock, from, to, at);
  }
  dispose() {
    this.parametric?.dispose();
    this.effects.dispose();
    for (const node of this.nodes) node.disconnect();
  }
}
