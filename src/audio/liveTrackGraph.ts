import { createBudgetedDelay } from './delayBudget';

/** The compensator stays upstream of faders, sends, groups and sidechain detectors.
 * Worklet returns already include the socket lead plus the plug-in's own delay. */
export interface TrackStream {
  trackId: string;
  node: AudioNode;
  latencyFrames: number;
}
export class LiveTrackGraph {
  readonly totalFrames: number;
  readonly seconds: number;
  private streams: Map<string, TrackStream>;
  private bindings = new Map<string, () => void>();
  constructor(
    private ctx: BaseAudioContext,
    readonly alignedOutput: AudioNode,
    public readonly frames: number,
    public readonly lead: number,
    streams: readonly TrackStream[],
  ) {
    this.streams = new Map(streams.map((s) => [s.trackId, s]));
    if (
      this.streams.size !== streams.length ||
      !streams.length ||
      streams.length > 4 ||
      !Number.isInteger(frames) ||
      frames < 1 ||
      !Number.isInteger(lead) ||
      lead < 1 ||
      streams.some(
        (s) =>
          s.node.context !== ctx ||
          !Number.isInteger(s.latencyFrames) ||
          s.latencyFrames < 0 ||
          s.latencyFrames > 2 * ctx.sampleRate,
      )
    )
      throw Error('The native rack returned invalid channel timing.');
    this.totalFrames = frames * lead + Math.max(...streams.map((c) => c.latencyFrames));
    this.seconds = this.totalFrames / ctx.sampleRate;
  }
  get ids() {
    return [...this.streams.keys()];
  }
  paddingFrames(trackId?: string) {
    const stream = trackId ? this.streams.get(trackId) : undefined;
    return stream
      ? this.totalFrames - this.frames * this.lead - stream.latencyFrames
      : this.totalFrames;
  }
  connect(input: AudioNode, output: AudioNode, trackId?: string): () => void {
    const native = trackId ? this.streams.get(trackId)?.node : undefined;
    const pad = this.paddingFrames(trackId);
    const storage = pad ? createBudgetedDelay(this.ctx, this.seconds + 1 / this.ctx.sampleRate) : undefined;
    const delay = storage?.node;
    if (delay) delay.delayTime.value = pad / this.ctx.sampleRate;
    const first = native ?? delay ?? output;
    try {
      // Replaying a just-stopped transport may create the replacement strip before
      // the previous fader finishes fading. Each return has exactly one output.
      if (native && trackId) this.bindings.get(trackId)?.();
      input.connect(first);
      if (native) native.connect(delay ?? output);
      delay?.connect(output);
    } catch (error) {
      try { input.disconnect(first); } catch { /* The input connection may have failed. */ }
      try { native?.disconnect(delay ?? output); } catch { /* The return may not have connected. */ }
      storage?.dispose();
      throw error;
    }
    let closed = false;
    const release = () => {
      if (closed) return;
      closed = true;
      try {
        input.disconnect(first);
        if (native) native.disconnect(delay ?? output);
      } finally {
        storage?.dispose();
        if (native && trackId) this.bindings.delete(trackId);
      }
    };
    if (native && trackId) this.bindings.set(trackId, release);
    return release;
  }
}
