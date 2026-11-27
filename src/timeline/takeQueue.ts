/** Worklet credits bound this queue. A rejected atomic write leaves its block at
 * the front so a storage retry can resume without duplicating audio. */
export class TakeQueue {
  private blocks: Float32Array[][] = [];
  private drainTask: Promise<void> | null = null;
  private error: unknown = null;
  constructor(
    private append: (pcm: Float32Array[]) => Promise<void>,
    private committed: () => void,
    private failed: (error: unknown) => void,
  ) {}
  push(block: Float32Array[]) {
    this.blocks.push(block);
    void this.drain().catch(() => {});
  }
  private drain(): Promise<void> {
    if (this.drainTask) return this.drainTask;
    if (this.error) return Promise.reject(this.error);
    this.drainTask = (async () => {
      while (this.blocks.length) {
        await this.append(this.blocks[0]);
        this.blocks.shift();
        this.committed();
      }
    })()
      .catch((error) => {
        this.error = error;
        this.failed(error);
        throw error;
      })
      .finally(() => {
        this.drainTask = null;
      });
    return this.drainTask;
  }
  async finish(retry = false) {
    if (this.drainTask) {
      try {
        await this.drainTask;
      } catch (error) {
        if (!retry) throw error;
      }
    }
    if (retry) this.error = null;
    await this.drain();
  }
}
export function takeStartBeat(
  beatNow: number,
  bpm: number,
  playing: boolean,
  elapsed: number,
  advanceMs: number,
  getBeatBefore?: (elapsedSeconds: number) => number,
) {
  if (!playing) return Math.max(0, beatNow);
  const offset = Math.max(0, elapsed) + advanceMs / 1000;
  return Math.max(0, getBeatBefore ? getBeatBefore(offset) : beatNow - (offset * bpm) / 60);
}
