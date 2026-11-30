import { eqFrequency, parametricQ, type EqBand } from '../studio/parametricEq';

type Path = { filters: BiquadFilterNode[]; level: GainNode; settings: EqBand[] };
/** All channels retain their original positions. Only active bands allocate filters. */
export class ParametricEq {
  private current?: Path;
  private retiring?: Path;
  private timer?: ReturnType<typeof setTimeout>;
  private prior?: EqBand[];
  constructor(
    private ctx: BaseAudioContext,
    private input: AudioNode,
    private output: AudioNode,
  ) {}

  private build(bands: EqBand[]): Path {
    let node = this.input;
    const filters = bands.map((band) => {
      const f = this.ctx.createBiquadFilter();
      f.type = band.type;
      node.connect(f);
      node = f;
      return f;
    });
    const level = this.ctx.createGain();
    node.connect(level).connect(this.output);
    return { filters, level, settings: [] };
  }
  private release(path?: Path) {
    if (!path) return;
    this.input.disconnect(path.filters[0] ?? path.level);
    for (const node of path.filters) node.disconnect();
    path.level.disconnect();
  }
  set(bands: EqBand[], immediate: boolean) {
    if (this.prior === bands) return;
    this.prior = bands;
    const active = bands.filter((b) => b.enabled);
    const previous = this.current;
    const layoutChanged =
      !previous ||
      active.length !== previous.filters.length ||
      active.some((b, i) => previous.filters[i].type !== b.type);
    const path = layoutChanged ? this.build(active) : previous;
    const now = this.ctx.currentTime;
    const initialize = immediate || layoutChanged;
    for (const [i, band] of active.entries()) {
      const node = path.filters[i], old = path.settings[i];
      const adjust = (param: AudioParam, v: number) => {
        if (initialize) param.setValueAtTime(v, now);
        else param.setTargetAtTime(v, now, 0.008);
      };
      if (old?.frequency !== band.frequency) adjust(node.frequency, eqFrequency(band.frequency, this.ctx.sampleRate));
      if (old?.q !== band.q) adjust(node.Q, parametricQ(band.type, band.q));
      if (old?.gain !== band.gain) adjust(node.gain, band.gain);
    }
    path.settings = active;
    if (!layoutChanged) return;
    clearTimeout(this.timer);
    this.release(this.retiring);
    this.retiring = undefined;
    this.current = path;
    if (!previous || immediate || this.ctx.state !== 'running') {
      this.release(previous);
      return;
    }
    // Never leave more than two graphs connected while swapping filters or bypass.
    path.level.gain.setValueAtTime(0, now);
    path.level.gain.linearRampToValueAtTime(1, now + 0.012);
    previous.level.gain.cancelAndHoldAtTime(now);
    previous.level.gain.linearRampToValueAtTime(0, now + 0.012);
    this.retiring = previous;
    this.timer = setTimeout(() => {
      this.release(this.retiring);
      this.retiring = undefined;
    }, 22);
  }
  dispose() {
    clearTimeout(this.timer);
    this.release(this.current);
    this.release(this.retiring);
    this.current = this.retiring = undefined;
  }
}
