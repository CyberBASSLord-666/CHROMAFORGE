import { newId } from '../model/types';
import {
  parseTimeline,
  sourceAtBeat,
  takeEnd,
  type TimelineAsset,
  type TimelineState,
  type TimelineTake,
} from './model';
import { readWavLayout } from '../audio/wavInfo';

export const processNames = {
  reverse: 'Reverse',
  normalize: 'Peak normalize',
  invert: 'Invert polarity',
  dc: 'Remove DC offset',
  fadeIn: 'Fade in',
  fadeOut: 'Fade out',
  swap: 'Swap stereo channels',
} as const;
export type SampleProcess = keyof typeof processNames;

export function selectedSourceFrames(
  asset: TimelineAsset,
  take: TimelineTake,
  startBeat: string,
  endBeat: string,
) {
  const start = Number(startBeat),
    end = Number(endBeat);
  if (
    !startBeat.trim() ||
    !endBeat.trim() ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < take.startBeat ||
    end > takeEnd(take) ||
    end <= start
  )
    throw Error('Choose a range inside the selected take, with the end after the start.');
  const frame = (beat: number) =>
    Math.min(asset.frames, Math.max(0, Math.round(sourceAtBeat(take, beat) * asset.sampleRate)));
  const first = frame(start),
    last = frame(end);
  if (last <= first) throw Error('Widen the selection to include at least one source frame.');
  return [first, last] as const;
}

function readSample(view: DataView, pos: number, bits: number, float: boolean) {
  if (float) {
    const sample = view.getFloat32(pos, true);
    if (!Number.isFinite(sample))
      throw Error('The selection contains a non-finite floating-point sample.');
    return sample;
  }
  if (bits === 16) return view.getInt16(pos, true) / 32768;
  if (bits === 24) return (view.getUint16(pos, true) | (view.getInt8(pos + 2) << 16)) / 8388608;
  return view.getInt32(pos, true) / 2147483648;
}

function writeSample(view: DataView, pos: number, value: number, bits: number, float: boolean) {
  if (float) {
    view.setFloat32(pos, value, true);
    return;
  }
  const scale = 2 ** (bits - 1);
  const code = Math.max(-scale, Math.min(scale - 1, Math.round(value * scale)));
  if (bits === 16) view.setInt16(pos, code, true);
  else if (bits === 32) view.setInt32(pos, code, true);
  else {
    view.setUint16(pos, code & 65535, true);
    view.setInt8(pos + 2, code >> 16);
  }
}

/** A copy of the original WAV with only the selected interleaved frames changed.
 * The header, markers, channel layout, unselected frames and trailing chunks
 * retain their original bytes. Float edits preserve above-full-scale headroom. */
export async function processTakeWav(
  source: Blob,
  first: number,
  last: number,
  operation: SampleProcess,
  targetDb = -1,
) {
  const layout = await readWavLayout(source);
  if (!layout) throw Error('The source is not a supported PCM WAV.');
  const { channels, blockAlign, bits, dataOffset, dataSize } = layout;
  const format = layout.subFormat ?? layout.format;
  if (
    (channels !== 1 && channels !== 2) ||
    !((format === 1 && [16, 24, 32].includes(bits)) || (format === 3 && bits === 32))
  )
    throw Error('Select a mono or stereo 16-, 24- or 32-bit PCM WAV.');
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first < 0 ||
    last <= first ||
    last > dataSize / blockAlign
  )
    throw Error('The selected source frames are outside this recording.');
  if (!Object.hasOwn(processNames, operation)) throw Error('Choose a supported audio process.');
  if (operation === 'swap' && channels !== 2)
    throw Error('Choose a stereo recording to swap channels.');
  if (operation === 'normalize' && (!Number.isFinite(targetDb) || targetDb < -48 || targetDb > 0))
    throw Error('Choose a peak from −48 to 0 dBFS.');
  const float = format === 3,
    width = bits / 8,
    count = last - first;
  const startByte = dataOffset + first * blockAlign;
  const read = (frame: number, n: number) =>
    source
      .slice(startByte + frame * blockAlign, startByte + (frame + n) * blockAlign)
      .arrayBuffer();
  const block = 32768;
  let peak = 0,
    gain = 1;
  const means = new Float64Array(channels),
    minima = new Float64Array(channels).fill(Infinity),
    maxima = new Float64Array(channels).fill(-Infinity);
  if (operation === 'normalize' || operation === 'dc') {
    for (let start = 0; start < count; start += block) {
      const view = new DataView(await read(start, Math.min(block, count - start)));
      for (let pos = 0; pos < view.byteLength; pos += blockAlign) {
        for (let c = 0; c < channels; c++) {
          const value = readSample(view, pos + c * width, bits, float);
          peak = Math.max(peak, Math.abs(value));
          means[c] += value;
          minima[c] = Math.min(minima[c], value);
          maxima[c] = Math.max(maxima[c], value);
        }
      }
    }
    if (operation === 'normalize') gain = peak ? 10 ** (targetDb / 20) / peak : 1;
    else {
      let centeredPeak = 0;
      for (let c = 0; c < channels; c++) {
        means[c] /= count;
        centeredPeak = Math.max(centeredPeak, means[c] - minima[c], maxima[c] - means[c]);
      }
      if (!float && centeredPeak > 1) gain = 1 / centeredPeak;
    }
  }
  const parts: BlobPart[] = [source.slice(0, startByte)];
  for (let start = 0; start < count; start += block) {
    const n = Math.min(block, count - start);
    const input = await read(operation === 'reverse' ? count - start - n : start, n);
    const data = new Uint8Array(input),
      view = new DataView(input);
    if (operation === 'reverse' || operation === 'swap') {
      const output = new Uint8Array(input.byteLength);
      for (let frame = 0; frame < n; frame++) {
        if (operation === 'reverse') {
          const pos = (n - frame - 1) * blockAlign;
          output.set(data.subarray(pos, pos + blockAlign), frame * blockAlign);
        } else {
          const pos = frame * blockAlign;
          output.set(data.subarray(pos + width, pos + blockAlign), pos);
          output.set(data.subarray(pos, pos + width), pos + width);
        }
      }
      parts.push(new Blob([output]));
    } else {
      for (let frame = 0; frame < n; frame++) {
        const t = (start + frame) / Math.max(1, count - 1);
        for (let c = 0; c < channels; c++) {
          const pos = frame * blockAlign + c * width;
          let value = readSample(view, pos, bits, float);
          if (operation === 'dc') value = (value - means[c]) * gain;
          else if (operation === 'normalize') value *= gain;
          else if (operation === 'invert') value = -value;
          else value *= operation === 'fadeIn' ? t : 1 - t;
          writeSample(view, pos, value, bits, float);
        }
      }
      parts.push(new Blob([input]));
    }
  }
  parts.push(source.slice(startByte + count * blockAlign));
  return new Blob(parts, { type: 'audio/wav' });
}

export function installProcessedTake(
  state: TimelineState,
  trackId: string,
  take: TimelineTake,
  asset: TimelineAsset,
  name: string,
) {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track || !track.takes.includes(take))
    throw Error('The source take changed. Select the passage again.');
  if (asset.id === take.assetId) return state;
  const backup = { ...take, id: newId() };
  const adjusted: TimelineTake = {
    id: take.id,
    assetId: asset.id,
    name,
    startBeat: take.startBeat,
    warp: take.warp,
  };
  // Keep the take identifier that all comp sections and linked passes already use.
  const takes = track.takes.flatMap((t) => (t.id === take.id ? [backup, adjusted] : [t]));
  return parseTimeline({
    ...state,
    assets: state.assets.some((a) => a.id === asset.id) ? state.assets : [...state.assets, asset],
    tracks: state.tracks.map((t) => (t.id === trackId ? { ...track, takes } : t)),
  });
}
