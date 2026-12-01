/** Delay capacity is shared by every graph in one audio context, including
 * previews and retiring crossfades. It is independent of project storage. */
export const DELAY_STORAGE_BUDGET_BYTES = 256 * 1024 * 1024;
const QUANTUM = 128, GUARD_FRAMES = 2 * QUANTUM;
const allocated = new WeakMap<BaseAudioContext, number>();

/** Conservative Float32 storage for the declared maximum capacity. Native
 * DelayNodes can use either mono or stereo; callers account for their maximum
 * incoming channel count without changing the node's channel mixing mode. */
export function delayStorageBytes(sampleRate: number, seconds: number, channels = 2) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(seconds) || seconds <= 0 ||
    !Number.isSafeInteger(channels) || channels < 1 || channels > 2)
    throw Error('Invalid audio delay storage capacity.');
  const frames = Math.ceil(seconds * sampleRate / QUANTUM) * QUANTUM + GUARD_FRAMES;
  const bytes = frames * channels * Float32Array.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(bytes)) throw Error('Audio delay capacity is too large.');
  return bytes;
}
export function delayStorageUsage(ctx: BaseAudioContext) {
  return { usedBytes: allocated.get(ctx) ?? 0, limitBytes: DELAY_STORAGE_BUDGET_BYTES };
}
export interface DelayStorageLease { readonly bytes: number; release(): void }
export function reserveDelayStorage(ctx: BaseAudioContext, seconds: number, channels = 2): DelayStorageLease {
  const bytes = delayStorageBytes(ctx.sampleRate, seconds, channels), used = allocated.get(ctx) ?? 0;
  if (bytes > DELAY_STORAGE_BUDGET_BYTES - used) {
    const mib = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
    throw Error(`Audio delay memory is full (${mib(used)} MiB in use; ${mib(bytes)} MiB requested; 256 MiB limit). ` +
      'Stop playback or other previews before replacing a large chain, remove long delay effects, or use a lower audio sample rate, then retry.');
  }
  allocated.set(ctx, used + bytes);
  let released = false;
  return { bytes, release() {
    if (released) return;
    released = true;
    const remaining = (allocated.get(ctx) ?? 0) - bytes;
    if (remaining) allocated.set(ctx, remaining); else allocated.delete(ctx);
  } };
}
export interface BudgetedDelay { readonly node: DelayNode; readonly bytes: number; dispose(): void }
export function createBudgetedDelay(ctx: BaseAudioContext, seconds: number, channels = 2): BudgetedDelay {
  const lease = reserveDelayStorage(ctx, seconds, channels);
  let node: DelayNode;
  try { node = ctx.createDelay(seconds); }
  catch (error) { lease.release(); throw error; }
  let disposed = false;
  return { node, bytes: lease.bytes, dispose() {
    if (disposed) return;
    disposed = true;
    try { node.disconnect(); } finally { lease.release(); }
  } };
}
