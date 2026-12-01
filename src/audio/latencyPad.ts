import { createBudgetedDelay, type BudgetedDelay } from './delayBudget';

/** A fixed integer-frame alignment path. Changing its delay is a transport
 * rebuild operation; it never glides delay time or changes musical pitch. */
export class LatencyPad {
  readonly input: GainNode;
  private delay?: BudgetedDelay;
  private capacityFrames = 0;
  private frames = 0;
  constructor(private ctx: BaseAudioContext, private output: AudioNode) {
    this.input = ctx.createGain();
    this.input.connect(output);
  }
  setFrames(frames: number) {
    if (!Number.isSafeInteger(frames) || frames < 0 || frames > this.ctx.sampleRate * 10)
      throw Error('Invalid insert latency alignment.');
    if (frames === this.frames) return;
    let delay = this.delay, capacity = this.capacityFrames;
    if (frames && (!delay || frames > capacity)) {
      // Reserve before touching the working graph. A memory-budget failure
      // leaves its existing alignment and all audio connections intact.
      capacity = Math.min(this.ctx.sampleRate * 10, 2 ** Math.ceil(Math.log2(frames + 128)));
      delay = createBudgetedDelay(this.ctx, capacity / this.ctx.sampleRate);
    }
    this.frames = frames;
    this.input.disconnect();
    this.delay?.node.disconnect();
    if (!frames) {
      this.delay?.dispose();
      this.delay = undefined;
      this.capacityFrames = 0;
      this.input.connect(this.output);
      return;
    }
    if (this.delay !== delay) this.delay?.dispose();
    this.delay = delay;
    this.capacityFrames = capacity;
    delay!.node.delayTime.setValueAtTime(frames / this.ctx.sampleRate, this.ctx.currentTime);
    this.input.connect(delay!.node).connect(this.output);
  }
  dispose() { this.input.disconnect(); this.delay?.dispose(); this.delay = undefined; }
}
