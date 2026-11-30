import { readTimelineFrames } from './assets';
import { sourceAtBeat, takeEnd, type TimelineAsset, type TimelineTake } from './model';

const PREVIEW_SECONDS = 3;
export function takeAuditionRange(take: TimelineTake, asset: TimelineAsset, beat: number) {
  if (
    take.assetId !== asset.id ||
    !Number.isFinite(beat) ||
    beat < take.startBeat ||
    beat >= takeEnd(take)
  )
    throw Error('Place the cursor inside the selected take to audition it.');
  const frame = Math.round(sourceAtBeat(take, beat) * asset.sampleRate);
  const end = Math.min(asset.frames, Math.round(take.warp.at(-1)!.second * asset.sampleRate));
  if (frame < 0 || frame >= end) throw Error('Choose an earlier position inside the take.');
  return {
    frame,
    frames: Math.min(end - frame, asset.sampleRate * PREVIEW_SECONDS),
    beat,
    sourceSecond: frame / asset.sampleRate,
    takeSecond: Math.max(
      0,
      (frame - Math.round(take.warp[0].second * asset.sampleRate)) / asset.sampleRate,
    ),
  };
}
type Window = ReturnType<typeof takeAuditionRange>;
export interface AuditionStatus {
  state: 'idle' | 'loading' | 'playing';
  take?: string;
  source?: string;
  range?: Window;
  error?: string;
}
interface Engine {
  readonly mixContext: BaseAudioContext;
  readonly state: string;
  readonly masterMixInput: AudioNode;
  onPanic(fn: () => void): () => void;
}
type Voice = { source: AudioBufferSourceNode; gain: GainNode; detach: () => void };
type Request = { token: number; asset: TimelineAsset; name: string; range: Window };
/** At most one source read in flight. A drag replaces the queued request, and release invalidates it. */
export class TakeAudition {
  private listeners = new Set<() => void>();
  private status: AuditionStatus = { state: 'idle' };
  private removePanic: () => void;
  private voice?: Voice;
  private token = 0;
  private reading = false;
  private disposed = false;
  private pending?: Request;

  constructor(
    private engine: Engine,
    private startAudio: () => Promise<void>,
    private read = readTimelineFrames,
  ) {
    this.removePanic = engine.onPanic(this.stop);
  }
  getSnapshot = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(status: AuditionStatus) {
    this.status = status;
    for (const listener of this.listeners) listener();
  }
  play(take: TimelineTake, asset: TimelineAsset, beat: number) {
    if (this.disposed) return;
    const range = takeAuditionRange(take, asset, beat);
    this.releaseVoice();
    this.pending = { token: ++this.token, asset, name: take.name, range };
    this.publish({ state: 'loading', source: asset.name, take: take.name, range });
    void this.pump();
  }
  private async pump() {
    if (this.reading) return;
    this.reading = true;
    try {
      while (this.pending) {
        const request = this.pending;
        this.pending = undefined;
        const { asset, range, token } = request;
        try {
          if (this.engine.state !== 'running') await this.startAudio();
          if (token !== this.token) continue;
          const pcm = await this.read(asset, range.frame, range.frames);
          if (token !== this.token) continue;
          const ctx = this.engine.mixContext;
          if (ctx.state !== 'running') throw Error('Resume audio, then audition the take again.');
          if (
            pcm.length !== asset.channels ||
            pcm.some((channel) => channel.length !== range.frames)
          )
            throw Error('The selected source audio is incomplete.');
          const buffer = ctx.createBuffer(asset.channels, range.frames, asset.sampleRate);
          pcm.forEach((channel, index) => buffer.copyToChannel(channel, index));
          const source = ctx.createBufferSource(),
            gain = ctx.createGain();
          source.buffer = buffer;
          const interrupted = () => {
            if (this.voice?.source === source && ctx.state !== 'running') this.stop();
          };
          const detach = () => {
            ctx.removeEventListener('statechange', interrupted);
            source.onended = null;
            source.disconnect();
            gain.disconnect();
          };
          this.voice = { source, gain, detach };
          source.connect(gain);
          gain.connect(this.engine.masterMixInput);
          const when = ctx.currentTime,
            end = when + buffer.duration;
          const edge = Math.min(0.004, buffer.duration / 2);
          gain.gain.setValueAtTime(0, when);
          gain.gain.linearRampToValueAtTime(1, when + edge);
          gain.gain.setValueAtTime(1, end - edge);
          gain.gain.linearRampToValueAtTime(0, end);
          ctx.addEventListener('statechange', interrupted);
          source.onended = () => {
            detach();
            if (this.voice?.source === source) {
              this.voice = undefined;
              this.publish({ state: 'idle' });
            }
          };
          source.start(when);
          this.publish({ state: 'playing', take: request.name, source: asset.name, range });
        } catch (e) {
          if (token === this.token) {
            this.releaseVoice();
            this.publish({
              state: 'idle',
              error: e instanceof Error ? e.message : 'Could not audition this take.',
            });
          }
        }
      }
    } finally {
      this.reading = false;
    }
  }
  private releaseVoice() {
    const v = this.voice;
    if (!v) return;
    this.voice = undefined;
    const ctx = v.gain.context,
      now = ctx.currentTime;
    // A suspended clock cannot execute a scheduled fade or deliver an ended event.
    if (ctx.state !== 'running') {
      try {
        v.source.stop();
      } finally {
        v.detach();
      }
      return;
    }
    v.gain.gain.cancelAndHoldAtTime(now);
    v.gain.gain.linearRampToValueAtTime(0, now + 0.004);
    v.source.stop(now + 0.004);
    // Also release resources if the browser suspends the clock during this fade.
    setTimeout(v.detach, 20);
  }
  stop = () => {
    this.pending = undefined;
    ++this.token;
    this.releaseVoice();
    if (this.status.state !== 'idle' || this.status.error) this.publish({ state: 'idle' });
  };
  dispose() {
    this.stop();
    this.disposed = true;
    this.removePanic();
    this.listeners.clear();
  }
}
