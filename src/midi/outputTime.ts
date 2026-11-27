import { outputWallTime } from './clock';

/** Audio-to-driver presentation clock for phrase notes. Browser timestamp
 * readings can jump by an output buffer during UI stalls. Keep a transport
 * anchor and slowly follow stable drift instead of moving consecutive notes. */
export class HardwareTimebase {
  private offset?: number;
  private sampledAt = 0;
  private driftCount = 0;
  constructor(
    private now = () => performance.now(),
    private wall = outputWallTime,
  ) {}
  reset() {
    this.offset = undefined;
    this.driftCount = 0;
  }
  at(ctx: BaseAudioContext, when: number) {
    const now = this.now();
    if (this.offset === undefined || now - this.sampledAt >= 500) {
      // Use a future frame to avoid the immediate-event clamp of outputWallTime.
      const probe = ctx.currentTime + 1,
        observed = this.wall(ctx, probe, now) - 1000 * probe;
      if (this.offset === undefined) this.offset = observed;
      else {
        const difference = observed - this.offset;
        this.driftCount = Math.abs(difference) > 65 ? this.driftCount + 1 : 0;
        const limit =
          Math.min(1, (now - this.sampledAt) / 1000) * (this.driftCount >= 3 ? 12 : 1.5);
        this.offset += Math.max(-limit, Math.min(limit, difference * 0.15));
      }
      this.sampledAt = now;
    }
    // A late timestamp is honest: Web MIDI delivers it immediately. Keep it
    // intact so actual output lateness can be measured against the audio grid.
    return Math.max(0, 1000 * when + this.offset);
  }
}
