import type { ReturnTarget } from '../studio/mixTargets';
import { defaultRouting, type StudioRouting, type TrackRoute } from '../studio/routing';
import { ChannelDevices } from './channelDevices';
import { LatencyPad } from './latencyPad';
import { createBudgetedDelay, type BudgetedDelay } from './delayBudget';
import { neutralChannel, type ChannelSettings } from '../studio/channelSettings';
import type { ArrangementClock } from '../studio/tempoClock';

const impulses = new WeakMap<BaseAudioContext, AudioBuffer>();
function roomImpulse(ctx: BaseAudioContext) {
  const existing = impulses.get(ctx);
  if (existing) return existing;
  const duration = 1.65;
  const buffer = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = 99817 + ch * 8009,
      damped = 0;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      damped = damped * 0.38 + (seed / 2147483648) * 0.62;
      if (i > ctx.sampleRate * 0.022) data[i] = damped * Math.exp((-7 * i) / data.length);
    }
    for (const [time, gain] of [
      [0.013, 0.55],
      [0.029, 0.36],
      [0.046, 0.22],
    ]) {
      data[Math.round(ctx.sampleRate * (time + 0.004 * ch))] += gain;
    }
  }
  impulses.set(ctx, buffer);
  return buffer;
}

/** Both the live engine and song exporter connect their tracks to this same graph. */
export class ReturnBus {
  readonly echo: DelayNode;
  private readonly echoStorage: BudgetedDelay;
  readonly room: ConvolverNode;
  private echoLevel: GainNode;
  private roomLevel: GainNode;
  private feedback: GainNode;
  private damping: BiquadFilterNode;
  private groups = new Map<string, GainNode>();
  private groupInputs = new Map<string, GainNode>();
  private groupDevices = new Map<string, ChannelDevices>();
  private echoDevices?: ChannelDevices;
  private roomDevices?: ChannelDevices;
  private readonly directAlignment: LatencyPad;
  private readonly echoAlignment: LatencyPad;
  private readonly roomAlignment: LatencyPad;
  private readonly groupAlignments = new Map<string, LatencyPad>();
  private alignmentFrames = 0;
  private ducks = new Map<string, { input: GainNode; key?: GainNode; node: AudioWorkletNode }>();
  private detachDuck(id: string) {
    const old = this.ducks.get(id);
    if (!old) return;
    old.input.disconnect(old.node, 0, 0);
    old.key?.disconnect(old.node, 0, 1);
    old.node.disconnect();
    old.node.port.postMessage('dispose');
    old.node.port.close();
    if (id !== this.detectorOnly) old.input.connect(this.master);
    this.ducks.delete(id);
  }
  private config = defaultRouting;
  private bpm = 120;
  get echoLatencyFrames() { return this.echoDevices?.latencyFrames ?? 0; }
  get roomLatencyFrames() { return this.roomDevices?.latencyFrames ?? 0; }
  groupLatencyFrames(id: string) { return this.groupDevices.get(id)?.latencyFrames ?? 0; }
  get latencyFrames() { return Math.max(this.echoLatencyFrames, this.roomLatencyFrames, 0,
    ...[...this.groupDevices.values()].map(strip => strip.latencyFrames)); }
  setLatencyAlignment(totalFrames: number) {
    if (totalFrames < this.latencyFrames) throw Error('Bus alignment is shorter than its insert latency.');
    this.directAlignment.setFrames(totalFrames);
    this.echoAlignment.setFrames(totalFrames - this.echoLatencyFrames);
    this.roomAlignment.setFrames(totalFrames - this.roomLatencyFrames);
    for (const [id, alignment] of this.groupAlignments)
      alignment.setFrames(totalFrames - this.groupLatencyFrames(id));
    this.alignmentFrames = totalFrames;
  }
  constructor(
    private ctx: BaseAudioContext,
    readonly master: AudioNode,
    private detectorOnly?: string,
  ) {
    this.echoStorage = createBudgetedDelay(ctx, 12);
    this.echo = this.echoStorage.node;
    const nodes: AudioNode[] = [this.echo];
    const own = <T extends AudioNode>(node: T): T => { nodes.push(node); return node; };
    try {
      this.feedback = own(ctx.createGain());
      this.damping = own(ctx.createBiquadFilter());
      this.damping.type = 'lowpass';
      this.damping.frequency.value = 4400;
      this.echoLevel = own(ctx.createGain());
      this.directAlignment = new LatencyPad(ctx, master); own(this.directAlignment.input);
      this.echoAlignment = new LatencyPad(ctx, this.echoLevel); own(this.echoAlignment.input);
      this.echo.connect(this.echoAlignment.input); this.echoLevel.connect(master);
      this.echo.connect(this.damping).connect(this.feedback).connect(this.echo);
      this.room = own(ctx.createConvolver());
      this.room.buffer = roomImpulse(ctx);
      this.roomLevel = own(ctx.createGain());
      this.roomAlignment = new LatencyPad(ctx, this.roomLevel); own(this.roomAlignment.input);
      this.room.connect(this.roomAlignment.input); this.roomLevel.connect(master);
    } catch (error) {
      for (const node of nodes) node.disconnect();
      this.echoStorage.dispose();
      throw error;
    }
  }
  configure(config: StudioRouting, initial = false, currentBpm = this.bpm) {
    const divisionChanged = this.config.delayBeats !== config.delayBeats;
    this.config = config;
    const now = this.ctx.currentTime;
    const adjust = (p: AudioParam, value: number) => {
      if (initial) p.setValueAtTime(value, now);
      else p.setTargetAtTime(value, now, 0.008);
    };
    adjust(this.echoLevel.gain, config.echoGain);
    adjust(this.roomLevel.gain, config.roomGain);
    adjust(this.feedback.gain, config.feedback);
    const returns = (kind: 'echo' | 'room', settings?: ChannelSettings) => {
      const field = kind === 'echo' ? 'echoDevices' : 'roomDevices';
      let strip = this[field];
      if (!strip && settings) {
        const source = kind === 'echo' ? this.echo : this.room;
        const alignment = kind === 'echo' ? this.echoAlignment : this.roomAlignment;
        strip = new ChannelDevices(this.ctx, alignment.input);
        source.disconnect(alignment.input); source.connect(strip.input); this[field] = strip;
      }
      strip?.set(settings ?? neutralChannel, initial);
      strip?.setTempo(currentBpm, now);
    };
    returns('echo', config.echoDevices); returns('room', config.roomDevices);
    for (const group of config.groups) {
      let node = this.groups.get(group.id);
      if (!node) {
        node = this.ctx.createGain();
        node.gain.value = group.mute ? 0 : group.gain;
        if (group.id !== this.detectorOnly) node.connect(this.master);
        this.groups.set(group.id, node);
        const alignment = new LatencyPad(this.ctx, node);
        this.groupAlignments.set(group.id, alignment);
        const input = this.ctx.createGain(); input.connect(alignment.input); this.groupInputs.set(group.id, input);
      } else adjust(node.gain, group.mute ? 0 : group.gain);
      let strip = this.groupDevices.get(group.id);
      if (!strip && group.devices) {
        const input = this.groupInputs.get(group.id)!;
        const alignment = this.groupAlignments.get(group.id)!;
        strip = new ChannelDevices(this.ctx, alignment.input);
        input.disconnect(alignment.input); input.connect(strip.input); this.groupDevices.set(group.id, strip);
      }
      strip?.set(group.devices ?? neutralChannel, initial);
      strip?.setTempo(currentBpm, now);
    }
    for (const [id, old] of this.ducks) {
      const group = config.groups.find((g) => g.id === id);
      if (!group) {
        this.detachDuck(id);
        continue;
      }
      const nextKey = group.duck ? this.groups.get(group.duck.key) : undefined;
      if (old.key !== nextKey) {
        old.key?.disconnect(old.node, 0, 1);
        nextKey?.connect(old.node, 0, 1);
        old.key = nextKey;
      }
      // Keep the bounded group strip connected. At unity ratio its existing
      // gain reduction releases smoothly when a musician bypasses the effect.
      if (!nextKey) {
        old.node.parameters.get('ratio')!.setValueAtTime(1, now);
        old.node.parameters.get('release')!.setValueAtTime(10, now);
      }
    }
    for (const group of config.groups) {
      if (!group.duck || group.id === this.detectorOnly) continue;
      const input = this.groups.get(group.id)!,
        key = this.groups.get(group.duck.key);
      if (!key) continue;
      let duck = this.ducks.get(group.id);
      if (!duck) {
        const { threshold, ratio, attack, release } = group.duck;
        const node = new AudioWorkletNode(this.ctx, 'chromaforge-group-ducker', {
          numberOfInputs: 2,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit',
          parameterData: { threshold, ratio, attack, release },
        });
        input.disconnect(this.master);
        input.connect(node, 0, 0);
        key.connect(node, 0, 1);
        node.connect(this.master);
        duck = { node, input, key };
        this.ducks.set(group.id, duck);
      } else {
        for (const name of ['threshold', 'ratio', 'attack', 'release'] as const)
          adjust(duck.node.parameters.get(name)!, group.duck[name]);
      }
    }
    for (const [id, node] of this.groups) {
      if (!config.groups.some((g) => g.id === id)) {
        node.disconnect();
        this.groupInputs.get(id)?.disconnect(); this.groupInputs.delete(id);
        this.groupDevices.get(id)?.dispose(); this.groupDevices.delete(id);
        this.groupAlignments.get(id)?.dispose(); this.groupAlignments.delete(id);
        this.groups.delete(id);
      }
    }
    if (initial || divisionChanged) this.setTempo(currentBpm, now, initial);
    this.setLatencyAlignment(Math.max(this.alignmentFrames, this.latencyFrames));
  }
  divisionAutomated = false;
  automationParam(target: ReturnTarget): AudioParam {
    if (target === 'delayBeats') return this.echo.delayTime;
    return target === 'roomGain'
      ? this.roomLevel.gain
      : target === 'echoGain'
        ? this.echoLevel.gain
        : this.feedback.gain;
  }
  setTempo(bpm: number, at: number, initial = false) {
    this.bpm = bpm;
    this.echoDevices?.setTempo(bpm, at); this.roomDevices?.setTempo(bpm, at);
    for (const strip of this.groupDevices.values()) strip.setTempo(bpm, at);
    if (this.divisionAutomated) return;
    const value = Math.min(12, (60 * this.config.delayBeats) / bpm);
    if (initial) this.echo.delayTime.setValueAtTime(value, at);
    else this.echo.delayTime.setTargetAtTime(value, at, 0.012);
  }
  group(route: TrackRoute) {
    return (route.group && this.groupInputs.get(route.group)) || this.directAlignment.input;
  }
  scheduleEffects(clock: ArrangementClock, from: number, to: number, at: (beat: number) => number) {
    this.echoDevices?.scheduleEffects(clock, from, to, at);
    this.roomDevices?.scheduleEffects(clock, from, to, at);
    for (const strip of this.groupDevices.values()) strip.scheduleEffects(clock, from, to, at);
  }
  sendLevel(route: TrackRoute) {
    const group = this.config.groups.find((g) => g.id === route.group);
    return group?.mute || route.group === this.detectorOnly ? 0 : (group?.gain ?? 1);
  }
  dispose() {
    for (const id of this.ducks.keys()) this.detachDuck(id);
    this.echoDevices?.dispose(); this.roomDevices?.dispose();
    for (const strip of this.groupDevices.values()) strip.dispose(); this.groupDevices.clear();
    this.directAlignment.dispose(); this.echoAlignment.dispose(); this.roomAlignment.dispose();
    for (const alignment of this.groupAlignments.values()) alignment.dispose(); this.groupAlignments.clear();
    for (const node of [
      this.feedback,
      this.damping,
      this.echoLevel,
      this.room,
      this.roomLevel,
      ...this.groups.values(),
      ...this.groupInputs.values(),
    ])
      node.disconnect();
    this.echoStorage.dispose();
    this.groups.clear();
    this.groupInputs.clear();
  }
}
