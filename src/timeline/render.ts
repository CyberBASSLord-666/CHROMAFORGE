import { encodeWav, pcm16Code, writePcm24, type WavPrecision } from '../audio/wav';
import { hasTimelineAudio, MIX_RATE, timelineSeconds, type Stereo, type TrackPCM } from './dsp';
import { beatToSeconds, secondsToBeat, type TimelineState } from './model';
import { needsTimelineGraph, TimelineAudioGraph, timelineLatencyFrames } from './audioGraph';
import { measureProductionEffectLatency, registerProductionEffects } from '../audio/trackEffects';
import { LatencyPad } from '../audio/latencyPad';

const CHUNK = 16384;
export type TimelineBlock = Stereo | TrackPCM;
const cancelled = () => new DOMException('Timeline render cancelled.', 'AbortError');
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Timeline audio could not be rendered.';
export { hasTimelineAudio, timelineSeconds };
interface TimelineEngine {
  readonly state: string;
  readonly now: number;
  readonly mixContext: BaseAudioContext;
  readonly masterMixInput: AudioNode;
  start(): Promise<void>;
  onPanic(fn: () => void): () => void;
}
interface TimelineStatus {
  state: 'stopped' | 'preparing' | 'playing';
  error: string | null;
}
export interface TimelineExportOptions {
  precision?: WavPrecision;
  trackId?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}
export interface TimelinePlaybackTiming {
  /** Stock insert alignment, in output-context frames. */
  alignmentFrames?: number;
  /** Delay already supplied by the destination, used only by the playhead. */
  externalDelaySeconds?: number;
}

/** One owned worker reads ranged PCM and renders exactly one bounded window at a time. */
export class RenderStream {
  readonly total: number;
  private worker: Worker;
  private waiting?: { resolve: (value: TimelineBlock | undefined) => void; reject: (e: Error) => void };
  private fault?: Error;
  private ready: Promise<TimelineBlock | undefined>;
  constructor(timeline: TimelineState, trackId?: string, readonly sampleRate = MIX_RATE) {
    const seconds = timelineSeconds(timeline);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 7200.000001)
      throw Error('Choose a timeline up to two hours long.');
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000)
      throw Error('Choose a supported Timeline output sample rate.');
    this.total = Math.ceil(seconds * sampleRate);
    this.worker = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      if (data.error) {
        this.close(Error(data.error));
        return;
      }
      const pending = this.waiting;
      this.waiting = undefined;
      pending?.resolve(data.pcm);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.close(Error(e.message || 'Timeline worker failed.'));
    };
    this.worker.onmessageerror = () =>
      this.close(Error('Could not read timeline audio from the worker.'));
    this.ready = this.ask({ timeline, trackId, sampleRate });
    // Calibration and worklet setup can precede the first read. Preserve its
    // rejection for the reader without leaking an unhandled startup rejection.
    void this.ready.catch(() => {});
  }
  private ask(data: object) {
    if (this.fault) return Promise.reject<TimelineBlock | undefined>(this.fault);
    if (this.waiting)
      return Promise.reject<TimelineBlock | undefined>(
        Error('A timeline window is already being prepared.'),
      );
    return new Promise<TimelineBlock | undefined>((resolve, reject) => {
      this.waiting = { resolve, reject };
      try {
        this.worker.postMessage(data);
      } catch (e) {
        this.close(Error(message(e)));
      }
    });
  }
  async read(start: number, count: number): Promise<Stereo> {
    await this.ready;
    return (await this.ask({ start, count }))! as Stereo;
  }
  async readTracks(start: number, count: number): Promise<TrackPCM> {
    await this.ready;
    return (await this.ask({ start, count, separate: true }))! as TrackPCM;
  }
  close(reason: Error = cancelled()) {
    this.fault ??= reason;
    this.worker.terminate();
    this.waiting?.reject(this.fault);
    this.waiting = undefined;
  }
}
export function queuePCM(ctx: BaseAudioContext, output: AudioNode, pcm: Stereo, time: number, sampleRate = MIX_RATE) {
  const buffer = ctx.createBuffer(2, pcm[0].length, sampleRate);
  buffer.copyToChannel(pcm[0], 0);
  buffer.copyToChannel(pcm[1], 1);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(output);
  source.onended = () => source.disconnect();
  source.start(time);
  return source;
}
export class TimelinePlayer {
  private status: TimelineStatus = { state: 'stopped', error: null };
  private listeners = new Set<() => void>();
  private stream?: RenderStream;
  private timeline?: TimelineState;
  private first?: { pcm: TimelineBlock; count: number };
  private graph?: TimelineAudioGraph;
  private alignment?: LatencyPad;
  private intrinsicLatencyFrames = 0;
  private audibleDelay = 0;
  private externalDelay = 0;
  get latencyFrames() { return this.intrinsicLatencyFrames; }
  /** The native destination owns this audio delay. Updating the clock never
   * inserts another delay or moves already queued source PCM. */
  setExternalDelaySeconds(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 60)
      throw Error('Invalid external Timeline playback delay.');
    this.audibleDelay += value - this.externalDelay;
    this.externalDelay = value;
  }
  private separate = false;
  private level = 1;
  setLevel(gain: number) {
    this.level = Math.max(0, Math.min(1.5, gain));
    if (this.bus) this.bus.gain.setTargetAtTime(this.level, this.engine.now, 0.006);
  }
  private bus?: GainNode;
  private sources = new Set<AudioBufferSourceNode>();
  private startFrame = 0;
  private renderRate = MIX_RATE;
  private position = 0;
  private origin = 0;
  private finalBeat = 0;
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private generation = 0;
  private removePanic: () => void;
  constructor(private engine: TimelineEngine) {
    this.removePanic = engine.onPanic(() => this.stop());
  }
  getSnapshot = () => this.status;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(state: TimelineStatus['state'], error: string | null = null) {
    this.status = { state, error };
    for (const f of this.listeners) f();
  }
  getBeat = () => {
    if (!this.timeline || this.status.state !== 'playing') return this.finalBeat;
    const t = this.startFrame / this.renderRate + Math.max(0, this.engine.now - this.origin - this.audibleDelay);
    return Math.min(this.timeline.lengthBeats, secondsToBeat(t, this.timeline.tempo));
  };
  async prepare(timeline: TimelineState, startBeat = 0) {
    this.stop();
    if (!hasTimelineAudio(timeline)) throw Error('Add a take to the audio timeline first.');
    if (!Number.isFinite(startBeat) || startBeat < 0 || startBeat >= timeline.lengthBeats)
      throw Error('Place the playhead inside the audio timeline.');
    const gen = this.generation;
    this.timeline = timeline;
    this.finalBeat = startBeat;
    this.publish('preparing');
    try {
      await this.engine.start();
      if (gen !== this.generation) throw cancelled();
      const separate = needsTimelineGraph(timeline), sampleRate = this.engine.mixContext.sampleRate;
      let latencyFrames = 0;
      if (separate) {
        await registerProductionEffects(this.engine.mixContext);
        if (gen !== this.generation) throw cancelled();
        const calibration = await measureProductionEffectLatency(sampleRate);
        if (gen !== this.generation) throw cancelled();
        latencyFrames = timelineLatencyFrames(timeline, calibration);
      }
      if (gen !== this.generation) throw cancelled();
      this.separate = separate;
      this.intrinsicLatencyFrames = latencyFrames;
      this.renderRate = sampleRate;
      this.stream = new RenderStream(timeline, undefined, sampleRate);
      this.startFrame = Math.min(
        this.stream.total - 1,
        Math.round(beatToSeconds(startBeat, timeline.tempo) * this.renderRate),
      );
      this.position = this.startFrame;
      const count = Math.min(this.stream.total - this.position, CHUNK * 2);
      const first = this.separate ? await this.stream.readTracks(this.position, count) :
        await this.stream.read(this.position, count);
      if (gen !== this.generation) throw cancelled();
      this.first = { pcm: first, count };
    } catch (e) {
      if (gen === this.generation) this.stopWith(message(e));
      throw e;
    }
  }
  startPrepared(when: number, destination?: AudioNode, timing: TimelinePlaybackTiming = {}) {
    if (!this.first || !this.stream || !this.timeline) throw Error('Timeline audio is not ready.');
    try {
      const ctx = this.engine.mixContext,
        bus = ctx.createGain();
      this.bus = bus;
      const alignment = timing.alignmentFrames ?? this.latencyFrames, external = timing.externalDelaySeconds ?? 0;
      if (!Number.isSafeInteger(alignment) || alignment < this.latencyFrames || alignment > ctx.sampleRate * 10 ||
        !Number.isFinite(external) || external < 0 || external > 60)
        throw Error('Invalid shared Timeline playback timing.');
      this.audibleDelay = alignment / ctx.sampleRate + external;
      this.externalDelay = external;
      this.origin = when;
      bus.gain.setValueAtTime(0, when + alignment / ctx.sampleRate);
      bus.gain.linearRampToValueAtTime(this.level, when + alignment / ctx.sampleRate + 0.004);
      bus.connect(destination ?? this.engine.masterMixInput);
      if (this.separate) {
        this.graph = new TimelineAudioGraph(ctx, this.timeline, bus, undefined, this.renderRate);
        this.graph.setLatencyAlignment(alignment);
      } else if (alignment) {
        this.alignment = new LatencyPad(ctx, bus);
        this.alignment.setFrames(alignment);
      }
      this.enqueue(this.first.pcm, this.first.count);
      this.first = undefined;
      this.publish('playing');
      this.timer = setInterval(() => void this.tick(), 40);
      void this.tick();
    } catch (e) {
      this.stopWith(message(e));
      throw e;
    }
  }
  async play(timeline: TimelineState, startBeat = 0) {
    await this.prepare(timeline, startBeat);
    this.startPrepared(this.engine.now + 0.05);
  }
  private enqueue(pcm: TimelineBlock, count: number) {
    const at = this.origin + (this.position - this.startFrame) / this.renderRate;
    if (at < this.engine.now - 0.004)
      throw Error(
        'Timeline audio fell behind the output clock. Stop other heavy tasks and press Play again.',
      );
    if (this.graph) this.graph.queue(pcm as TrackPCM, this.position, count, at);
    else {
      const source = queuePCM(this.engine.mixContext, this.alignment?.input ?? this.bus!, pcm as Stereo, at, this.renderRate);
      this.sources.add(source);
      source.onended = () => { source.disconnect(); this.sources.delete(source); };
    }
    this.position += count;
  }
  private async tick() {
    if (this.busy || this.status.state !== 'playing' || !this.stream) return;
    const gen = this.generation,
      stream = this.stream;
    this.busy = true;
    try {
      if (this.engine.state !== 'running')
        throw Error('Timeline audio was interrupted. Resume audio and press Play again.');
      const ahead = () =>
        this.origin + (this.position - this.startFrame) / this.renderRate - this.engine.now;
      if (this.position === stream.total && ahead() + this.audibleDelay <= 0) {
        this.stop();
        return;
      }
      while (this.position < stream.total && ahead() < 1.5) {
        const count = Math.min(CHUNK, stream.total - this.position);
        const pcm = this.separate ? await stream.readTracks(this.position, count) :
          await stream.read(this.position, count);
        if (gen !== this.generation) return;
        this.enqueue(pcm, count);
      }
    } catch (e) {
      if (gen === this.generation) this.stopWith(message(e));
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }
  private stopWith(error: string | null = null, deadline?: number) {
    this.finalBeat = this.getBeat();
    ++this.generation;
    clearInterval(this.timer);
    this.timer = undefined;
    this.stream?.close();
    this.stream = undefined;
    this.first = undefined;
    this.busy = false;
    const bus = this.bus;
    this.bus = undefined;
    const alignment = this.alignment;
    this.alignment = undefined;
    if (bus) {
      const now = bus.context.currentTime,
        at = Math.max(now, deadline ?? now),
        end = at + 0.006;
      bus.gain.cancelScheduledValues(at);
      bus.gain.setTargetAtTime(0, at, 0.001);
      for (const source of this.sources) {
        try {
          source.stop(end);
        } catch {
          /* Already ended. */
        }
      }
      setTimeout(() => { bus.disconnect(); alignment?.dispose(); }, Math.ceil((at - now) * 1000) + 25);
      this.graph?.dispose(end);
    }
    if (!bus) this.graph?.dispose();
    this.graph = undefined;
    if (!bus) alignment?.dispose();
    this.audibleDelay = 0;
    this.externalDelay = 0;
    this.sources.clear();
    this.publish('stopped', error);
  }
  stop() {
    this.stopWith();
  }
  dispose(at?: number) {
    this.stopWith(null, at);
    this.removePanic();
    this.listeners.clear();
  }
}
function protectPcm(x: number) {
  const magnitude = Math.abs(x);
  return magnitude <= 0.9 ? x : Math.sign(x) * (0.9 + 0.098 * Math.tanh((magnitude - 0.9) / 0.098));
}

function encodeTimelineBlock(pcm: Stereo, precision: WavPrecision) {
  const [left, right] = pcm;
  if (precision === 'float32') {
    const out = new Float32Array(left.length * 2);
    for (let i = 0; i < left.length; i++) {
      out[2 * i] = left[i];
      out[2 * i + 1] = right[i];
    }
    return out;
  }
  if (precision === 'pcm24') {
    const out = new Uint8Array(left.length * 6);
    for (let i = 0; i < left.length; i++) {
      writePcm24(out, 6 * i, protectPcm(left[i]));
      writePcm24(out, 6 * i + 3, protectPcm(right[i]));
    }
    return out;
  }
  const out = new Int16Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    out[2 * i] = pcm16Code(protectPcm(left[i]));
    out[2 * i + 1] = pcm16Code(protectPcm(right[i]));
  }
  return out;
}

export async function exportTimeline(timeline: TimelineState, options: TimelineExportOptions = {}) {
  if (options.signal?.aborted) throw cancelled();
  if (!hasTimelineAudio(timeline)) throw Error('Add a take to the audio timeline first.');
  if (needsTimelineGraph(timeline, options.trackId)) {
    const { exportTimelineEffects } = await import('./effectExport');
    return exportTimelineEffects(timeline, options);
  }
  const reader = new RenderStream(timeline, options.trackId);
  const abort = () => reader.close();
  options.signal?.addEventListener('abort', abort, { once: true });
  const chunks: Blob[] = [];
  try {
    options.onProgress?.(0);
    const precision = options.trackId ? 'float32' : (options.precision ?? 'pcm16');
    for (let pos = 0; pos < reader.total; pos += 65536) {
      if (options.signal?.aborted) throw cancelled();
      const n = Math.min(65536, reader.total - pos),
        pcm = await reader.read(pos, n);
      const bytes = encodeTimelineBlock(pcm, precision);
      chunks.push(new Blob([bytes.buffer]));
      options.onProgress?.((pos + n) / reader.total);
    }
    if (options.signal?.aborted) throw cancelled();
    return encodeWav(chunks, MIX_RATE, precision);
  } finally {
    reader.close();
    options.signal?.removeEventListener('abort', abort);
  }
}
