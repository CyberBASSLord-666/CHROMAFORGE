export type AnalysisView = 'spectrum' | 'tuner';
export interface AnalysisFrame {
  sampleRate: number;
  fftSize: number;
  left: Float32Array;
  right: Float32Array;
}
/** A passive post-master stereo tap. Reading separate channels preserves phase-opposed content. */
export class MasterAnalysis {
  private readonly divider: ChannelSplitterNode;
  private readonly channels: AnalyserNode[];
  private readonly fftSize: number;
  private readonly samples: Float32Array<ArrayBuffer>[];
  private readonly bins: Float32Array<ArrayBuffer>[];
  constructor(private source: AudioNode) {
    const ctx = source.context;
    this.fftSize = ctx.sampleRate > 110000 ? 32768 : ctx.sampleRate > 60000 ? 16384 : 8192;
    this.samples = [new Float32Array(this.fftSize), new Float32Array(this.fftSize)];
    this.bins = [new Float32Array(this.fftSize / 2), new Float32Array(this.fftSize / 2)];
    this.divider = ctx.createChannelSplitter(2);
    this.channels = [ctx.createAnalyser(), ctx.createAnalyser()];
    for (const [i, ch] of this.channels.entries()) {
      ch.fftSize = this.fftSize;
      ch.smoothingTimeConstant = 0;
      this.divider.connect(ch, i);
    }
    source.connect(this.divider);
  }
  read(view: AnalysisView): AnalysisFrame {
    const out = view === 'spectrum' ? this.bins : this.samples;
    for (const [i, ch] of this.channels.entries()) {
      if (view === 'spectrum') ch.getFloatFrequencyData(out[i]);
      else ch.getFloatTimeDomainData(out[i]);
    }
    return {
      sampleRate: this.source.context.sampleRate,
      fftSize: this.fftSize,
      left: out[0],
      right: out[1],
    };
  }
  dispose() {
    this.source.disconnect(this.divider);
    this.divider.disconnect();
    for (const ch of this.channels) ch.disconnect();
  }
}
