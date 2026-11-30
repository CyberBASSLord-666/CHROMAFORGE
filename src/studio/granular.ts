import { bool, bounded, record } from '../model/types';

export interface GrainSettings {
  enabled: boolean;
  sizeMs: number;
  overlap: 2 | 4;
  position: number;
  spray: number;
  pitch: number;
}
export const defaultGrains: Readonly<GrainSettings> = {
  enabled: true, sizeMs: 80, overlap: 4, position: .5, spray: .18, pitch: 0,
};

export function parseGrains(value: unknown): GrainSettings {
  const g = record(value);
  if (g.overlap !== 2 && g.overlap !== 4) throw Error('Choose two or four overlapping grains.');
  return {
    enabled: bool(g.enabled, 'granular playback'),
    sizeMs: bounded(g.sizeMs, 12, 180, 'grain window'), overlap: g.overlap,
    position: bounded(g.position, 0, 1, 'grain position'), spray: bounded(g.spray, 0, 1, 'grain spread'),
    pitch: bounded(g.pitch, -24, 24, 'grain pitch'),
  };
}

/** A circular Hann overlap-add bank. Reflection keeps short slices isolated
 * while the cyclic output lets one native source sustain and seek accurately. */
export function grainCycle(channels: readonly Float32Array[], rate: number, low: number, high: number,
  settings: GrainSettings, transpose: number) {
  const size = channels[0].length;
  const left = Math.min(size - 1, Math.floor(low * size));
  const right = Math.max(left, Math.min(size - 1, Math.ceil(high * size) - 1));
  const span = right - left, centre = left + settings.position * span;
  const hop = Math.max(2, Math.round(settings.sizeMs * rate / (1000 * settings.overlap)));
  const length = hop * settings.overlap;
  // At Studio’s 44.1 kHz decode rate, all eight stereo pads fit the same 4 MiB cache.
  const maxHops = Math.floor(1.47 * rate / hop);
  const desiredHops = Math.round(Math.max(2 * length, span + 1) / hop);
  const count = Math.max(settings.overlap, Math.min(maxHops, desiredHops));
  const outputFrames = hop * count;
  const output = channels.map(() => new Float32Array(outputFrames));
  const window = Float32Array.from({ length }, (_, i) =>
    (1 - Math.cos(2 * Math.PI * (i + .5) / length)) / settings.overlap);
  const shift = 2 ** ((settings.pitch + transpose) / 12);
  const travel = length * shift;
  const period = Math.max(1, 2 * span);
  let seed = 0x334805f9;
  for (let grain = 0; grain < count; grain++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const offset = (seed / 0x100000000 * 2 - 1) * settings.spray * span;
    const anchor = Math.max(left, Math.min(right, centre + offset));
    let read = ((anchor - left - travel / 2) % period + period) % period;
    let dst = grain * hop;
    for (let i = 0; i < length; i++) {
      const x = left + (span ? Math.min(read, period - read) : 0);
      const k = Math.floor(x), next = Math.min(right, k + 1), fraction = x - k;
      for (let c = 0; c < channels.length; c++) {
        const input = channels[c];
        output[c][dst] += window[i] * (input[k] + fraction * (input[next] - input[k]));
      }
      if (++dst === outputFrames) dst = 0;
      read += shift;
      if (read >= period) read %= period;
    }
  }
  return output;
}

/** AudioBuffers are immutable here. The LRU owns generated PCM only, and a
 * replaced sample receives a fresh identity even if the imported asset ID matches. */
export class GrainCache {
  private readonly sourceIds = new WeakMap<AudioBuffer, number>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private serial = 0;
  private used = 0;
  static readonly budget = 4 * 1024 * 1024;

  get(context: BaseAudioContext, src: AudioBuffer, lo: number, hi: number, g: GrainSettings, transpose: number) {
    let id = this.sourceIds.get(src);
    if (id === undefined) { id = ++this.serial; this.sourceIds.set(src, id); }
    const key = [id,lo,hi,g.sizeMs,g.overlap,g.position,g.spray,g.pitch,transpose].join('/');
    const known = this.buffers.get(key);
    if (known) { this.buffers.delete(key); this.buffers.set(key, known); return known; }
    const planes = Array.from({length:src.numberOfChannels}, (_, c) => src.getChannelData(c));
    const output = grainCycle(planes, src.sampleRate, lo, hi, g, transpose);
    const buffer = context.createBuffer(output.length, output[0].length, src.sampleRate);
    output.forEach((plane, c) => buffer.getChannelData(c).set(plane));
    const bytes = buffer.length * buffer.numberOfChannels * 4;
    while (this.used + bytes > GrainCache.budget && this.buffers.size) {
      const first = this.buffers.entries().next().value!;
      this.used -= first[1].length * first[1].numberOfChannels * 4;
      this.buffers.delete(first[0]);
    }
    this.buffers.set(key, buffer); this.used += bytes;
    return buffer;
  }

  clear() { this.buffers.clear(); this.used = 0; }
}
