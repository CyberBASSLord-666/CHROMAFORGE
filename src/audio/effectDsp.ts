/** Shared, bounded parameter transforms used by native nodes and signal tests. */
export const dbGain = (value: number) => 10 ** (value / 20);
export const delaySeconds = (sync: boolean, beats: number, time: number, bpm: number) =>
  Math.max(0.001, Math.min(32, sync ? 60 * beats / Math.max(1, bpm) : time / 1000));
export function chorusDelay(seconds: number, rate: number, depth: number, delay: number, phase: number, channel: number) {
  return delay / 1000 * (1 + 0.9 * depth * Math.sin(2 * Math.PI * rate * seconds + channel * phase * Math.PI / 180));
}
export const ROOM_DELAYS = [0.0297, 0.0371, 0.0411, 0.0437] as const;
/** A -60 dB amplitude decay after `decay` seconds; every loop gain stays below 1. */
export const roomFeedback = (delay: number, decay: number) => 10 ** (-3 * delay / Math.max(0.2, decay));
