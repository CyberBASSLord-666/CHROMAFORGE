import { readWavLayout } from './wavInfo';

export interface MasterLevels {
  integratedLufs: number | null;
  samplePeakDbfs: number | null;
  truePeakDbtp: number | null;
  seconds: number;
  rate: number;
}

// ITU-R BS.1770 Annex 2, four interpolation phases, signed Q13 coefficients.
const interpolator = [
  14, -239, -155, -68, 90, 240, 271, 122, -161, -424, -477, -218, 272, 730, 832, 390, -487, -1364,
  -1641, -838, 1125, 3810, 6388, 7964, 7964, 6388, 3810, 1125, -838, -1641, -1364, -487, 390, 832,
  730, 272, -218, -477, -424, -161, 122, 271, 240, 90, -68, -155, -239, 14,
];

class PeakDetector {
  private history = new Float64Array(24);
  private index = 0;
  sample = 0;
  interpolated = 0;

  push(x: number) {
    this.sample = Math.max(this.sample, Math.abs(x));
    this.index = (this.index + 11) % 12;
    this.history[this.index] = this.history[this.index + 12] = x;
    let a = 0,
      b = 0,
      c = 0,
      d = 0;
    for (let i = 0; i < 12; i++) {
      const v = this.history[this.index + i],
        j = i * 4;
      a += v * interpolator[j];
      b += v * interpolator[j + 1];
      c += v * interpolator[j + 2];
      d += v * interpolator[j + 3];
    }
    this.interpolated = Math.max(
      this.interpolated,
      Math.abs(a),
      Math.abs(b),
      Math.abs(c),
      Math.abs(d),
    );
  }

  finish() {
    for (let i = 0; i < 12; i++) this.push(0);
    return Math.max(this.sample, this.interpolated / 8192);
  }
}

class Biquad {
  private z1 = 0;
  private z2 = 0;
  constructor(
    private b0: number,
    private b1: number,
    private b2: number,
    private a1: number,
    private a2: number,
  ) {}
  next(x: number) {
    const y = x * this.b0 + this.z1;
    this.z1 = x * this.b1 - y * this.a1 + this.z2;
    this.z2 = x * this.b2 - y * this.a2;
    return y;
  }
}

function weighting(rate: number) {
  const k = Math.tan((Math.PI * 1681.974450955533) / rate);
  const q = 0.7071752369554196,
    high = 10 ** (3.999843853973347 / 20),
    mid = high ** 0.4996667741545416;
  const denom = 1 + k / q + k * k;
  const shelf = new Biquad(
    (high + (mid * k) / q + k * k) / denom,
    (2 * (k * k - high)) / denom,
    (high - (mid * k) / q + k * k) / denom,
    (2 * (k * k - 1)) / denom,
    (1 - k / q + k * k) / denom,
  );
  const h = Math.tan((Math.PI * 38.13547087602444) / rate),
    hq = 0.5003270373238773;
  const hd = 1 + h / hq + h * h;
  const highPass = new Biquad(1, -2, 1, (2 * (h * h - 1)) / hd, (1 - h / hq + h * h) / hd);
  return (sample: number) => highPass.next(shelf.next(sample));
}

const absoluteGate = 10 ** ((-70 + 0.691) / 10);

export async function measureMasterLevels(
  blob: Blob,
  progress?: (percent: number) => void,
): Promise<MasterLevels> {
  const layout = await readWavLayout(blob);
  if (
    !layout ||
    ![1, 2].includes(layout.channels) ||
    layout.rate < 8000 ||
    layout.rate > 384000 ||
    !(
      (layout.format === 1 && [16, 24].includes(layout.bits)) ||
      (layout.format === 3 && layout.bits === 32)
    )
  ) {
    throw Error('Choose a mono or stereo 16-bit, 24-bit, or 32-bit float WAV from CHROMAFORGE.');
  }
  const { channels, format, bits, rate, seconds, dataSize, dataOffset, blockAlign } = layout;
  const frames = dataSize / blockAlign;
  const filters = Array.from({ length: channels }, () => weighting(rate));
  const peaks = Array.from({ length: channels }, () => new PeakDetector());
  const quarterEnergies = new Float64Array(4),
    quarterFrames = new Uint32Array(4);
  const blocks: number[] = [];
  let energy = 0,
    quarters = 0,
    boundary = Math.round(rate / 10),
    lastBoundary = 0,
    lastPercent = 0;
  for (let start = 0; start < frames; start += 32768) {
    const end = Math.min(frames, start + 32768);
    const view = new DataView(
      await blob
        .slice(dataOffset + start * blockAlign, dataOffset + end * blockAlign)
        .arrayBuffer(),
    );
    let offset = 0;
    for (let frame = start; frame < end; frame++) {
      for (let ch = 0; ch < channels; ch++) {
        let sample: number;
        if (format === 3) sample = view.getFloat32(offset, true);
        else if (bits === 16) sample = view.getInt16(offset, true) / 32768;
        else sample = (view.getUint16(offset, true) + view.getInt8(offset + 2) * 65536) / 8388608;
        if (!Number.isFinite(sample))
          throw Error('This recording contains invalid floating-point samples.');
        peaks[ch].push(sample);
        const y = filters[ch](sample);
        energy += y * y;
        offset += bits / 8;
      }
      if (frame + 1 === boundary) {
        const slot = quarters % 4;
        quarterEnergies[slot] = energy;
        quarterFrames[slot] = boundary - lastBoundary;
        if (++quarters >= 4) {
          const mean =
            (quarterEnergies[0] + quarterEnergies[1] + quarterEnergies[2] + quarterEnergies[3]) /
            (quarterFrames[0] + quarterFrames[1] + quarterFrames[2] + quarterFrames[3]);
          if (mean > absoluteGate) blocks.push(mean);
        }
        energy = 0;
        lastBoundary = boundary;
        boundary = Math.round(((quarters + 1) * rate) / 10);
      }
    }
    const percent = Math.floor((100 * end) / frames);
    if (percent > lastPercent) progress?.(percent);
    lastPercent = percent;
  }
  // Average linear block energies; the second gate is 10 LU below the absolute-gated programme.
  const relativeGate = Math.max(
    absoluteGate,
    blocks.reduce((sum, value) => sum + value, 0) / (blocks.length || 1) / 10,
  );
  let sum = 0,
    count = 0;
  for (const block of blocks)
    if (block > relativeGate) {
      sum += block;
      count++;
    }
  const truePeak = Math.max(...peaks.map((p) => p.finish()));
  const samplePeak = Math.max(...peaks.map((p) => p.sample));
  return {
    integratedLufs: count ? -0.691 + 10 * Math.log10(sum / count) : null,
    samplePeakDbfs: samplePeak ? 20 * Math.log10(samplePeak) : null,
    truePeakDbtp: truePeak ? 20 * Math.log10(truePeak) : null,
    rate,
    seconds,
  };
}
