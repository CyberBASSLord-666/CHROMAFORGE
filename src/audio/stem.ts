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
  start: number;
  end: number;
}

/** One isolated instrument or sampler channel. Its destination determines whether it is recorded. */
export class MixStem {
  private readonly level: GainNode;
  private readonly pan: StereoPannerNode;
  private meters: AnalyserNode[] = [];
  private splitter?: ChannelSplitterNode;
  private samples = new Float32Array(1024);
  private synth?: AudioWorkletNode;
  private patch?: Patch;
  private hits = new Set<Hit>();
  private closed = false;
  private tempo = 120;
  constructor(
    private ctx: BaseAudioContext,
    destination: AudioNode,
    private fault: (message: string) => void,
    measure = false,
  ) {
    this.level = ctx.createGain();
    this.pan = ctx.createStereoPanner();
    this.level.gain.value = 0;
    const output = this.level.connect(this.pan);
    output.connect(destination);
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
  peak() {
    let peak = 0;
    for (const meter of this.meters) {
      meter.getFloatTimeDomainData(this.samples);
      for (const s of this.samples) peak = Math.max(peak, Math.abs(s));
    }
    return Math.min(1, peak);
  }
  mix(gain: number, pan: number, at = this.ctx.currentTime) {
    this.level.gain.setTargetAtTime(clamp(gain, 0, 1.5), at, 0.005);
    this.pan.pan.setTargetAtTime(clamp(pan, -1, 1), at, 0.005);
  }
  private send(event: object, at: number) {
    this.synth?.port.postMessage({ event, at });
  }
  setPatch(patch: Patch, at = this.ctx.currentTime) {
    if (this.closed) return;
    const first = !this.synth;
    if (!this.synth) {
      this.synth = new AudioWorkletNode(this.ctx, 'chromaforge-instrument', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { voiceLimit: 8, visuals: false },
      });
      this.synth.onprocessorerror = () =>
        this.fault('A studio synth renderer stopped. Restart playback to rebuild the track.');
      this.synth.connect(this.level);
      this.send({ type: 'tempo', value: this.tempo }, at);
    }
    this.patch = patch;
    this.send({ type: 'patch', values: patch, instant: first }, at);
  }
  setTempo(value: number, at = this.ctx.currentTime) {
    this.tempo = value;
    this.send({ type: 'tempo', value }, at);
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
  percussion(buffer: AudioBuffer, at: number, level: number, note?: number) {
    const choke =
      note === 42 || note === 44 || note === 46
        ? 'hat'
        : note === 80 || note === 81
          ? 'triangle'
          : undefined;
    if (choke) {
      for (const h of this.hits) {
        if (h.choke !== choke || h.start > at || h.end <= at) continue;
        const end = at + 0.003;
        h.gain.gain.cancelAndHoldAtTime(at);
        h.gain.gain.linearRampToValueAtTime(0, end);
        h.source.stop(end);
        h.end = end;
      }
    }
    this.sample(buffer, at, level, Infinity, 0, buffer.duration, 1, {
      choke,
      strict: note !== undefined,
    });
  }
  sample(
    buffer: AudioBuffer,
    at: number,
    velocity = 1,
    duration = Infinity,
    offset = 0,
    region = buffer.duration,
    rate = 1,
    drum?: { choke?: string; strict: boolean },
  ) {
    if (this.closed) return;
    if (this.hits.size >= 64) {
      // Offline render checkpoints can precede main-thread ended callbacks.
      for (const hit of this.hits)
        if (hit.end <= this.ctx.currentTime) {
          hit.source.disconnect();
          hit.gain.disconnect();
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
      length = Math.min((buffer.duration - offset) / rate, region / rate, duration);
    if (length <= 0.001) return;
    const source = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    const edge = Math.min(0.003, length / 3),
      end = start + length;
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(gain).connect(this.level);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(velocity, start + edge);
    gain.gain.setValueAtTime(velocity, end - edge);
    gain.gain.linearRampToValueAtTime(0, end);
    const hit = { source, gain, start, end, choke: drum?.choke };
    this.hits.add(hit);
    source.onended = () => {
      this.hits.delete(hit);
      source.disconnect();
      gain.disconnect();
    };
    source.start(start, offset);
    source.stop(end);
  }
  forget(source: string, at: number) {
    this.send({ type: 'forgetSource', source }, at);
  }
  cut(at = this.ctx.currentTime, natural = false) {
    this.send({ type: 'cutTrack', natural }, at);
    for (const hit of this.hits) {
      if (hit.end <= at || (natural && hit.start < at)) continue;
      const fadeEnd = hit.start >= at ? at : at + 0.004;
      if (fadeEnd > at) {
        hit.gain.gain.cancelAndHoldAtTime(at);
        hit.gain.gain.linearRampToValueAtTime(0, fadeEnd);
      }
      hit.source.stop(fadeEnd);
      hit.end = fadeEnd;
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    const disconnect = () => {
      for (const hit of this.hits) {
        hit.source.onended = null;
        hit.source.stop();
        hit.source.disconnect();
        hit.gain.disconnect();
      }
      this.hits.clear();
      if (this.synth) {
        this.send({ type: 'dispose' }, this.ctx.currentTime);
        this.synth.onprocessorerror = null;
        this.synth.disconnect();
        this.synth.port.close();
      }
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
