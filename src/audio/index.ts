import { loadRecordedBank, prepareRecordedBank, recordedBankReady } from './recorded';
import { STRING_DEFAULTS } from '../model/types';
import { MasterAnalysis, type AnalysisView } from './masterAnalysis';
import { FACTORY_PRESETS, MACROS, setControl } from '../model';
import type { Macro, Patch, PerformanceEvent, SoundTarget } from '../model';
import { encodeWav, wavFrameBytes, type WavPrecision } from './wav';
import { masterDynamics, MixStem } from './stem';
import { registerProductionEffects } from './trackEffects';
import { createBudgetedDelay } from './delayBudget';

export interface VisualVoice {
  bend?: number;
  pressure?: number;
  slide?: number;
  id: string;
  source: string;
  note: number;
  velocity: number;
  level: number;
}
interface Snapshot {
  time: number;
  voices: VisualVoice[];
}
export interface VisualFrame {
  time: number;
  voices: VisualVoice[];
  wave: Float32Array<ArrayBuffer>;
  peak: number;
  rms: number;
}
interface Take {
  format: WavPrecision;
  id: number;
  chunks: ArrayBuffer[];
  sampleRate: number;
  stopping: boolean;
  drained: Promise<void>;
  finishDrain: () => void;
  resolve?: (blob: Blob) => void;
  reject?: (reason: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}
const metadata = new Set(['id', 'name', 'category', 'visual', 'mappings', 'userInstrument', ...MACROS]);
// PCM stays bounded on unusually high-rate interfaces as well as on normal 44.1/48 kHz devices.
const TAKE_BYTE_LIMIT = 112 * 1024 * 1024;
const TAKE_SECOND_LIMIT = 8 * 60;

/** Lazy, gesture-activated facade. A single instance owns every audio graph and worklet port. */
export class SynthEngine {
  private ctx?: AudioContext;
  private instrument?: AudioWorkletNode;
  private capture?: AudioWorkletNode;
  private analyser?: AnalyserNode;
  private masterAnalysis?: MasterAnalysis;
  readMasterAnalysis = (view: AnalysisView) => {
    if (!this.analyser || this.state !== 'running') return undefined;
    this.masterAnalysis ??= new MasterAnalysis(this.analyser);
    return this.masterAnalysis.read(view);
  };
  releaseMasterAnalysis = () => {
    this.masterAnalysis?.dispose();
    this.masterAnalysis = undefined;
  };
  private pending?: Promise<void>;
  private patch: Patch = FACTORY_PRESETS[0];
  private bpm = 120;
  private masterInput?: AudioNode;
  private ordinaryInput?: GainNode;
  private ordinaryDry?: GainNode;
  private rackClock?: () => void;
  private rackDelay = 0;
  private masterLimiter?: AudioNode;
  private nativeEvent?: (
    event: PerformanceEvent | { type: 'panic' } | { type: 'clearSource'; source: string },
    at: number,
  ) => void;
  private printOutputs = new Map<
    MediaStream,
    { source: AudioNode; limiter: DynamicsCompressorNode; ceiling: WaveShaperNode }
  >();
  private auditionStem?: MixStem;
  private auditionCeiling?: WaveShaperNode;
  private auditionTimer?: ReturnType<typeof setTimeout>;
  private auditionEpoch = 0;
  private auditionOwner?: symbol;
  private panicHandlers = new Set<() => void>();
  private wave = new Float32Array(1024);
  private snapshots: Snapshot[] = [];
  private peak = 0;
  private rms = 0;
  private visual: VisualVoice[] = [];
  private clicks = new Set<OscillatorNode>();
  private take?: Take;
  private takeNumber = 0;
  private epoch = 0;
  onStateChange?: () => void;
  onRecordingLimit?: (blob: Blob) => void;
  onError?: (message: string) => void;
  lastError = '';
  recordedSoundState: 'loading' | 'ready' | 'error' = 'ready';
  recordedSoundMessage = '';
  private soundRequest = 0;

  private setRecordedStatus(state: 'loading' | 'ready' | 'error', message = '') {
    if (this.recordedSoundState === state && this.recordedSoundMessage === message) return;
    this.recordedSoundState = state;
    this.recordedSoundMessage = message;
    this.onStateChange?.();
  }

  private async prepareLiveSound() {
    const request = ++this.soundRequest,
      id = this.patch.recordedBank;
    const ctx = this.instrument ? this.ctx : undefined;
    if (!id || (ctx && recordedBankReady(ctx, id))) {
      this.setRecordedStatus('ready');
      return;
    }
    this.setRecordedStatus('loading', 'Preparing recordings…');
    try {
      if (ctx) await prepareRecordedBank(ctx, id, this.patch.userInstrument);
      else await loadRecordedBank(id, this.patch.userInstrument);
      if (request === this.soundRequest) this.setRecordedStatus('ready');
    } catch (error) {
      if (request === this.soundRequest)
        this.setRecordedStatus(
          'error',
          error instanceof Error ? error.message : 'The recordings could not be loaded.',
        );
    }
  }

  retryRecordedSound() {
    void this.prepareLiveSound();
  }

  get now() {
    return this.ctx?.currentTime || 0;
  }
  get state(): AudioContextState | 'off' | 'starting' {
    if (this.ctx && this.pending && this.ctx.state !== 'closed') return 'starting';
    return this.ctx?.state ?? 'off';
  }
  get startup() {
    return this.pending;
  }
  get sampleRate() {
    return this.ctx?.sampleRate || 0;
  }
  get latency() {
    return (this.ctx?.baseLatency || 0) + (this.ctx?.outputLatency || 0);
  }
  get recording() {
    return !!this.take;
  }
  async openPrintStream(): Promise<MediaStream> {
    await this.start();
    const source = this.instrument;
    if (!source || !this.ctx || this.ctx.state !== 'running')
      throw Error('Resume audio to print a take.');
    const output = this.ctx.createMediaStreamDestination();
    // Print the performed synth and its effects. Backing tracks keep playing through the master.
    const { limiter, ceiling } = masterDynamics(this.ctx);
    source.connect(limiter);
    ceiling.connect(output);
    this.printOutputs.set(output.stream, { source, limiter, ceiling });
    return output.stream;
  }

  closePrintStream(stream: MediaStream) {
    const route = this.printOutputs.get(stream);
    if (!route) return;
    this.printOutputs.delete(stream);
    try {
      route.source.disconnect(route.limiter);
    } finally {
      route.limiter.disconnect();
      route.ceiling.disconnect();
      for (const track of stream.getTracks()) track.stop();
    }
  }

  recordingSecondsFor(format: WavPrecision) {
    const frameBytes = wavFrameBytes(format);
    return Math.min(
      TAKE_SECOND_LIMIT,
      Math.floor(TAKE_BYTE_LIMIT / (frameBytes * (this.sampleRate || 48000))),
    );
  }

  get recordingLimitSeconds() {
    return this.recordingSecondsFor(this.take?.format ?? 'pcm16');
  }

  async start(): Promise<void> {
    if (this.pending) return this.pending;
    if (this.ctx && this.instrument && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'running') return;
      const job = this.resume(this.ctx);
      this.pending = job;
      this.onStateChange?.();
      try {
        await job;
      } finally {
        if (this.pending === job) {
          this.pending = undefined;
          this.onStateChange?.();
        }
      }
      return;
    }
    if (!window.isSecureContext)
      throw new Error('Audio needs HTTPS or localhost. Open the instrument in its own secure tab.');
    if (!window.AudioContext)
      throw new Error(
        'Web Audio is unavailable in this browser. Open CHROMAFORGE in desktop Chrome or Edge.',
      );
    const epoch = ++this.epoch;
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const job = this.initialize(ctx, epoch);
    this.pending = job;
    this.onStateChange?.();
    try {
      await job;
      this.lastError = '';
    } catch (error) {
      if (epoch === this.epoch) await this.dispose();
      this.lastError = error instanceof Error ? error.message : 'The audio engine could not start.';
      throw error;
    } finally {
      if (this.pending === job) {
        this.pending = undefined;
        this.onStateChange?.();
      }
    }
  }

  private async resume(ctx: AudioContext) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  'Audio is waiting for a gesture. Open the standalone tab and press Start Audio again.',
                ),
              ),
            4500,
          );
        }),
      ]);
      if (ctx.state !== 'running')
        throw new Error('Audio is interrupted. Check the output device and press Resume Audio.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async initialize(ctx: AudioContext, epoch: number) {
    if (!ctx.audioWorklet)
      throw new Error(
        'AudioWorklet is unavailable. Use an HTTPS or localhost tab in Chrome or Edge.',
      );
    await Promise.all([
      this.resume(ctx),
      ctx.audioWorklet.addModule(new URL('./instrument.js', import.meta.url).href),
      ctx.audioWorklet.addModule(new URL('./capture.js', import.meta.url).href),
      ctx.audioWorklet.addModule(new URL('./ducker.js', import.meta.url).href),
      registerProductionEffects(ctx),
    ]);
    if (epoch !== this.epoch) throw new Error('Audio startup was cancelled.');
    const instrument = new AudioWorkletNode(ctx, 'chromaforge-instrument', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    const { limiter, ceiling } = masterDynamics(ctx);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = this.wave.length;
    const capture = new AudioWorkletNode(ctx, 'chromaforge-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    const mix = ctx.createGain();
    const ordinary = ctx.createGain(), dry = ctx.createGain();
    instrument.connect(ordinary);
    ordinary.connect(dry).connect(mix);
    this.ordinaryInput = ordinary;
    this.ordinaryDry = dry;
    mix.connect(limiter);
    ceiling.connect(analyser);
    ceiling.connect(capture);
    analyser.connect(ctx.destination);
    // Capture's output is silent. This destination connection keeps its input pulled.
    capture.connect(ctx.destination);
    this.masterInput = mix;
    this.masterLimiter = limiter;
    this.analyser = analyser;
    this.capture = capture;
    this.instrument = instrument;
    instrument.port.onmessage = ({ data }: MessageEvent<Snapshot>) => {
      if (epoch !== this.epoch) return;
      this.snapshots.push(data);
      if (this.snapshots.length > 72 + Math.ceil(48 * this.rackDelay)) this.snapshots.shift();
    };
    capture.port.onmessage = ({ data }) => {
      if (data.type === 'meter') {
        if (epoch !== this.epoch) return;
        this.peak = data.peak;
        this.rms = data.rms;
        return;
      }
      const take = this.take;
      if (!take || data.id !== take.id) return;
      if (data.type === 'pcm') take.chunks.push(data.data);
      if (data.type === 'end') this.finishTake(take);
    };
    const onFault = () => {
      if (epoch !== this.epoch) return;
      this.lastError = 'The audio renderer stopped. Press Start Audio to rebuild the instrument.';
      this.onError?.(this.lastError);
      void this.dispose();
    };
    instrument.onprocessorerror = onFault;
    capture.onprocessorerror = onFault;
    ctx.onstatechange = () => {
      if (this.ctx !== ctx) return;
      if (ctx.state !== 'running') {
        this.panic();
        if (this.take && !this.take.stopping) this.requestFinish(this.take);
      }
      this.onStateChange?.();
    };
    const { userInstrument: _recordings, ...sound } = this.patch;
    this.send({ type: 'patch', values: sound, instant: true });
    this.send({ type: 'tempo', value: this.bpm });
    if (this.patch.recordedBank) await this.prepareLiveSound();
  }

  private send(event: object, at = this.now) {
    this.instrument?.port.postMessage({
      event,
      at: Number.isFinite(at) ? Math.max(0, at) : this.now,
    });
  }

  setPatch(patch: Patch, at = this.now) {
    const changedSource = this.patch.recordedBank !== patch.recordedBank;
    const changes: Record<string, unknown> = {
      recordedBank: patch.recordedBank ?? null,
      tuning: patch.tuning ?? null,
      fm4: patch.fm4 ?? null,
      trimDb: patch.trimDb ?? 0,
      waveTable: patch.waveTable ?? 'prism',
      waveFrames: patch.waveFrames ?? null, stringExciter: patch.stringExciter ?? 'finger',
      stringPosition: patch.stringPosition ?? STRING_DEFAULTS.stringPosition, stringDamping: patch.stringDamping ?? STRING_DEFAULTS.stringDamping,
      stringDecay: patch.stringDecay ?? STRING_DEFAULTS.stringDecay, stringSympathy: patch.stringSympathy ?? STRING_DEFAULTS.stringSympathy,
      wavePosition: patch.wavePosition ?? 0.5,
    };
    // A loop can change the actual DSP value on the audio thread after it was
    // scheduled. An explicit patch apply must therefore restore every sound field,
    // including values equal to the previous main-thread preset snapshot.
    for (const key of Object.keys(patch) as (keyof Patch)[]) {
      if (!metadata.has(key)) changes[key] = patch[key];
    }
    this.patch = patch;
    this.send({ type: 'patch', values: changes }, at);
    if (changedSource) void this.prepareLiveSound();
  }

  // This automation has already sounded on the audio thread. Keep the state
  // used to rebuild a failed audio context in step without sending a second event.
  rememberAudiblePatch(patch: Patch) {
    this.patch = patch;
  }

  setTempo(bpm: number, at = this.now) {
    if (!Number.isFinite(bpm)) return;
    this.bpm = bpm;
    this.send({ type: 'tempo', value: bpm }, at);
  }

  dispatch(event: PerformanceEvent, at = this.now) {
    this.nativeEvent?.(event, at);
    if (event.type === 'automation') {
      const next = setControl(this.patch, event.target, event.value);
      const target = MACROS.includes(event.target as Macro)
        ? this.patch.mappings[event.target as Macro].target
        : (event.target as SoundTarget);
      if (at <= this.now + 0.001) this.patch = next;
      this.send({ type: 'patch', values: { [target]: next[target] }, source: event.source }, at);
    } else if (this.state === 'running') this.send(event, at);
  }

  clearSource(source: string, at = this.now) {
    this.nativeEvent?.({ type: 'clearSource', source }, at);
    this.send({ type: 'clearSource', source }, at);
  }
  releaseSource(source: string, at = this.now) {
    this.clearSource(source, at);
  }

  click(at = this.now, accented = false) {
    const ctx = this.ctx;
    if (ctx?.state !== 'running') return;
    const start = Math.max(at, ctx.currentTime) + this.rackDelay;
    const oscillator = ctx.createOscillator(),
      gain = ctx.createGain();
    oscillator.frequency.value = accented ? 1460 : 980;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(accented ? 0.105 : 0.075, start + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.043);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
      this.clicks.delete(oscillator);
    };
    this.clicks.add(oscillator);
    oscillator.start(start);
    oscillator.stop(start + 0.045);
  }

  /** Global panic also cancels auxiliary transports. Preset selection only needs panicLive(). */
  onPanic(handler: () => void) {
    this.panicHandlers.add(handler);
    return () => {
      this.panicHandlers.delete(handler);
    };
  }
  /** Route all backing parts through the same clocked return. Only the played browser voice is
   * replaced in instrument mode; the recorder, meter and limiter remain downstream. */
  attachNativeReturn(
    node: AudioWorkletNode,
    mode: 'master' | 'played' | 'instrument',
    event: NonNullable<SynthEngine['nativeEvent']>,
  ) {
    const mix = this.masterInput,
      limiter = this.masterLimiter,
      instrument = this.instrument;
    if (!mix || !limiter || !instrument || node.context !== this.ctx || this.nativeEvent || this.rackClock)
      throw Error('Resume the audio engine and stop the previous native monitor.');
    if (mode !== 'master') instrument.disconnect(this.ordinaryInput!);
    mix.disconnect(limiter);
    mix.connect(node, 0, mode === 'played' ? 1 : 0);
    if (mode === 'played') instrument.connect(node);
    node.connect(limiter);
    this.nativeEvent = event;
    return () => {
      if (this.nativeEvent !== event) return;
      this.nativeEvent = undefined;
      mix.disconnect(node);
      if (mode === 'played') instrument.disconnect(node);
      node.disconnect();
      if (this.ctx?.state !== 'closed' && this.masterInput === mix) {
        mix.connect(limiter);
        if (mode !== 'master') instrument.connect(this.ordinaryInput!);
      }
    };
  }

  /** Studio lanes go to the sum after their per-lane buffers. Everything else
   * on the musical master (played synth, independent Timeline, monitor input)
   * takes one equivalent delay. The normal master recorder remains downstream. */
  attachStudioRackClock(totalFrames: number) {
    const ctx = this.mixContext,
      source = this.ordinaryInput!,
      dry = this.ordinaryDry!,
      sum = this.masterInput!;
    if (
      this.nativeEvent ||
      this.rackClock ||
      !Number.isInteger(totalFrames) ||
      totalFrames < 1 ||
      totalFrames > ctx.sampleRate * 6
    )
      throw Error('Stop the previous native monitor before starting the track rack.');
    const seconds = totalFrames / ctx.sampleRate,
      wet = ctx.createGain(),
      storage = createBudgetedDelay(ctx, seconds + 1 / ctx.sampleRate),
      delay = storage.node;
    delay.delayTime.value = seconds;
    wet.gain.value = 0;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      try { source.disconnect(delay); } catch { /* Setup or context shutdown may have detached it already. */ }
      storage.dispose();
      wet.disconnect();
    };
    const fade = (toWet: boolean) => {
      const now = ctx.currentTime,
        at = now + (toWet ? seconds : 0);
      for (const [param, value] of [
        [dry.gain, toWet ? 0 : 1],
        [wet.gain, toWet ? 1 : 0],
      ] as const) {
        param.cancelAndHoldAtTime(now);
        if (toWet) {
          // Keep ongoing backing audible while the delay fills for the first time.
          param.linearRampToValueAtTime(1 - value, Math.min(now + 0.004, at));
          param.setValueAtTime(1 - value, at);
        }
        param.linearRampToValueAtTime(value, at + 0.004);
      }
    };
    try { source.connect(delay).connect(wet).connect(sum); fade(true); }
    catch (error) {
      release();
      dry.gain.cancelScheduledValues(ctx.currentTime);
      dry.gain.setValueAtTime(1, ctx.currentTime);
      throw error;
    }
    this.rackDelay = seconds;
    const close = () => {
      if (this.rackClock !== close) return;
      this.rackClock = undefined;
      this.rackDelay = 0;
      try { fade(false); }
      finally { setTimeout(release, 12); }
    };
    this.rackClock = close;
    return { alignedOutput: sum, close };
  }
  /** Same master path as Timeline playback, including its dynamics lookahead. */
  get calibrationInput(): AudioNode | undefined {
    return this.nativeEvent || this.rackClock || this.recording ? undefined : this.ordinaryInput;
  }
  get masterMixInput(): AudioNode {
    if (!this.masterInput) throw Error('Start audio to play a timeline.');
    return this.ordinaryInput!;
  }
  get mixContext() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.masterInput)
      throw new Error('Start audio before playing the studio.');
    return this.ctx;
  }
  createMixStem(onError: (message: string) => void, destination?: AudioNode) {
    return new MixStem(this.mixContext, destination ?? this.masterMixInput, onError, true);
  }

  async audition(
    patch: Patch,
    phrase?: {
      bpm: number;
      notes: { note: number; velocity: number; start: number; length: number }[];
    },
    owner?: symbol,
  ) {
    if (
      phrase &&
      (!Number.isFinite(phrase.bpm) ||
        phrase.bpm < 30 ||
        phrase.bpm > 300 ||
        !phrase.notes.length ||
        phrase.notes.length > 128 ||
        phrase.notes.some(
          (n) =>
            !Number.isInteger(n.note) ||
            n.note < 0 ||
            n.note > 127 ||
            !Number.isFinite(n.start) ||
            n.start < 0 ||
            n.start >= 8 ||
            !Number.isFinite(n.length) ||
            n.length <= 0 ||
            n.length + n.start > 8.000001 ||
            !Number.isFinite(n.velocity) ||
            n.velocity < 0 ||
            n.velocity > 1,
        ))
    )
      throw new Error('An audition supports two bars of up to 128 notes at the current tempo.');
    this.stopAudition();
    this.auditionOwner = owner;
    const epoch = this.auditionEpoch;
    await this.start();
    if (epoch !== this.auditionEpoch) return;
    const ctx = this.mixContext;
    if (patch.recordedBank) {
      await prepareRecordedBank(ctx, patch.recordedBank, patch.userInstrument);
      if (epoch !== this.auditionEpoch) return;
    }
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from(
      { length: 1025 },
      (_, i) => 0.68 * Math.tanh((i / 512 - 1) / 0.68),
    );
    ceiling.connect(ctx.destination);
    this.auditionCeiling = ceiling;
    const stem = new MixStem(ctx, ceiling, (msg) => {
      this.onError?.(msg);
      this.stopAudition();
    });
    this.auditionStem = stem;
    const at = ctx.currentTime + 0.02;
    stem.mix(0.62, 0, ctx.currentTime);
    stem.setTempo(phrase?.bpm ?? this.bpm, at);
    stem.setPatch(patch, at);
    const notes = phrase
      ? phrase.notes.map((n) => ({
          ...n,
          start: (n.start * 60) / phrase.bpm,
          length: (n.length * 60) / phrase.bpm,
        }))
      : (patch.mode === 'mono' ? [48, 55, 60] : [60, 64, 67]).map((note, i) => ({
          note,
          start: patch.mode === 'mono' ? i * 0.24 : i * 0.04,
          length: patch.mode === 'mono' ? 0.21 : 0.73,
          velocity: 0.77,
        }));
    let durationSeconds = 0;
    notes.forEach(({ note, start: offset, length: duration, velocity }, i) => {
      const start = at + offset;
      durationSeconds = Math.max(durationSeconds, offset + duration);
      stem.event({ type: 'noteOn', source: 'audition', id: String(i), note, velocity }, start);
      stem.event({ type: 'noteOff', source: 'audition', id: String(i), note }, start + duration);
    });
    this.auditionTimer = setTimeout(
      () => {
        if (epoch === this.auditionEpoch) this.stopAudition();
      },
      phrase
        ? 1000 * (durationSeconds + Math.min(5, patch.release + 0.3))
        : Math.min(6500, 1800 + patch.release * 1000),
    );
  }
  stopAudition(owner?: symbol) {
    if (owner !== undefined && this.auditionOwner !== owner) return;
    this.auditionOwner = undefined;
    ++this.auditionEpoch;
    clearTimeout(this.auditionTimer);
    this.auditionStem?.dispose();
    this.auditionStem = undefined;
    this.auditionCeiling?.disconnect();
    this.auditionCeiling = undefined;
  }
  panic() {
    this.panicLive();
    for (const handler of this.panicHandlers) handler();
  }
  panicLive() {
    this.nativeEvent?.({ type: 'panic' }, this.now);
    this.stopAudition();
    this.send({ type: 'panic' });
    this.snapshots = [];
    this.visual = [];
    this.peak = 0;
    this.rms = 0;
    this.clearClicks();
  }

  clearClicks() {
    for (const tick of this.clicks) {
      try {
        tick.stop();
      } catch {
        /* Already ended. */
      }
    }
  }

  getVisuals(): VisualFrame {
    if (this.state !== 'running') {
      this.wave.fill(0);
      return { time: 0, voices: [], peak: 0, rms: 0, wave: this.wave };
    }
    const clock = this.ctx?.getOutputTimestamp?.();
    // Some output devices return a stale or zero timestamp immediately after resuming.
    const outputTime = clock?.contextTime ?? 0;
    const fallback = Math.max(0, this.now - this.latency);
    const usable = outputTime > 0 && Math.abs(fallback - outputTime) < 0.25;
    const audibleTime = (usable ? outputTime : fallback) - 0.006 - this.rackDelay;
    while (this.snapshots.length && this.snapshots[0].time <= audibleTime) {
      this.visual = this.snapshots.shift()!.voices;
    }
    this.analyser?.getFloatTimeDomainData(this.wave);
    return {
      time: audibleTime,
      voices: this.visual,
      peak: this.peak,
      rms: this.rms,
      wave: this.wave,
    };
  }

  startRecording(format: WavPrecision = 'pcm16') {
    if (this.state !== 'running' || !this.capture)
      throw new Error('Start or resume audio before recording a take.');
    if (this.take) throw new Error('A take is already recording.');
    const id = ++this.takeNumber;
    let finishDrain!: () => void;
    const drained = new Promise<void>((resolve) => {
      finishDrain = resolve;
    });
    this.take = {
      id,
      format,
      chunks: [],
      sampleRate: this.sampleRate,
      stopping: false,
      drained,
      finishDrain,
    };
    this.capture.port.postMessage({
      type: 'start',
      id,
      format,
      maxFrames: this.recordingLimitSeconds * this.sampleRate,
    });
    this.onStateChange?.();
  }

  private requestFinish(take: Take) {
    take.stopping = true;
    this.capture?.port.postMessage({ type: 'stop', id: take.id });
    // An interrupted device may stop its render thread. Keep all full PCM blocks
    // already transferred even if the worklet cannot flush its final partial block.
    take.timer = setTimeout(() => {
      if (this.take === take) this.finishTake(take);
    }, 1500);
  }

  private finishTake(take: Take) {
    clearTimeout(take.timer);
    this.take = undefined;
    try {
      const wav = encodeWav(take.chunks, take.sampleRate, take.format);
      if (take.resolve) take.resolve(wav);
      else this.onRecordingLimit?.(wav);
    } catch (e) {
      const error = e instanceof Error ? e : new Error('Could not encode the take.');
      if (take.reject) take.reject(error);
      else this.onError?.(error.message);
    } finally {
      take.finishDrain();
      this.onStateChange?.();
    }
  }

  stopRecording(): Promise<Blob> {
    const take = this.take;
    if (!take) return Promise.reject(new Error('There is no active recording.'));
    if (take.resolve)
      return Promise.reject(new Error('This recording is already being finalized.'));
    return new Promise((resolve, reject) => {
      take.resolve = resolve;
      take.reject = reject;
      if (!take.stopping) this.requestFinish(take);
    });
  }

  async dispose(): Promise<void> {
    this.releaseMasterAnalysis();
    ++this.soundRequest;
    const epoch = ++this.epoch;
    const ctx = this.ctx,
      instrument = this.instrument,
      capture = this.capture,
      analyser = this.analyser;
    const take = this.take;
    this.panic();
    if (ctx) ctx.onstatechange = null;
    if (take && !take.stopping) this.requestFinish(take);
    this.ctx = undefined;
    for (const stream of this.printOutputs.keys()) this.closePrintStream(stream);
    this.rackClock?.();
    this.ordinaryInput = undefined;
    this.ordinaryDry = undefined;
    this.masterInput = undefined;
    this.masterLimiter = undefined;
    this.nativeEvent = undefined;
    this.instrument = undefined;
    this.capture = undefined;
    this.analyser = undefined;
    // A healthy recorder can flush even if the synth processor fails. Closing
    // its port immediately would silently drop its partial (or only) PCM block.
    if (take) await take.drained;
    for (const node of [instrument, capture]) {
      if (!node) continue;
      node.onprocessorerror = null;
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    }
    analyser?.disconnect();
    if (ctx && ctx.state !== 'closed') await ctx.close().catch(() => {});
    if (epoch === this.epoch) this.onStateChange?.();
  }
}
