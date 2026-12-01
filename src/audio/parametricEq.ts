import { eqFrequency, parametricQ, type EqBand } from '../studio/parametricEq';

type Path = { filters: BiquadFilterNode[]; level: GainNode; settings: EqBand[] };
/** All channels retain their original positions. Only active bands allocate filters. */
export class ParametricEq {
  private current?: Path;
  private retiring?: Path;
  private timer?: ReturnType<typeof setTimeout>;
  private prior?: EqBand[];
  private disposed = false;
  private outputActive: boolean;
  constructor(
    private ctx: BaseAudioContext,
    private input: AudioNode,
    private output: AudioNode,
    options: { deferOutput?: boolean } = {},
  ) { this.outputActive = !options.deferOutput; }

  private build(bands: EqBand[]): Path {
    let node = this.input;
    const filters: BiquadFilterNode[] = [];
    let level: GainNode | undefined;
    try {
      for (const band of bands) {
        const f = this.ctx.createBiquadFilter(); filters.push(f);
        f.type = band.type;
        node.connect(f);
        node = f;
      }
      level = this.ctx.createGain();
      level.gain.value = 0;
      node.connect(level);
      if (this.outputActive) level.connect(this.output);
      return { filters, level, settings: [] };
    } catch (error) {
      this.releaseNodes(filters, level);
      throw error;
    }
  }
  private releaseNodes(filters: readonly BiquadFilterNode[], level?: GainNode) {
    const first = filters[0] ?? level;
    if (first) { try { this.input.disconnect(first); } catch { /* The path may not have connected yet. */ } }
    for (const node of filters) { try { node.disconnect(); } catch { /* Continue releasing the remaining filters. */ } }
    try { level?.disconnect(); } catch { /* Output teardown must not interrupt another path's cleanup. */ }
  }
  private release(path?: Path) {
    if (path) this.releaseNodes(path.filters, path.level);
  }
  set(bands: EqBand[], immediate: boolean) {
    if (this.disposed || this.prior === bands) return;
    const active = bands.filter((b) => b.enabled);
    const previous = this.current;
    const layoutChanged =
      !previous ||
      active.length !== previous.filters.length ||
      active.some((b, i) => previous.filters[i].type !== b.type);
    const path = layoutChanged ? this.build(active) : previous;
    const now = this.ctx.currentTime;
    const initialize = immediate || layoutChanged;
    const crossfade = layoutChanged && previous && !immediate && this.ctx.state === 'running';
    let fadingPrevious = false;
    try {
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
      if (layoutChanged && this.outputActive) {
        if (crossfade) {
          path.level.gain.setValueAtTime(0, now);
          path.level.gain.linearRampToValueAtTime(1, now + 0.012);
          fadingPrevious = true;
          previous.level.gain.cancelAndHoldAtTime(now);
          previous.level.gain.linearRampToValueAtTime(0, now + 0.012);
        } else path.level.gain.setValueAtTime(1, now);
      }
    } catch (error) {
      if (layoutChanged) this.release(path);
      if (fadingPrevious) {
        try {
          previous!.level.gain.cancelAndHoldAtTime(now);
          previous!.level.gain.setValueAtTime(1, now);
        } catch { /* The context may no longer accept automation; retain its original graph. */ }
      }
      throw error;
    }
    path.settings = active;
    this.prior = bands;
    if (!layoutChanged) return;
    clearTimeout(this.timer);
    this.release(this.retiring);
    this.retiring = undefined;
    this.current = path;
    if (!crossfade) {
      this.release(previous);
      return;
    }
    // Never leave more than two graphs connected while swapping filters or bypass.
    this.retiring = previous;
    if (this.outputActive) this.retire();
  }
  private retire() {
    this.timer = setTimeout(() => {
      this.release(this.retiring);
      this.retiring = undefined;
    }, 22);
  }
  /** First insertion can prepare both paths without an audible output. Start
   * its complete transition only after the owner has detached the old route. */
  activate() {
    if (this.disposed || this.outputActive || !this.current) return;
    const now = this.ctx.currentTime;
    const crossfade = this.retiring && this.ctx.state === 'running';
    const connected: GainNode[] = [];
    try {
      if (crossfade) {
        this.current.level.gain.setValueAtTime(0, now);
        this.current.level.gain.linearRampToValueAtTime(1, now + 0.012);
        this.retiring!.level.gain.setValueAtTime(1, now);
        this.retiring!.level.gain.linearRampToValueAtTime(0, now + 0.012);
        connected.push(this.retiring!.level);
        this.retiring!.level.connect(this.output);
      } else this.current.level.gain.setValueAtTime(1, now);
      connected.push(this.current.level);
      this.current.level.connect(this.output);
      if (crossfade) this.retire();
      else { this.release(this.retiring); this.retiring = undefined; }
      this.outputActive = true;
    } catch (error) {
      for (const level of connected) {
        try { level.disconnect(this.output); } catch { /* Roll back every attempted output connection. */ }
      }
      throw error;
    }
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.release(this.current);
    this.release(this.retiring);
    this.current = this.retiring = undefined;
    this.prior = undefined;
  }
}
