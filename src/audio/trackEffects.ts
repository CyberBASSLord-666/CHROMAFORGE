import { parametricQ } from '../studio/parametricEq';
import { chainControlDefinitions, effectControlDefinitions, effectiveTrackEffects, type RackEffect, type TrackEffect } from '../studio/trackEffects';
import { rackEffectSampler } from './effectMacros';
import type { ProductionEffectLatency } from './effectLatency';
import { createBudgetedDelay, type BudgetedDelay } from './delayBudget';
import { LatencyPad } from './latencyPad';
export { channelSettingsLatencyFrames, trackEffectsLatencyFrames, drumRackLatencyFrames, type ProductionEffectLatency } from './effectLatency';
import { chorusDelay, dbGain as db, delaySeconds, ROOM_DELAYS, roomFeedback } from './effectDsp';
import { EffectPhase, sampledControl, scheduleEffectParameter, type EffectClock as Clock,
  type EffectSampler, type NativeValue } from './effectAutomation';
export type { EffectSampler } from './effectAutomation';

const saturateCurve = Float32Array.from({ length: 32769 }, (_, i) => Math.tanh(4 * (i / 16384 - 1)));
const identityCurve = Float32Array.from({ length: 32769 }, (_, i) => 64 * (i / 16384 - 1));
const registrations = new WeakMap<BaseAudioContext, Promise<void>>();
const oversamplingLatency = new WeakMap<BaseAudioContext, number>();
const compressorLatency = new WeakMap<BaseAudioContext, number>();
const measuredLatency = new Map<number, Promise<ProductionEffectLatency>>();
export const channelCompressorLatencyFrames = (ctx: BaseAudioContext) => compressorLatency.get(ctx) ?? 0;

/** Measure native oversampling and compressor delays once per sample rate,
 * before allocating a full offline export if desired. Rejections are retryable. */
export function measureProductionEffectLatency(rate: number): Promise<ProductionEffectLatency> {
  if (!Number.isFinite(rate) || rate <= 0) return Promise.reject(Error('Use a positive finite effect calibration sample rate.'));
  let pending = measuredLatency.get(rate);
  if (!pending) {
    pending = (async () => {
      const frames = Math.max(2048, Math.ceil(rate * 0.05));
      const context = new OfflineAudioContext(2, frames, rate);
      const buffer = context.createBuffer(1, frames, rate);
      buffer.getChannelData(0)[128] = 1 / 64;
      const source = context.createBufferSource(), shape = context.createWaveShaper(), compressor = context.createDynamicsCompressor(),
        merge = context.createChannelMerger(2);
      source.buffer = buffer; shape.curve = identityCurve; shape.oversample = '4x';
      compressor.ratio.value = 1; compressor.threshold.value = 0; compressor.knee.value = 0;
      source.connect(shape).connect(merge, 0, 0); source.connect(compressor).connect(merge, 0, 1);
      merge.connect(context.destination); source.start();
      const rendered = await context.startRendering();
      const measure = (channel: number) => {
        const samples = rendered.getChannelData(channel); let peak = 0;
        for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i]) > Math.abs(samples[peak])) peak = i;
        if (peak < 128 || peak >= frames - 128 || Math.abs(samples[peak]) < 0.001)
          throw Error('Could not measure intrinsic browser effect latency.');
        return peak - 128;
      };
      return Object.freeze({ sampleRate: rate, oversampling: measure(0), compressor: measure(1) });
    })();
    measuredLatency.set(rate, pending);
    void pending.catch(() => measuredLatency.delete(rate));
  }
  return pending;
}

/** Await this once before creating strips in a live or offline context. */
export function registerProductionEffects(ctx: BaseAudioContext): Promise<void> {
  const existing = registrations.get(ctx);
  if (existing) return existing;
  const pending = Promise.all([
    ctx.audioWorklet.addModule(new URL('./production-dynamics.js', import.meta.url).href),
    measureProductionEffectLatency(ctx.sampleRate),
  ]).then(([, frames]) => { oversamplingLatency.set(ctx, frames.oversampling); compressorLatency.set(ctx, frames.compressor); });
  registrations.set(ctx, pending);
  void pending.catch(() => registrations.delete(ctx));
  return pending;
}

interface Binding {
  param: AudioParam; keys: string[]; value: NativeValue; time?: boolean; owner?: string;
  base?: (key: string) => number; fallback?: () => number;
}
type Schedule = (clock: Clock, from: number, to: number, at: (beat: number) => number, sample?: EffectSampler) => void;
interface Unit {
  id: string; key: string; input: AudioNode; output: AudioNode;
  set: (effect: TrackEffect, initial: boolean) => void; schedule: Schedule;
  tempo: (bpm: number, at: number) => void; latency: () => number; dispose: () => void;
}
interface Path { units: Unit[]; level: GainNode }
const layout = (e: TrackEffect): string => e.kind === 'filter' ? e.kind + '/' + e.type
  : e.kind === 'motion' ? e.kind + '/' + e.mode
    : e.kind === 'rack' ? 'rack/' + e.chains.map(c => c.id + '[' + c.effects.filter(e => e.enabled)
      .map(e => e.id + ':' + layout(e)).join(',') + ']').join('/') : e.kind;

/** Construction is transactional: no native delay lease or independent
 * oscillator/worklet survives a failed unit or nested graph allocation. */
class EffectAllocation {
  private nodes: AudioNode[] = [];
  private delays: BudgetedDelay[] = [];
  private children: { dispose(): void }[] = [];
  private disposed = false;
  constructor(private ctx: BaseAudioContext) {}
  node<T extends AudioNode>(node: T): T { this.nodes.push(node); return node; }
  delay(seconds: number, channels = 2) {
    const delay = createBudgetedDelay(this.ctx, seconds, channels);
    this.delays.push(delay); return this.node(delay.node);
  }
  own<T extends { dispose(): void }>(value: T): T { this.children.push(value); return value; }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const child of this.children.reverse()) { try { child.dispose(); } catch { /* Continue releasing the complete failed graph. */ } }
    for (const node of this.nodes) {
      const scheduled = node as AudioScheduledSourceNode;
      if (typeof scheduled.stop === 'function') { try { scheduled.stop(); } catch { /* Already stopped. */ } }
      const worklet = node as AudioWorkletNode;
      if (worklet.port) {
        try { worklet.port.postMessage('dispose'); } catch { /* Port was already closed by its owner. */ }
        worklet.port.close();
      }
      try { node.disconnect(); } catch { /* Context teardown may already have disconnected a node. */ }
    }
    for (const delay of this.delays) { try { delay.dispose(); } catch { /* The lease releases in a finally block. */ } }
    this.nodes = []; this.delays = []; this.children = [];
  }
}

/** Shared by monitored, frozen and offline strips. Existing flat strips keep
 * the same native topology and gain. Graph addresses follow IDs, never order. */
export class TrackEffects {
  private current?: Path;
  private retiring?: Path;
  private timer?: ReturnType<typeof setTimeout>;
  private previous?: readonly TrackEffect[];
  private bpm = 120;
  private lastWindow?: { clock: Clock; from: number; to: number; at: (beat: number) => number; sample?: EffectSampler };
  constructor(private ctx: BaseAudioContext, private input: AudioNode, private output: AudioNode) {}
  get latencyFrames() { return this.current?.units.reduce((sum, unit) => sum + unit.latency(), 0) ?? 0; }

  private adjust(param: AudioParam, value: number, initial: boolean) {
    const now = this.ctx.currentTime;
    if (initial) param.setValueAtTime(value, now);
    else param.setTargetAtTime(value, now, 0.008);
  }

  private unit(original: TrackEffect): Unit {
    const resources = new EffectAllocation(this.ctx);
    try {
      const unit = this.createUnit(original, resources);
      let disposed = false;
      return { ...unit, dispose: () => {
        if (disposed) return;
        disposed = true;
        try { unit.dispose(); } finally { resources.dispose(); }
      } };
    } catch (error) { resources.dispose(); throw error; }
  }

  private createUnit(original: TrackEffect, resources: EffectAllocation): Unit {
    const ctx = this.ctx;
    let settings = original, clock: Clock | undefined, sample: EffectSampler | undefined, scheduled = false;
    const common = { id: original.id, key: layout(original) };
    const scalar = (key: string) => (settings as unknown as Record<string, number>)[key];
    const binding = (param: AudioParam, key: string, convert = (n: number) => n): Binding =>
      ({ param, keys: [key], value: read => convert(read(key)) });
    const read = (entry: Binding, key: string, beat: number, side: 'left' | 'right') => {
      const base = entry.base?.(key) ?? scalar(key);
      const value = sampledControl(sample, entry.owner ?? settings.id, key, beat, base, side);
      const definition = (entry.owner ? chainControlDefinitions : effectControlDefinitions[settings.kind]).find(p => p.key === key)!;
      return Math.max(definition.min, Math.min(definition.max, value));
    };
    const make = (input: AudioNode, output: AudioNode, nodes: AudioNode[], bindings: Binding[], options: {
      beforeSet?: () => void; configure?: (initial: boolean) => void; startSchedule?: (at: number) => void;
      sampler?: (sample?: EffectSampler) => EffectSampler | undefined;
      scheduleChildren?: Schedule; tempo?: (bpm: number, at: number) => void;
      dispose?: () => void; latency?: () => number;
      parameterLatency?: (binding: Binding) => number;
    } = {}): Unit => ({ ...common, input, output,
      set: (next, initial) => {
        settings = next;
        options.beforeSet?.();
        for (const entry of bindings) this.adjust(entry.param,
          !scheduled && entry.fallback ? entry.fallback()
            : entry.value(key => entry.base?.(key) ?? scalar(key), 0, 0, 'right'), initial);
        options.configure?.(initial);
      },
      schedule: (nextClock, from, to, at, nextSample) => {
        const start = at(from), finish = at(to);
        if (finish <= start || finish + (options.latency?.() ?? 0) / ctx.sampleRate <= ctx.currentTime) return;
        clock = nextClock; sample = options.sampler ? options.sampler(nextSample) : nextSample; scheduled = true;
        options.startSchedule?.(Math.max(start, ctx.currentTime));
        for (const entry of bindings) {
          if (!sample && !entry.time) continue;
          // Controls after an intrinsic delay must follow the same source
          // sample as input controls. Intentional echoes are not PDC latency.
          const seconds = (options.parameterLatency?.(entry) ?? 0) / ctx.sampleRate;
          const parameterAt = seconds ? (beat: number) => at(beat) + seconds : at;
          const first = clock.beatAt(clock.secondsAt(from) + Math.max(0, ctx.currentTime - parameterAt(from)));
          scheduleEffectParameter(entry.param, clock, first, to, parameterAt, entry.keys, entry.owner ?? settings.id, sample,
            (key, beat, side) => read(entry, key, beat, side), entry.value, entry.time ? 1024 : 256);
        }
        options.scheduleChildren?.(clock, from, to, at, sample);
      },
      tempo: (bpm, at) => options.tempo?.(bpm, at), latency: options.latency ?? (() => 0),
      dispose: () => { options.dispose?.(); for (const node of nodes) node.disconnect(); },
    });

    if (original.kind === 'filter') {
      const filter = resources.node(ctx.createBiquadFilter()); filter.type = original.type;
      return make(filter, filter, [filter], [
        binding(filter.frequency, 'frequency', n => Math.min(n, ctx.sampleRate * 0.499)),
        binding(filter.Q, 'q', n => parametricQ(original.type, n)),
      ]);
    }
    if (original.kind === 'saturation') {
      const input = resources.node(ctx.createGain()), drive = resources.node(ctx.createGain()), shape = resources.node(ctx.createWaveShaper()),
        dryScale = resources.node(ctx.createGain()), dryShape = resources.node(ctx.createWaveShaper()),
        dry = resources.node(ctx.createGain()), wet = resources.node(ctx.createGain()), output = resources.node(ctx.createGain());
      shape.curve = saturateCurve; shape.oversample = '4x';
      dryScale.gain.value = 1 / 64; dryShape.curve = identityCurve; dryShape.oversample = '4x';
      input.connect(dryScale).connect(dryShape).connect(dry).connect(output);
      input.connect(drive).connect(shape).connect(wet).connect(output);
      return make(input, output, [input, drive, shape, dryScale, dryShape, dry, wet, output], [
        binding(drive.gain, 'drive', n => db(n) / 4), binding(dry.gain, 'mix', n => 1 - n),
        binding(wet.gain, 'mix'), binding(output.gain, 'output', db),
      ], { latency: () => oversamplingLatency.get(ctx) ?? 0,
        parameterLatency: entry => entry.keys.includes('drive') ? 0 : oversamplingLatency.get(ctx) ?? 0 });
    }
    if (original.kind === 'compressor' || original.kind === 'gate') {
      const node = resources.node(new AudioWorkletNode(ctx, 'chromaforge-production-' + original.kind, {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
      }));
      return make(node, node, [node], effectControlDefinitions[original.kind].map(p => binding(node.parameters.get(p.key)!, p.key)),
        { dispose: () => { node.port.postMessage('dispose'); node.port.close(); } });
    }
    if (original.kind === 'delay') {
      const input = resources.node(ctx.createGain()), delay = resources.delay(32), feedback = resources.node(ctx.createGain()),
        damping = resources.node(ctx.createBiquadFilter()), wet = resources.node(ctx.createGain()), dry = resources.node(ctx.createGain()), output = resources.node(ctx.createGain());
      damping.type = 'lowpass'; damping.Q.value = parametricQ('lowpass', Math.SQRT1_2);
      input.connect(delay).connect(wet).connect(output); input.connect(dry).connect(output);
      delay.connect(damping).connect(feedback).connect(delay);
      return make(input, output, [input, delay, feedback, damping, wet, dry, output], [
        { param: delay.delayTime, keys: ['beats', 'time'], time: true,
          value: (read, beat, _seconds, side) => delaySeconds(settings.kind === 'delay' && settings.sync,
            read('beats'), read('time'), clock?.bpmAt(beat, side) ?? this.bpm) },
        binding(feedback.gain, 'feedback'), binding(damping.frequency, 'damping', n => Math.min(n, ctx.sampleRate * 0.499)),
        binding(wet.gain, 'mix'), binding(dry.gain, 'mix', n => 1 - n),
      ], { tempo: (bpm, at) => {
        if (!scheduled && settings.kind === 'delay') delay.delayTime.setValueAtTime(delaySeconds(settings.sync, settings.beats, settings.time, bpm), at);
      } });
    }
    if (original.kind === 'reverb') {
      const input = resources.node(ctx.createGain()), pre = resources.delay(0.2), split = resources.node(ctx.createChannelSplitter(2)),
        merge = resources.node(ctx.createChannelMerger(2)), wet = resources.node(ctx.createGain()), dry = resources.node(ctx.createGain()), output = resources.node(ctx.createGain());
      input.channelCount = 2; input.channelCountMode = 'explicit';
      input.connect(pre).connect(split); input.connect(dry).connect(output);
      const nodes: AudioNode[] = [input, pre, split, merge, wet, dry, output];
      const bindings: Binding[] = [binding(pre.delayTime, 'predelay', n => n / 1000),
        binding(wet.gain, 'mix'), binding(dry.gain, 'mix', n => 1 - n)];
      for (let channel = 0; channel < 2; channel++) for (const duration of ROOM_DELAYS) {
        const delay = resources.delay(0.1, 1), feedback = resources.node(ctx.createGain()), damping = resources.node(ctx.createBiquadFilter()), level = resources.node(ctx.createGain());
        const seconds = duration + channel * 0.0013;
        delay.delayTime.value = seconds; damping.type = 'lowpass';
        damping.Q.value = parametricQ('lowpass', Math.SQRT1_2); level.gain.value = 0.25;
        split.connect(delay, channel); delay.connect(damping).connect(feedback).connect(delay);
        delay.connect(level).connect(merge, 0, channel); nodes.push(delay, feedback, damping, level);
        bindings.push(binding(feedback.gain, 'decay', n => roomFeedback(seconds, n)),
          binding(damping.frequency, 'damping', n => Math.min(n, ctx.sampleRate * 0.499)));
      }
      let source: AudioNode = merge;
      for (const seconds of [0.005, 0.0017]) {
        const sum = resources.node(ctx.createGain()), delay = resources.delay(0.01), feedforward = resources.node(ctx.createGain()),
          feedback = resources.node(ctx.createGain()), result = resources.node(ctx.createGain());
        delay.delayTime.value = seconds;
        source.connect(sum).connect(delay).connect(result);
        source.connect(feedforward).connect(result); result.connect(feedback).connect(sum);
        bindings.push(binding(feedforward.gain, 'diffusion', n => -n), binding(feedback.gain, 'diffusion'));
        nodes.push(sum, delay, feedforward, feedback, result); source = result;
      }
      source.connect(wet).connect(output);
      return make(input, output, nodes, bindings);
    }
    if (original.kind === 'rack') {
      let resolved: RackEffect = original;
      const input = resources.node(ctx.createGain()), output = resources.node(ctx.createGain()),
        dry = resources.node(ctx.createGain()), sum = resources.node(ctx.createGain()), wet = resources.node(ctx.createGain());
      const dryAlign = resources.own(new LatencyPad(ctx, dry));
      input.connect(dryAlign.input); dry.connect(output); sum.connect(wet).connect(output);
      const nodes: AudioNode[] = [input, output, dry, sum, wet];
      const bindings: Binding[] = [binding(dry.gain, 'mix', n => 1 - n), binding(wet.gain, 'mix'), binding(output.gain, 'output', db)];
      const branches = original.chains.map(chain => {
        const pan = resources.node(ctx.createStereoPanner()), gain = resources.node(ctx.createGain());
        const align = resources.own(new LatencyPad(ctx, pan));
        pan.connect(gain).connect(sum); nodes.push(pan, gain);
        const graph = resources.own(new TrackEffects(ctx, input, align.input));
        graph.setTempo(this.bpm, ctx.currentTime);
        const current = () => resolved.chains.find(c => c.id === chain.id)!;
        const base = (key: string) => current()[key as 'gain' | 'pan'];
        bindings.push({ param: gain.gain, keys: ['gain'], owner: chain.id, base,
          value: read => current().enabled ? read('gain') : 0 },
        { param: pan.pan, keys: ['pan'], owner: chain.id, base, value: read => read('pan') });
        return { graph, align, current };
      });
      const latency = () => Math.max(0, ...branches.map(b => b.graph.latencyFrames));
      return make(input, output, nodes, bindings, {
        beforeSet: () => { resolved = effectiveTrackEffects([settings])[0] as RackEffect; },
        sampler: upstream => settings.kind === 'rack' ? rackEffectSampler(settings, upstream) : upstream,
        configure: initial => {
          for (const branch of branches) branch.graph.set(branch.current().effects, initial);
          const frames = latency();
          dryAlign.setFrames(frames);
          for (const branch of branches) branch.align.setFrames(frames - branch.graph.latencyFrames);
        },
        scheduleChildren: (clock, from, to, at, sample) => {
          for (const branch of branches) branch.graph.schedule(clock, from, to, at, sample);
        }, tempo: (bpm, at) => { for (const branch of branches) branch.graph.setTempo(bpm, at); }, latency,
        parameterLatency: latency,
        dispose: () => { for (const branch of branches) branch.graph.dispose(); },
      });
    }
    if (original.kind === 'chorus') {
      const input = resources.node(ctx.createGain()), split = resources.node(ctx.createChannelSplitter(2)), merge = resources.node(ctx.createChannelMerger(2)),
        wet = resources.node(ctx.createGain()), dry = resources.node(ctx.createGain()), output = resources.node(ctx.createGain());
      input.channelCount = 2; input.channelCountMode = 'explicit';
      input.connect(split); input.connect(dry).connect(output); merge.connect(wet).connect(output);
      const nodes: AudioNode[] = [input, split, merge, wet, dry, output];
      const bindings: Binding[] = [binding(wet.gain, 'mix'), binding(dry.gain, 'mix', n => 1 - n)];
      const phase = new EffectPhase();
      let stoppedAt = Infinity;
      const voices = [0, 1].map(channel => {
        const delay = resources.delay(0.1, 1), feedback = resources.node(ctx.createGain()), oscillator = resources.node(ctx.createOscillator()), depth = resources.node(ctx.createGain());
        split.connect(delay, channel); delay.connect(merge, 0, channel); delay.connect(feedback).connect(delay);
        oscillator.connect(depth).connect(delay.delayTime); oscillator.start();
        nodes.push(delay, feedback, oscillator, depth); bindings.push(binding(feedback.gain, 'feedback'));
        bindings.push({ param: delay.delayTime, keys: ['rate', 'depth', 'delay', 'phase'], time: true,
          fallback: () => scalar('delay') / 1000,
          value: (read, beat, seconds) => {
            const cycles = clock ? phase.cycles(clock, sample, settings.id, 'rate', scalar('rate'), beat, seconds, false) : seconds * read('rate');
            return chorusDelay(cycles, 1, read('depth'), read('delay'), read('phase'), channel);
          } });
        return { oscillator, depth, channel };
      });
      const stop = (at: number) => { if (at >= stoppedAt) return; stoppedAt = at; for (const voice of voices) voice.oscillator.stop(at); };
      return make(input, output, nodes, bindings, {
        configure: initial => {
          if (scheduled) return;
          for (const voice of voices) {
            const phase = voice.channel * scalar('phase') * Math.PI / 180;
            voice.oscillator.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, Math.sin(phase)]),
              new Float32Array([0, Math.cos(phase)]), { disableNormalization: true }));
            this.adjust(voice.oscillator.frequency, scalar('rate'), initial);
            this.adjust(voice.depth.gain, scalar('delay') / 1000 * 0.9 * scalar('depth'), initial);
          }
        }, startSchedule: stop, dispose: () => stop(ctx.currentTime),
      });
    }
    if (original.kind !== 'motion') throw Error('Unknown effect type.');
    const node = original.mode === 'pan' ? resources.node(ctx.createStereoPanner()) : resources.node(ctx.createGain());
    const parameter = 'pan' in node ? node.pan : node.gain;
    const oscillator = resources.node(ctx.createOscillator()), depth = resources.node(ctx.createGain()), phase = new EffectPhase();
    oscillator.connect(depth).connect(parameter); oscillator.start();
    let stoppedAt = Infinity, waveKey = '';
    const stop = (at: number) => { if (at < stoppedAt) { stoppedAt = at; oscillator.stop(at); } };
    return make(node, node, [node, oscillator, depth], [{ param: parameter,
      keys: ['beats', 'rate', 'depth', 'phase'], time: true,
      fallback: () => original.mode === 'pan' ? 0 : 1 - scalar('depth') / 2,
      value: (read, beat, seconds) => {
        if (settings.kind !== 'motion') return 0;
        const cycles = clock ? phase.cycles(clock, sample, settings.id, settings.sync ? 'beats' : 'rate',
          settings.sync ? settings.beats : settings.rate, beat, seconds, settings.sync)
          : settings.sync ? beat / read('beats') : seconds * read('rate');
        const position = ((cycles + read('phase') / 360) % 1 + 1) % 1;
        const wave = settings.shape === 'sine' ? Math.sin(2 * Math.PI * position)
          : 1 - 4 * Math.abs(((position + 0.25) % 1) - 0.5);
        return settings.mode === 'pan' ? wave * read('depth') : 1 - read('depth') / 2 + wave * read('depth') / 2;
      } }], {
      configure: initial => {
        if (scheduled || settings.kind !== 'motion') return;
        const key = settings.shape + '/' + settings.phase;
        if (key !== waveKey) {
          waveKey = key;
          const real = new Float32Array(64), imaginary = new Float32Array(64), phase = settings.phase * Math.PI / 180;
          for (let harmonic = 1; harmonic < 64; harmonic += 2) {
            if (settings.shape === 'sine' && harmonic !== 1) break;
            const coefficient = settings.shape === 'sine' ? 1 : 8 / Math.PI ** 2 / harmonic ** 2 * (-1) ** ((harmonic - 1) / 2);
            real[harmonic] = coefficient * Math.sin(phase * harmonic); imaginary[harmonic] = coefficient * Math.cos(phase * harmonic);
          }
          oscillator.setPeriodicWave(ctx.createPeriodicWave(real, imaginary, { disableNormalization: true }));
        }
        this.adjust(oscillator.frequency, settings.sync ? this.bpm / 60 / settings.beats : settings.rate, initial);
        this.adjust(depth.gain, settings.depth * (settings.mode === 'pan' ? 1 : 0.5), initial);
      }, startSchedule: stop,
      tempo: (bpm, at) => {
        if (!scheduled && settings.kind === 'motion' && settings.sync) oscillator.frequency.setValueAtTime(bpm / 60 / settings.beats, at);
      }, dispose: () => stop(ctx.currentTime),
    });
  }

  private build(effects: readonly TrackEffect[]) {
    let source = this.input;
    const units: Unit[] = [];
    let level: GainNode | undefined;
    try {
      for (const effect of effects) {
        const unit = this.unit(effect); units.push(unit); unit.set(effect, true);
        source.connect(unit.input); source = unit.output;
      }
      level = this.ctx.createGain(); level.gain.value = 0;
      source.connect(level).connect(this.output);
      return { units, level };
    } catch (error) {
      try { if (units.length) this.input.disconnect(units[0].input); else if (level) this.input.disconnect(level); } catch { /* First unit may have failed before connection. */ }
      for (const unit of units) { try { unit.dispose(); } catch { /* Every allocation scope must release. */ } }
      level?.disconnect(); throw error;
    }
  }
  private release(path?: Path) {
    if (!path) return;
    try { this.input.disconnect(path.units[0]?.input ?? path.level); } catch { /* A failed graph may not have connected yet. */ }
    for (const unit of path.units) { try { unit.dispose(); } catch { /* Keep releasing the complete graph. */ } }
    path.level.disconnect();
  }
  private refresh(path: Path) {
    if (!this.lastWindow) return;
    const { clock, from, to, at, sample } = this.lastWindow;
    this.schedulePath(path, clock, from, to, at, sample);
  }
  private schedulePath(path: Path, clock: Clock, from: number, to: number,
    at: (beat: number) => number, sample?: EffectSampler) {
    let frames = 0;
    for (const unit of path.units) {
      const seconds = frames / this.ctx.sampleRate;
      unit.schedule(clock, from, to, seconds ? beat => at(beat) + seconds : at, sample);
      frames += unit.latency();
    }
  }
  set(effects: readonly TrackEffect[], immediate = false) {
    if (effects === this.previous) return;
    const active = effects.filter(effect => effect.enabled), previous = this.current;
    const changed = !previous || active.length !== previous.units.length || active.some((effect, i) =>
      effect.id !== previous.units[i].id || layout(effect) !== previous.units[i].key);
    if (!changed) {
      for (const [i, effect] of active.entries()) previous.units[i].set(effect, immediate);
      this.refresh(previous); this.previous = effects; return;
    }
    const path = this.build(active);
    try { this.refresh(path); } catch (error) { this.release(path); throw error; }
    this.current = path; this.previous = effects;
    clearTimeout(this.timer); this.release(this.retiring); this.retiring = undefined;
    if (!previous || immediate || this.ctx.state !== 'running') {
      path.level.gain.setValueAtTime(1, this.ctx.currentTime); this.release(previous); return;
    }
    const now = this.ctx.currentTime;
    path.level.gain.setValueAtTime(0, now); path.level.gain.linearRampToValueAtTime(1, now + 0.012);
    previous.level.gain.cancelAndHoldAtTime(now); previous.level.gain.linearRampToValueAtTime(0, now + 0.012);
    this.retiring = previous;
    this.timer = setTimeout(() => { this.release(this.retiring); this.retiring = undefined; }, 24);
  }
  setTempo(bpm: number, at: number) {
    this.bpm = bpm; for (const unit of this.current?.units ?? []) unit.tempo(bpm, at);
  }
  schedule(clock: Clock, from: number, to: number, at: (beat: number) => number, sample?: EffectSampler) {
    this.lastWindow = { clock, from, to, at, sample };
    if (this.current) this.schedulePath(this.current, clock, from, to, at, sample);
  }
  dispose() {
    clearTimeout(this.timer); this.release(this.current); this.release(this.retiring);
    this.current = this.retiring = undefined;
  }
}
