import type { InsertTarget, SendTarget } from '../studio/mixTargets';
import type { ArrangementClock } from '../studio/tempoClock';
import type { LiveTrackGraph } from './liveTrackGraph';
import { STRING_DEFAULTS } from '../model/types';
import type { ReturnBus } from './returnBus';
import type { DrumPad } from '../studio/drumRack';
import type { TrackRoute } from '../studio/routing';
import type { StageFeed } from '../studio/stageFrames';
import { ChannelDevices } from './channelDevices';
import { LatencyPad } from './latencyPad';
import { DrumPadDevices } from './drumPadDevices';
import type { EffectSampler } from './trackEffects';
import { neutralChannel, type ChannelSettings } from '../studio/channelSettings';
import {
  MACROS,
  setControl,
  type Macro,
  type Patch,
  type PerformanceEvent,
  type SoundTarget,
} from '../model/types';

export function masterDynamics(ctx: BaseAudioContext) {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.085;
  // Final soft ceiling protects fast transients that pass during compressor attack.
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = Float32Array.from({ length: 8193 }, (_, i) => {
    const x = i / 4096 - 1,
      magnitude = Math.abs(x);
    return magnitude <= 0.84
      ? x
      : Math.sign(x) * (0.84 + 0.13 * Math.tanh((magnitude - 0.84) / 0.13));
  });
  limiter.connect(ceiling);
  return { limiter, ceiling };
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
interface Hit {
  choke?: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  filter?: BiquadFilterNode;
  pan?: StereoPannerNode;
  start: number;
  end: number;
  naturalEnd: number;
  velocity: number;
  edge: number;
  scheduleGroup?: string;
  cuts?: { group?: string; at: number; end: number }[];
}

function disconnectHit(hit: Hit) {
  hit.source.onended = null;
  hit.source.disconnect();
  hit.filter?.disconnect();
  hit.pan?.disconnect();
  hit.gain.disconnect();
}

const crossCurves = { A: crossCurve('A'), B: crossCurve('B') };
function crossCurve(side: 'A' | 'B') {
  // Web Audio maps a WaveShaper's input from -1 to +1. The constant
  // source uses 0..1, yielding an equal-power crossfade at every sample.
  return Float32Array.from({ length: 2049 }, (_, i) => {
    const x = Math.max(0, (i - 1024) / 1024);
    if (x === 0 || x === 1) return side === (x === 0 ? 'A' : 'B') ? 1 : 0;
    return side === 'A' ? Math.cos((x * Math.PI) / 2) : Math.sin((x * Math.PI) / 2);
  });
}
/** One isolated instrument or sampler channel. Its destination determines whether it is recorded. */
export class MixStem {
  private readonly input: GainNode;
  private readonly level: GainNode;
  private automatic = false;
  private cross?: {
    control: ConstantSourceNode;
    shape: WaveShaperNode;
    level: GainNode;
    side: 'A' | 'B';
  };
  private devices?: ChannelDevices;
  private padDevices?: DrumPadDevices;
  private padDestination?: AudioNode;
  private readonly alignment: LatencyPad;
  get padLatencyFrames() { return this.padDevices?.latencyFrames ?? 0; }
  get insertLatencyFrames() { return this.padLatencyFrames + (this.devices?.latencyFrames ?? 0); }
  setDrumRack(rack?: readonly DrumPad[], destination: AudioNode = this.input) {
    if (this.padDevices && this.padDestination !== destination) {
      this.padDevices.dispose(); this.padDevices = undefined;
    }
    if (!this.padDevices && rack?.some(pad => pad.devices?.enabled)) {
      this.padDestination = destination;
      this.padDevices = new DrumPadDevices(this.ctx, destination);
      this.padDevices.setTempo(this.tempo);
      this.padDevices.set(rack, true);
    } else this.padDevices?.set(rack);
  }
  setLatencyAlignment(totalFrames: number) {
    if (totalFrames < this.insertLatencyFrames) throw Error('Track alignment is shorter than its insert latency.');
    this.alignment.setFrames(totalFrames - this.insertLatencyFrames);
  }
  private nativeStage?: { sum: GainNode; dry: GainNode; wet: GainNode; disconnect: () => void };
  private nativeActive = false;
  /** Studio pad previews share their track's insert and fader with arrangement playback. */
  get sampleInput(): AudioNode {
    return this.input;
  }
  attachLiveInsert(graph: LiveTrackGraph, trackId?: string) {
    if (this.nativeStage) throw Error('This strip already owns a native monitor path.');
    const ctx = this.ctx,
      target = this.devices?.input ?? this.alignment.input;
    const sum = ctx.createGain(),
      dry = ctx.createGain(),
      wet = ctx.createGain();
    dry.gain.value = 0;
    this.input.disconnect(target);
    this.input.connect(dry).connect(sum);
    wet.connect(sum);
    sum.connect(target);
    this.nativeStage = { sum, dry, wet, disconnect: graph.connect(this.input, wet, trackId) };
    this.nativeActive = true;
  }
  releaseLiveInsert() {
    const stage = this.nativeStage;
    if (!stage || !this.nativeActive) return;
    this.nativeActive = false;
    const now = this.ctx.currentTime;
    stage.dry.gain.setValueAtTime(0, now);
    stage.dry.gain.linearRampToValueAtTime(1, now + 0.004);
    stage.wet.gain.setValueAtTime(1, now);
    stage.wet.gain.linearRampToValueAtTime(0, now + 0.004);
    setTimeout(stage.disconnect, 12);
  }
  private settings?: ChannelSettings;
  private effectWindow?: { clock: ArrangementClock; from: number; to: number; at: (beat: number) => number; sample?: EffectSampler };
  private readonly pan: StereoPannerNode;
  private dryDestination: AudioNode;
  private echoSend?: GainNode;
  private roomSend?: GainNode;
  private meters: AnalyserNode[] = [];
  private splitter?: ChannelSplitterNode;
  private samples = new Float32Array(1024);
  private synth?: AudioWorkletNode;
  private patch?: Patch;
  private hits = new Set<Hit>();
  private closed = false;
  private tempo = 120;
  private stage?: StageFeed;
  private visualEpoch = 0;
  constructor(
    private ctx: BaseAudioContext,
    destination: AudioNode,
    private fault: (message: string) => void,
    measure = false,
    sourceOnly = false,
  ) {
    this.dryDestination = destination;
    this.input = ctx.createGain();
    this.level = ctx.createGain();
    this.alignment = new LatencyPad(ctx, this.level);
    this.input.connect(this.alignment.input);
    this.pan = ctx.createStereoPanner();
    this.level.gain.value = 0;
    const output = this.level.connect(this.pan);
    // Freeze stores the source before the mixer. A centered StereoPanner is
    // not neutral for mono input: it attenuates each speaker by sqrt(1/2).
    (sourceOnly ? this.input : output).connect(destination);
    if (measure) {
      this.splitter = ctx.createChannelSplitter(2);
      output.connect(this.splitter);
      for (let c = 0; c < 2; c++) {
        const meter = ctx.createAnalyser();
        meter.fftSize = this.samples.length;
        this.splitter.connect(meter, c, 0);
        this.meters.push(meter);
      }
    }
  }
  setSourceChannels(channels: 1 | 2) {
    this.input.channelCountMode = 'explicit';
    this.input.channelCount = channels;
  }
  private sendBases?: [number, number];
  setRouting(bus: ReturnBus, route: TrackRoute, forceSends = false) {
    const next = bus.group(route);
    if (this.dryDestination !== next) {
      this.pan.disconnect(this.dryDestination);
      this.pan.connect(next);
      this.dryDestination = next;
    }
    if (!forceSends && !this.echoSend && !this.roomSend && !route.echo && !route.room) return;
    if (!this.echoSend || !this.roomSend) {
      this.echoSend = this.ctx.createGain();
      this.roomSend = this.ctx.createGain();
      this.echoSend.gain.value = 0;
      this.roomSend.gain.value = 0;
      this.pan.connect(this.echoSend).connect(bus.echo);
      this.pan.connect(this.roomSend).connect(bus.room);
    }
    const gain = bus.sendLevel(route);
    const echo = route.echo * gain,
      room = route.room * gain;
    if (this.sendBases?.[0] !== echo)
      this.echoSend.gain.setTargetAtTime(echo, this.ctx.currentTime, 0.006);
    if (this.sendBases?.[1] !== room)
      this.roomSend.gain.setTargetAtTime(room, this.ctx.currentTime, 0.006);
    this.sendBases = [echo, room];
  }
  sendParam(target: SendTarget) {
    return (target === 'echoSend' ? this.echoSend : this.roomSend)?.gain;
  }
  get widthParams() {
    return this.devices?.widthParams ?? [];
  }
  insertParam(target: Exclude<InsertTarget, 'width'>) {
    return this.devices?.automationParam(target);
  }
  private setDevices(settings?: ChannelSettings) {
    if (this.settings === settings) return;
    this.settings = settings;
    if (!this.devices && settings?.enabled) {
      this.devices = new ChannelDevices(this.ctx, this.alignment.input);
      this.devices.setTempo(this.tempo, this.ctx.currentTime);
      this.devices.set(settings, true);
      if (this.effectWindow) {
        const { clock, from, to, at, sample } = this.effectWindow;
        this.devices.scheduleEffects(clock, from, to, at, sample);
      }
      const source = this.nativeStage?.sum ?? this.input;
      source.disconnect(this.alignment.input);
      source.connect(this.devices.input);
    } else if (this.devices) {
      this.devices.set(settings ?? neutralChannel);
    }
  }
  peak() {
    let peak = 0;
    for (const meter of this.meters) {
      meter.getFloatTimeDomainData(this.samples);
      for (const s of this.samples) peak = Math.max(peak, Math.abs(s));
    }
    return Math.min(1, peak);
  }
  /** The fader and pan remain in the normal post-insert, pre-send strip.
   * The separately modulated gain keeps a moving crossfade multiplicative. */
  mixAutomation(side?: 'A' | 'B') {
    this.automatic = true;
    if (side && !this.cross) {
      const control = this.ctx.createConstantSource(),
        shape = this.ctx.createWaveShaper(),
        level = this.ctx.createGain();
      control.offset.value = side === 'A' ? 0 : 1;
      level.gain.value = 0;
      shape.curve = crossCurves[side];
      control.connect(shape).connect(level.gain);
      this.level.disconnect(this.pan);
      this.level.connect(level).connect(this.pan);
      control.start();
      this.cross = { control, shape, level, side };
    } else if (side && this.cross && side !== this.cross.side) {
      this.cross.control.disconnect(this.cross.shape);
      this.cross.shape.disconnect();
      const shape = this.ctx.createWaveShaper();
      shape.curve = crossCurves[side];
      this.cross.control.connect(shape).connect(this.cross.level.gain);
      this.cross.shape = shape;
      this.cross.side = side;
    }
    return {
      gain: this.level.gain,
      pan: this.pan.pan,
      cross: side ? this.cross?.control.offset : undefined,
    };
  }
  mix(gain: number, pan: number, at = this.ctx.currentTime, settings?: ChannelSettings) {
    this.setDevices(settings);
    if (this.automatic) {
      this.level.gain.cancelAndHoldAtTime(at);
      this.pan.pan.cancelAndHoldAtTime(at);
      if (this.cross) {
        const p = this.cross.control.offset;
        p.cancelAndHoldAtTime(at);
        p.setValueAtTime(this.cross.side === 'A' ? 0 : 1, at);
      }
      this.automatic = false;
    }
    this.level.gain.setTargetAtTime(clamp(gain, 0, 1.5), at, 0.005);
    this.pan.pan.setTargetAtTime(clamp(pan, -1, 1), at, 0.005);
  }
  private hasQueuedMessages = false;
  private queueSequence = 0;
  private scheduleGroup?: string;
  /** One reversible scheduler decision. Only its future events may be canceled;
   * ordinary patch/tempo edits and already sounding voices remain untouched. */
  withScheduleGroup<T>(group: string | undefined, operation: () => T): T {
    const previous = this.scheduleGroup;
    this.scheduleGroup = group;
    try { return operation(); } finally { this.scheduleGroup = previous; }
  }
  private send(event: object, at: number) {
    if (!this.synth) return;
    this.hasQueuedMessages = true;
    this.synth.port.postMessage({ event: this.scheduleGroup ? { ...event, scheduleGroup: this.scheduleGroup } : event, at });
  }
  cancelScheduleGroup(group: string, from: number) {
    this.send({ type: 'cancelScheduleGroup', group }, from);
    for (const hit of this.hits) {
      if (hit.scheduleGroup === group && hit.start >= from - 1e-7 && hit.start > this.ctx.currentTime) {
        hit.source.stop(this.ctx.currentTime);
        hit.end = this.ctx.currentTime;
        continue;
      }
      const removed = hit.cuts?.filter(cut => cut.group === group && cut.at >= from - 1e-7 && cut.at > this.ctx.currentTime);
      if (!removed?.length || hit.end <= this.ctx.currentTime) continue;
      hit.cuts = hit.cuts!.filter(cut => !removed.includes(cut));
      this.restoreHitEnvelope(hit, Math.min(...removed.map(cut => cut.at)));
    }
  }
  private restoreHitEnvelope(hit: Hit, from: number) {
    const gain = hit.gain.gain;
    const value = (at: number) => hit.velocity * Math.max(0, Math.min(1, (at - hit.start) / hit.edge, (hit.naturalEnd - at) / hit.edge));
    const cut = hit.cuts?.filter(c => c.at < hit.naturalEnd).sort((a, b) => a.at - b.at)[0];
    // An independent earlier cut already owns this envelope. A later canceled
    // decision never changed it, including the case where its fade is ongoing.
    if (cut && cut.at < from) {
      hit.end = cut.end;
      hit.source.stop(hit.end);
      return;
    }
    gain.cancelScheduledValues(from);
    gain.linearRampToValueAtTime(value(from), from);
    const until = cut?.at ?? hit.naturalEnd;
    if (hit.start + hit.edge > from && hit.start + hit.edge < until)
      gain.linearRampToValueAtTime(hit.velocity, hit.start + hit.edge);
    if (hit.naturalEnd - hit.edge > from && hit.naturalEnd - hit.edge < until)
      gain.setValueAtTime(hit.velocity, hit.naturalEnd - hit.edge);
    if (cut) {
      // Rebuild the remaining cut explicitly. Asking cancelAndHoldAtTime to
      // infer a hold from a just-replaced future ramp can pull the fade back to
      // `from` on browser AudioParams, attenuating the still-sounding sample.
      if (cut.at < hit.start + hit.edge || cut.at > hit.naturalEnd - hit.edge)
        gain.linearRampToValueAtTime(value(cut.at), cut.at);
      else gain.setValueAtTime(value(cut.at), cut.at);
      if (cut.end > cut.at) gain.linearRampToValueAtTime(0, cut.end);
      else gain.setValueAtTime(0, cut.at);
      hit.end = cut.end;
    } else { gain.linearRampToValueAtTime(0, hit.naturalEnd); hit.end = hit.naturalEnd; }
    // Web Audio permits replacing an unelapsed stop time. The original source
    // keeps its sample position, so canceling a cut never restarts the waveform.
    hit.source.stop(hit.end);
  }
  private cutHit(hit: Hit, at: number, end: number) {
    (hit.cuts ??= []).push({ group: this.scheduleGroup, at, end });
    if (hit.end <= at) return;
    // The original future cut must also anchor its plateau explicitly. A hold
    // followed by a ramp can otherwise fade from the attack's final point,
    // long before this scheduled stop. Earlier cuts keep chronological priority.
    this.restoreHitEnvelope(hit, at);
  }
  confirmQueuedEvents(signal?: AbortSignal): Promise<void> {
    if (!this.synth || !this.hasQueuedMessages) return Promise.resolve();
    signal?.throwIfAborted();
    this.hasQueuedMessages = false;
    const port = this.synth.port,
      sequence = ++this.queueSequence;
    return new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        port.removeEventListener('message', receive);
        signal?.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve();
      };
      const receive = (e: MessageEvent) => {
        if (e.data?.queueAcknowledged === sequence) finish();
      };
      const cancel = () => finish(new DOMException('Render cancelled.', 'AbortError'));
      const timer = setTimeout(
        () =>
          finish(
            Error('The offline synthesizer did not confirm its event queue. Retry the render.'),
          ),
        10000,
      );
      port.addEventListener('message', receive);
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        port.postMessage({ event: { type: 'confirmQueue', sequence }, at: 0 });
      } catch (error) {
        finish(
          error instanceof Error ? error : Error('Could not synchronize the offline synthesizer.'),
        );
      }
    });
  }
  setStageFeed(stage?: StageFeed) {
    this.stage = stage;
    this.visualEpoch++;
    this.synth?.port.postMessage({
      event: { type: 'visualSubscription', enabled: !!stage, epoch: this.visualEpoch },
      at: this.ctx.currentTime,
    });
  }
  setPatch(patch: Patch, at = this.ctx.currentTime) {
    if (this.closed) return;
    const first = !this.synth;
    if (!this.synth) {
      this.synth = new AudioWorkletNode(this.ctx, 'chromaforge-instrument', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { voiceLimit: 8, visuals: !!this.stage, visualEpoch: this.visualEpoch },
      });
      this.synth.port.onmessage = ({ data }) => {
        if (this.stage && data.visualEpoch === this.visualEpoch) this.stage.voices(data);
      };
      this.synth.onprocessorerror = () =>
        this.fault('A studio synth renderer stopped. Restart playback to rebuild the track.');
      this.synth.connect(this.input);
      this.send({ type: 'tempo', value: this.tempo }, at);
    }
    this.patch = patch;
    const { userInstrument: _recordings, ...sound } = patch;
    this.send(
      {
        type: 'patch',
        values: {
          ...sound,
          recordedBank: patch.recordedBank ?? null,
          tuning: patch.tuning ?? null,
          fm4: patch.fm4 ?? null,
          trimDb: patch.trimDb ?? 0,
          waveTable: patch.waveTable ?? 'prism',
          wavePosition: patch.wavePosition ?? 0.5,
          waveFrames: patch.waveFrames ?? null, stringExciter: patch.stringExciter ?? 'finger',
      stringPosition: patch.stringPosition ?? STRING_DEFAULTS.stringPosition, stringDamping: patch.stringDamping ?? STRING_DEFAULTS.stringDamping,
      stringDecay: patch.stringDecay ?? STRING_DEFAULTS.stringDecay, stringSympathy: patch.stringSympathy ?? STRING_DEFAULTS.stringSympathy,
        },
        instant: first,
      },
      at,
    );
  }
  setTempo(value: number, at = this.ctx.currentTime, deviceAt = at) {
    this.tempo = value;
    this.padDevices?.setTempo(value, at);
    this.devices?.setTempo(value, deviceAt);
    this.send({ type: 'tempo', value }, at);
  }
  scheduleEffects(clock: ArrangementClock, from: number, to: number, at: (beat: number) => number,
    sample?: EffectSampler, padAt: (beat: number) => number = at) {
    this.effectWindow = { clock, from, to, at, sample };
    this.devices?.scheduleEffects(clock, from, to, at, sample);
    this.padDevices?.scheduleEffects(clock, from, to, padAt);
  }
  event(e: PerformanceEvent, at: number) {
    if (e.type !== 'automation') this.send(e, at);
    else if (this.patch) {
      const patch = setControl(this.patch, e.target, e.value);
      const target = MACROS.includes(e.target as Macro)
        ? this.patch.mappings[e.target as Macro].target
        : (e.target as SoundTarget);
      this.send({ type: 'patch', values: { [target]: patch[target] }, source: e.source }, at);
    }
  }
  percussion(buffer: AudioBuffer, at: number, level: number, note?: number, displayNote = note, pad?: Pick<DrumPad, 'transpose' | 'choke' | 'pan' | 'filter'>, destination?: AudioNode) {
    const choke = pad?.choke !== undefined ? (pad.choke ? 'rack-' + pad.choke : undefined) :
      note === 42 || note === 44 || note === 46
        ? 'hat'
        : note === 80 || note === 81
          ? 'triangle'
          : undefined;
    if (choke) {
      for (const h of this.hits) {
        if (h.choke !== choke || h.start > at || h.naturalEnd <= at || h.end <= this.ctx.currentTime) continue;
        const end = at + 0.003;
        this.cutHit(h, at, end);
      }
    }
    const output = destination ?? this.sampleInput;
    const padInput = this.padDevices && this.padDestination === output ? this.padDevices.input(note ?? displayNote ?? -1) : output;
    return this.sample(buffer, at, level, Infinity, 0, buffer.duration, 2 ** ((pad?.transpose ?? 0) / 12), {
      choke,
      pad,
      strict: note !== undefined,
      note: displayNote,
    }, padInput);
  }
  sample(
    buffer: AudioBuffer,
    at: number,
    velocity = 1,
    duration = Infinity,
    offset = 0,
    region = buffer.duration,
    rate = 1,
    drum?: { choke?: string; strict: boolean; note?: number; pad?: Pick<DrumPad, 'filter' | 'pan'> },
    destination = this.sampleInput,
    loop = false,
  ) {
    if (this.closed) return;
    if (this.hits.size >= 64) {
      // Offline render checkpoints can precede main-thread ended callbacks.
      for (const hit of this.hits)
        if (hit.end <= this.ctx.currentTime) {
          disconnectHit(hit);
          this.hits.delete(hit);
        }
      if (this.hits.size >= 64) {
        if (drum?.strict)
          throw Error(
            'This percussion part exceeds 64 overlapping hits. Thin the part or lower the tempo.',
          );
        return;
      }
    }
    const start = Math.max(this.ctx.currentTime, at),
      length = Math.min(loop ? Infinity : (buffer.duration - offset) / rate, region / rate, duration);
    if (length <= 0.001) return;
    const source = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    const edge = Math.min(0.003, length / 3),
      end = start + length;
    source.buffer = buffer;
    source.playbackRate.value = rate;
    if (loop) source.loop = true;
    // Shape the individual hit before its choke envelope, track inserts and sends.
    // An unprocessed pad takes the original direct path for exact legacy playback.
    const hit: Hit = { source, gain, start, end, naturalEnd: end, velocity, edge,
      scheduleGroup: this.scheduleGroup, choke: drum?.choke };
    let shaped: AudioNode = source;
    const filter = drum?.pad?.filter;
    if (filter?.enabled) {
      hit.filter = this.ctx.createBiquadFilter();
      hit.filter.type = 'lowpass';
      hit.filter.frequency.value = Math.min(filter.cutoff, this.ctx.sampleRate / 2);
      hit.filter.Q.value = filter.resonance;
      shaped = shaped.connect(hit.filter);
    }
    if (drum?.pad?.pan) {
      hit.pan = this.ctx.createStereoPanner();
      hit.pan.pan.value = drum.pad.pan;
      shaped = shaped.connect(hit.pan);
    }
    shaped.connect(gain).connect(destination);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(velocity, start + edge);
    gain.gain.setValueAtTime(velocity, end - edge);
    gain.gain.linearRampToValueAtTime(0, end);
    this.hits.add(hit);
    source.onended = () => {
      this.hits.delete(hit);
      disconnectHit(hit);
    };
    source.start(start, offset);
    source.stop(end);
    if (this.stage && drum?.note !== undefined) this.stage.drum(drum.note, velocity, hit, buffer);
    return source;
  }
  private frozenSource?: AudioBufferSourceNode;
  playFrozen(buffer: AudioBuffer, at: number, offset: number, endSeconds = buffer.duration) {
    if (this.closed || offset>=buffer.duration) return;
    const source=this.ctx.createBufferSource();
    source.buffer=buffer;
    source.connect(this.input);
    this.frozenSource=source;
    source.onended=()=>{source.disconnect();if(this.frozenSource===source)this.frozenSource=undefined;};
    const start = Math.max(0, offset);
    source.start(at, start, Math.max(0, Math.min(endSeconds, buffer.duration) - start));
  }
  stopFrozen(at=this.ctx.currentTime) {
    this.frozenSource?.stop(at);
  }
  forget(source: string, at: number) {
    this.send({ type: 'forgetSource', source }, at);
  }
  cut(at = this.ctx.currentTime, natural = false) {
    this.send({ type: 'cutTrack', natural }, at);
    for (const hit of this.hits) {
      if (hit.naturalEnd <= at || hit.end <= this.ctx.currentTime || (natural && hit.start < at)) continue;
      const fadeEnd = hit.start >= at ? at : at + 0.004;
      this.cutHit(hit, at, fadeEnd);
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.stage = undefined;
    this.visualEpoch++;
    const disconnect = () => {
      this.stopFrozen();
      for (const hit of this.hits) {
        hit.source.stop();
        disconnectHit(hit);
      }
      this.hits.clear();
      if (this.synth) {
        this.send({ type: 'dispose' }, this.ctx.currentTime);
        this.synth.port.onmessage = null;
        this.synth.onprocessorerror = null;
        this.synth.disconnect();
        this.synth.port.close();
      }
      if (this.nativeStage) {
        this.nativeStage.disconnect();
        this.nativeStage.sum.disconnect();
        this.nativeStage.dry.disconnect();
        this.nativeStage.wet.disconnect();
      }
      this.devices?.dispose();
      this.padDevices?.dispose();
      this.alignment.dispose();
      if (this.cross) {
        this.cross.control.stop();
        this.cross.control.disconnect();
        this.cross.shape.disconnect();
        this.cross.level.disconnect();
        this.cross = undefined;
      }
      this.echoSend?.disconnect();
      this.roomSend?.disconnect();
      this.input.disconnect();
      this.level.disconnect();
      this.pan.disconnect();
      this.splitter?.disconnect();
      for (const meter of this.meters) meter.disconnect();
    };
    if (this.ctx instanceof AudioContext && this.ctx.state === 'running') {
      const at = this.ctx.currentTime;
      this.cut(at);
      this.level.gain.cancelAndHoldAtTime(at);
      this.level.gain.linearRampToValueAtTime(0, at + 0.004);
      setTimeout(disconnect, 14);
    } else disconnect();
  }
}

/** Deterministic, locally rendered one-shots. No downloaded samples or ongoing noise oscillators. */
export const DRUM_DURATIONS = [0.52, 0.22, 0.11, 0.29] as const;
export function drumKit(ctx: BaseAudioContext): AudioBuffer[] {
  return DRUM_DURATIONS.map((length, kind) => {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const data = buffer.getChannelData(0),
      rate = ctx.sampleRate;
    let phase = 0,
      seed = 13579,
      low = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      low += 0.32 * (noise - low);
      const bright = noise - low;
      if (kind === 0) {
        phase += (2 * Math.PI * (44 + 108 * Math.exp(-t * 34))) / rate;
        data[i] =
          (0.87 * Math.sin(phase) * Math.exp(-t * 8) + 0.09 * bright * Math.exp(-t * 110)) *
          Math.min(1, t * 1200);
      } else if (kind === 1)
        data[i] =
          (0.48 * bright * Math.exp(-t * 22) +
            0.27 * Math.sin(2 * Math.PI * 178 * t) * Math.exp(-t * 30)) *
          Math.min(1, t * 1500);
      else if (kind === 2) data[i] = 0.35 * bright * Math.exp(-t * 53) * Math.min(1, t * 2100);
      else {
        const burst = t < 0.011 ? 1 : t < 0.022 ? 0.72 : t < 0.033 ? 0.86 : 0.55;
        data[i] =
          0.58 * bright * burst * Math.exp(-Math.max(0, t - 0.033) * 20) * Math.min(1, t * 1200);
      }
    }
    return buffer;
  });
}
