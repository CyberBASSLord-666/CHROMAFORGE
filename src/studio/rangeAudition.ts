import { openWavBlob } from '../timeline/assets';
import { BOUNCE_RATE } from './bounce';
import type { RenderRange } from './renderRange';

export const MAX_AUDITION_SECONDS = 120;
type Status = { mode: 'idle' | 'preparing' | 'playing'; message: string; progress: number };
type Render = (
  range: RenderRange,
  signal: AbortSignal,
  progress: (n: number) => void,
) => Promise<Blob>;

/** A native buffer source repeats at the audio clock. Rendering and file reads
 * are cancellable; the monitor signal bypasses the live master recording bus. */
export class RangeAudition {
  private status: Status = { mode: 'idle', message: '', progress: 0 };
  private listeners = new Set<() => void>();
  private request?: AbortController;
  private previousRender: Promise<void> = Promise.resolve();
  private context?: BaseAudioContext;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  private level?: GainNode;
  private origin = 0;
  private offset = 0;
  constructor(
    private open: () => Promise<BaseAudioContext>,
    private render: Render,
  ) {}
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.status;
  private put(status: Status) {
    this.status = status;
    for (const f of this.listeners) f();
  }
  private stateChanged = () => {
    if (this.context?.state !== 'running')
      this.stop('Audio interrupted. Resume audio and audition again.');
  };
  get elapsed() {
    return this.buffer && this.context
      ? (this.offset + Math.max(0, this.context.currentTime - this.origin)) % this.buffer.duration
      : 0;
  }
  private release() {
    const source = this.source,
      level = this.level,
      ctx = this.context;
    this.source = undefined;
    this.level = undefined;
    if (!source || !level || !ctx) return;
    const detach = () => {
      source.disconnect();
      level.disconnect();
      source.onended = null;
    };
    if (ctx.state === 'running') {
      const at = ctx.currentTime;
      level.gain.cancelScheduledValues(at);
      level.gain.setTargetAtTime(0, at, 0.001);
      source.onended = detach;
      try {
        source.stop(at + 0.008);
      } catch {
        detach();
      }
    } else {
      try {
        source.stop();
      } finally {
        detach();
      }
    }
  }
  stop(message = '') {
    this.request?.abort();
    this.request = undefined;
    this.release();
    this.context?.removeEventListener('statechange', this.stateChanged);
    this.context = undefined;
    this.buffer = undefined;
    if (this.status.mode !== 'idle' || this.status.message !== message)
      this.put({ mode: 'idle', message, progress: 0 });
  }
  seek(seconds: number) {
    const ctx = this.context,
      buffer = this.buffer;
    if (!ctx || !buffer || !Number.isFinite(seconds)) return;
    this.release();
    const source = ctx.createBufferSource(),
      level = ctx.createGain();
    const at = ctx.currentTime;
    this.offset = Math.max(0, Math.min(buffer.duration - 1 / buffer.sampleRate, seconds));
    this.origin = at;
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buffer.duration;
    source.connect(level);
    level.connect(ctx.destination);
    level.gain.setValueAtTime(0, at);
    level.gain.setTargetAtTime(1, at, 0.001);
    this.source = source;
    this.level = level;
    source.start(at, this.offset);
  }
  async play(range: RenderRange, seconds: number) {
    this.stop();
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_AUDITION_SECONDS + 1e-8)
      throw Error('Choose up to two minutes of music for a loop audition.');
    const req = new AbortController();
    this.request = req;
    this.put({ mode: 'preparing', message: 'Rendering linked stereo mix…', progress: 0 });
    const progress = (n: number) => {
      if (this.request === req && Math.abs(n - this.status.progress) >= 0.01)
        this.put({ ...this.status, progress: Math.min(1, n) });
    };
    try {
      const ctx = await this.open();
      req.signal.throwIfAborted();
      this.context = ctx;
      ctx.addEventListener('statechange', this.stateChanged);
      await this.previousRender;
      req.signal.throwIfAborted();
      const rendering = this.render(range, req.signal, (n) => progress(n * 0.9));
      this.previousRender = rendering.then(
        () => {},
        () => {},
      );
      const blob = await rendering;
      req.signal.throwIfAborted();
      const { channels, sampleRate, frames, readFrames } = await openWavBlob(blob);
      req.signal.throwIfAborted();
      if (
        channels !== 2 ||
        sampleRate !== BOUNCE_RATE ||
        frames < 1 ||
        frames > Math.ceil(MAX_AUDITION_SECONDS * sampleRate) + 1
      )
        throw Error('The rendered selection exceeds the two-minute stereo preview limit.');
      const buffer = ctx.createBuffer(2, frames, sampleRate);
      for (let frame = 0; frame < frames; frame += 65536) {
        const pcm = await readFrames(frame, Math.min(65536, frames - frame));
        req.signal.throwIfAborted();
        for (let c = 0; c < 2; c++) buffer.copyToChannel(pcm[c], c, frame);
        progress(0.9 + (0.1 * (frame + pcm[0].length)) / frames);
      }
      // Fixed-length edge tapers avoid a click on arbitrary cuts without
      // moving any attacks or changing the period of the selection.
      const fade = Math.min(Math.round(sampleRate * 0.0015), Math.floor(frames / 8));
      for (let c = 0; c < 2; c++) {
        const pcm = buffer.getChannelData(c);
        for (let i = 0; i < fade; i++) {
          const gain = i / fade;
          pcm[i] *= gain;
          pcm[frames - 1 - i] *= gain;
        }
      }
      if (ctx.state !== 'running') throw Error('Resume audio before auditioning this selection.');
      this.buffer = buffer;
      this.seek(0);
      this.put({ mode: 'playing', message: 'Looping the rendered stereo selection.', progress: 1 });
    } catch (e) {
      if (this.request !== req || req.signal.aborted) return;
      this.stop((e as Error).message);
      throw e;
    }
  }
}
