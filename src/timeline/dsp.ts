import { tempoClock } from '../studio/tempoClock';
import { clipGainAt, clipPanAt, preceding, type ClipGainPoint, type ClipPanPoint } from './clipEnvelope';
import {
  beatToSeconds,
  sourceAtBeat,
  takeEnd,
  type TimelineAsset,
  type TimelineState,
  type TimelineTake,
} from './model';
import { groupForTrack, resolvePass } from './linkedComp';

export type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
export type OpenPCM = (
  asset: TimelineAsset,
) => Promise<{ readFrames(start: number, count: number): Promise<Float32Array[]> }>;
export const MIX_RATE = 44100;
const BLOCK = 8192;
const stereo = (n: number): Stereo => [new Float32Array(n), new Float32Array(n)];
export const hasTimelineAudio = (t?: TimelineState) => !!t?.tracks.some((x) => x.sections.length);
export const timelineSeconds = (t: TimelineState) => beatToSeconds(t.lengthBeats, t.tempo);

/** The Studio master retains its original end when a printed backup is muted.
 * Authored Timelines use their full session length, including deliberate silence.
 * An isolated stem archive can include the complete muted print without padding
 * every file to an otherwise unused Timeline grid. */
export function linkedTimelineSeconds(
  timeline?: TimelineState,
  includeMutedPrints = false,
): number {
  if (!timeline) return 0;
  let lastPrintBeat = 0;
  for (const track of timeline.tracks) {
    if (!track.sections.length) continue;
    if (!track.studioPrint || !track.mute) return timelineSeconds(timeline);
    if (includeMutedPrints)
      lastPrintBeat = Math.max(lastPrintBeat, track.sections[track.sections.length - 1].endBeat);
  }
  return beatToSeconds(lastPrintBeat, timeline.tempo);
}

// Normalize each source to the output clock before time stretching. Windowed-sinc
// coefficients are shared by phase, so higher-rate inputs are low-pass filtered.
function resampleKernel(ratio: number) {
  const radius = 12,
    phases = 128,
    cutoff = Math.min(1, 1 / ratio) * 0.96;
  return Array.from({ length: phases }, (_, p) => {
    const weights = new Float32Array(radius * 2);
    let sum = 0;
    for (let k = 0; k < weights.length; k++) {
      const x = k - radius + 1 - p / phases;
      const sinc = Math.abs(x) < 1e-9 ? cutoff : Math.sin(Math.PI * x * cutoff) / (Math.PI * x);
      const w = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / radius));
      weights[k] = w;
      sum += w;
    }
    for (let i = 0; i < weights.length; i++) weights[i] /= sum;
    return weights;
  });
}
type SourceReader = Awaited<ReturnType<OpenPCM>>;
type Kernel = ReturnType<typeof resampleKernel>;
async function readRateConverted(
  asset: TimelineAsset, reader: SourceReader, ratio: number, kernel: Kernel, start: number, count: number,
) {
  const from = Math.max(0, Math.floor(start * ratio) - 12);
  const raw = await reader.readFrames(from, Math.max(0, Math.ceil((start + count) * ratio) + 12 - from));
  const out = Array.from({ length: asset.channels }, () => new Float32Array(count));
  for (let j = 0; j < count; j++) {
    const src = (start + j) * ratio;
    if (src >= asset.frames) break;
    const floor = Math.floor(src), pos = floor - 11 - from;
    const weights = kernel[Math.floor((src - floor) * 128)];
    for (let ch = 0; ch < out.length; ch++) {
      let sum = 0;
      const input = raw[ch];
      for (let k = Math.max(0, -pos), end = Math.min(24, input.length - pos); k < end; k++)
        sum += input[pos + k] * weights[k];
      out[ch][j] = sum;
    }
  }
  return out;
}

/** Keep the original PCM path at unity and carry the same fractional source clock across blocks. */
export function pcmReaderAtRate(asset: TimelineAsset, rate: number, reader: SourceReader): SourceReader {
  const ratio = asset.sampleRate / rate;
  if (ratio === 1) return reader;
  const kernel = resampleKernel(ratio);
  return { readFrames: (start, count) => readRateConverted(asset, reader, ratio, kernel, start, count) };
}
class Sources {
  private readers = new Map<string, Awaited<ReturnType<OpenPCM>>>();
  private blocks = new Map<string, Float32Array[]>();
  private kernels = new Map<number, ReturnType<typeof resampleKernel>>();
  constructor(
    private rate: number,
    private open: OpenPCM,
  ) {}
  private async block(a: TimelineAsset, index: number) {
    const key = a.id + '/' + index;
    const cached = this.blocks.get(key);
    if (cached) {
      this.blocks.delete(key);
      this.blocks.set(key, cached);
      return cached;
    }
    let reader = this.readers.get(a.id);
    if (!reader) {
      reader = await this.open(a);
      this.readers.set(a.id, reader);
    }
    const ratio = a.sampleRate / this.rate,
      base = index * BLOCK;
    let out: Float32Array[];
    if (ratio === 1) out = await reader.readFrames(base, BLOCK);
    else {
      let kernel = this.kernels.get(ratio);
      if (!kernel) {
        kernel = resampleKernel(ratio);
        this.kernels.set(ratio, kernel);
      }
      out = await readRateConverted(a, reader, ratio, kernel, base, BLOCK);
    }
    this.blocks.set(key, out);
    if (this.blocks.size > 128) this.blocks.delete(this.blocks.keys().next().value!);
    return out;
  }
  async window(a: TimelineAsset, start: number, n: number) {
    const out = Array.from({ length: a.channels }, () => new Float32Array(n));
    const end = Math.min(start + n, Math.ceil(a.duration * this.rate));
    for (let pos = Math.max(0, start); pos < end; ) {
      const idx = Math.floor(pos / BLOCK),
        offset = pos - idx * BLOCK,
        count = Math.min(BLOCK - offset, end - pos);
      const block = await this.block(a, idx);
      for (let c = 0; c < a.channels; c++)
        out[c].set(block[c].subarray(offset, offset + count), pos - start);
      pos += count;
    }
    return out;
  }
}

type Point = { x: number; y: number };
type TakeMap = {
  asset: TimelineAsset;
  points: Point[];
  unity: boolean;
  curvedPosition?: (frame: number) => number;
  end: number;
  shared?: LinkedGrainPlan;
};
function position(points: Point[], x: number) {
  let lo = 0,
    hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].x <= x) lo = mid;
    else hi = mid;
  }
  const a = points[lo],
    b = points[hi];
  return a.y + (b.y - a.y) * Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
}
function buildMap(s: TimelineState, t: TimelineTake, a: TimelineAsset, rate: number): TakeMap {
  const beats = [
    ...new Set([
      ...t.warp.map((m) => t.startBeat + m.beat),
      ...s.tempo.filter((m) => m.beat > t.startBeat && m.beat < takeEnd(t)).map((m) => m.beat),
    ]),
  ].sort((a, b) => a - b);
  const points = beats.map((b) => ({
    x: beatToSeconds(b, s.tempo) * rate,
    y: sourceAtBeat(t, b) * rate,
  }));
  const clock = tempoClock(s.tempo);
  const curved = t.warp.some(m => m.tempoRatio !== undefined) || s.tempo.some((m, i) =>
    m.rampTo !== undefined && m.rampTo !== m.bpm && m.beat < takeEnd(t) && (s.tempo[i+1]?.beat ?? -Infinity) > t.startBeat);
  const curvedPosition = curved ? (frame: number) => sourceAtBeat(t, clock.beatAt(frame / rate)) * rate : undefined;
  const delta = points[0].y - points[0].x;
  const unity = points.every((p, i) => {
    if (Math.abs(p.y - p.x - delta) >= 0.05) return false;
    if (!curvedPosition || !i) return true;
    const mid = (points[i-1].x + p.x) / 2;
    return Math.abs(curvedPosition(mid) - mid - delta) < 0.05;
  });
  return {
    asset: a,
    points,
    curvedPosition,
    unity,
    end: Math.round(points.at(-1)!.x),
  };
}
function sourceFrame(map: TakeMap, frame: number) {
  return map.curvedPosition ? map.curvedPosition(frame) : position(map.points, frame);
}

// Waveform-similarity overlap-add. Search one shared offset for both channels
// to preserve stereo phase. Nominal source positions always come from the
// absolute warp map, so local correlation choices cannot accumulate tempo drift.
class GrainWindow {
  readonly hop: number;
  readonly sweep: number;
  readonly weights: Float32Array;
  constructor(rate: number) {
    this.hop = Math.round(rate * 0.018);
    this.sweep = Math.round(rate * 0.009);
    this.weights = Float32Array.from(
      { length: this.hop },
      (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / this.hop),
    );
  }
}
function correlateGrain(
  source: Float32Array[],
  tail: Float32Array[],
  hop: number,
  radius: number,
  low: number,
  high: number,
) {
  let best = radius;
  const score = (d: number) => {
    let dot = 0,
      power = 0;
    for (let c = 0; c < source.length; c++) {
      const x = source[c],
        y = tail[c];
      for (let i = 0; i < hop; i += 8) {
        const v = x[d + i];
        dot += v * y[i];
        power += v * v;
      }
    }
    return (dot / Math.sqrt(power + 1e-9)) * (1 - (0.015 * Math.abs(d - radius)) / (radius || 1));
  };
  let max = score(best);
  for (let d = low; d <= high; d += 5) {
    const v = score(d);
    if (v > max) {
      best = d;
      max = v;
    }
  }
  const coarse = best;
  for (let d = Math.max(low, coarse - 4); d <= Math.min(high, coarse + 4); d++) {
    const v = score(d);
    if (v > max) {
      best = d;
      max = v;
    }
  }
  return best;
}

class GrainStream {
  private grain?: Float32Array[];
  private tail?: Float32Array[];
  private offset = 0;
  private next = -1;
  constructor(
    private map: TakeMap,
    private pool: Sources,
    private window: GrainWindow,
  ) {}
  private async nextGrain(frame: number) {
    const nominal = Math.round(sourceFrame(this.map, frame)),
      radius = this.tail ? this.window.sweep : 0;
    const source = await this.pool.window(
      this.map.asset,
      nominal - radius,
      2 * radius + 2 * this.window.hop,
    );
    let best = radius;
    if (this.tail) {
      const tail = this.tail;
      const minSource = Math.ceil(this.map.points[0].y),
        maxSource = Math.ceil(this.map.points.at(-1)!.y);
      const low = Math.max(0, minSource - nominal + radius),
        high = Math.min(2 * radius, maxSource - 1 - nominal + radius);
      best = correlateGrain(source, tail, this.window.hop, radius, low, high);
    }
    // Never draw PCM beyond the take's source handles at the final grain.
    const available = Math.max(
      0,
      Math.round(this.map.points.at(-1)!.y) - (nominal - radius + best),
    );
    if (available < 2 * this.window.hop) for (const ch of source) ch.fill(0, best + available);
    const oldTail = this.tail;
    this.grain = source.map((ch, c) => {
      const head = ch.subarray(best, best + this.window.hop);
      if (oldTail)
        for (let i = 0; i < this.window.hop; i++)
          head[i] = oldTail[c][i] + (head[i] - oldTail[c][i]) * this.window.weights[i];
      return head;
    });
    this.tail = source.map((ch) => ch.subarray(best + this.window.hop, best + 2 * this.window.hop));
    this.offset = 0;
  }
  async read(start: number, n: number) {
    if (this.map.unity)
      return this.pool.window(this.map.asset, Math.round(sourceFrame(this.map, start)), n);
    if (this.next !== start) {
      this.grain = undefined;
      this.tail = undefined;
    }
    const out = Array.from({ length: this.map.asset.channels }, () => new Float32Array(n));
    for (let i = 0; i < n; ) {
      if (!this.grain || this.offset === this.window.hop) await this.nextGrain(start + i);
      const count = Math.min(n - i, this.window.hop - this.offset);
      for (let c = 0; c < out.length; c++)
        out[c].set(this.grain![c].subarray(this.offset, this.offset + count), i);
      this.offset += count;
      i += count;
    }
    this.next = start + n;
    return out;
  }
}
// Share one WSOLA alignment decision across all microphones. Evaluating offsets on a
// take-relative grid makes a seek, a later punch-in and an isolated stem use the
// same grain as a continuous render. Small checkpoints bound random-access work.
class LinkedGrainPlan {
  readonly origin: number;
  private offsets = new Map<number, number>();
  constructor(
    readonly map: TakeMap,
    private pool: Sources,
    readonly window: GrainWindow,
  ) {
    this.origin = Math.round(map.points[0].x);
  }
  frame(index: number) {
    return this.origin + index * this.window.hop;
  }
  private remember(index: number, delta: number) {
    this.offsets.set(index, delta);
    if (this.offsets.size > 256) this.offsets.delete(this.offsets.keys().next().value!);
  }
  async delta(index: number) {
    const known = this.offsets.get(index);
    if (known !== undefined) return known;
    const checkpoint = index - (index % 32);
    let i = index;
    while (i > checkpoint && !this.offsets.has(i)) i--;
    let previous = this.offsets.get(i) ?? 0;
    this.remember(i, previous);
    const { hop, sweep } = this.window;
    const end = Math.round(this.map.points.at(-1)!.y);
    for (i++; i <= index; i++) {
      const last = Math.round(sourceFrame(this.map, this.frame(i - 1))) + previous + hop;
      const nominal = Math.round(sourceFrame(this.map, this.frame(i)));
      const tail = await this.pool.window(this.map.asset, last, hop);
      if (last + hop > end) for (const ch of tail) ch.fill(0, Math.max(0, end - last));
      const source = await this.pool.window(this.map.asset, nominal - sweep, 2 * sweep + hop);
      const low = Math.max(0, Math.ceil(this.map.points[0].y) - nominal + sweep);
      const high = Math.min(2 * sweep, end - 1 - nominal + sweep);
      previous = correlateGrain(source, tail, hop, sweep, low, high) - sweep;
      this.remember(i, previous);
    }
    return previous;
  }
}

class LinkedGrainStream {
  private last = -1;
  private head?: Float32Array[];
  private tail?: Float32Array[];
  constructor(
    private map: TakeMap,
    private pool: Sources,
    private plan: LinkedGrainPlan,
  ) {}
  private async samples(index: number, from: number, n: number) {
    const offset = await this.plan.delta(index);
    const start = Math.round(sourceFrame(this.map, this.plan.frame(index))) + offset + from;
    const source = await this.pool.window(this.map.asset, start, n);
    const remaining = Math.max(0, Math.round(this.map.points.at(-1)!.y) - start);
    if (remaining < n) for (const ch of source) ch.fill(0, remaining);
    return source;
  }
  private async grain(index: number) {
    const { hop, weights } = this.plan.window;
    const samples = await this.samples(index, 0, hop * 2);
    let tail = this.tail;
    if (index !== this.last + 1)
      tail = index > 0 ? await this.samples(index - 1, hop, hop) : undefined;
    this.head = samples.map((ch, c) => {
      const head = ch.subarray(0, hop);
      if (tail)
        for (let i = 0; i < hop; i++) head[i] = tail[c][i] + (head[i] - tail[c][i]) * weights[i];
      return head;
    });
    this.tail = samples.map((ch) => ch.subarray(hop));
    this.last = index;
  }
  async read(start: number, n: number) {
    const out = Array.from({ length: this.map.asset.channels }, () => new Float32Array(n));
    const hop = this.plan.window.hop;
    for (let i = 0; i < n; ) {
      const frame = start + i - this.plan.origin;
      const index = Math.max(0, Math.floor(frame / hop)),
        offset = Math.max(0, frame - index * hop);
      if (!this.head || index !== this.last) await this.grain(index);
      const count = Math.min(n - i, hop - offset);
      for (let c = 0; c < out.length; c++)
        out[c].set(this.head![c].subarray(offset, offset + count), i);
      i += count;
    }
    return out;
  }
}

type EnvelopeSpan = { start: number; gain?: ClipGainPoint[]; pan?: ClipPanPoint[] };
type LaneRegion = {
  envelopes?: EnvelopeSpan[];
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
  map: TakeMap;
  stream?: GrainStream | LinkedGrainStream;
};
type Lane = { id: string; gain: number; pan: number; balance: boolean; regions: LaneRegion[]; cursor: number };
export type TrackPCM = Record<string, Stereo>;

// Keep a continuous synthesis stream across adjacent sections of the same take.
// Seek once per block and follow both curves on the same warped source clock.
function regionEnvelopes(region: LaneRegion, first: number, count: number, rate: number) {
  const spans = region.envelopes;
  if (!spans) return;
  let gains: Float64Array | undefined, pans: Float64Array | undefined;
  const map = region.map.points;
  let marker = Math.max(0, Math.min(map.length - 2, preceding(map, first, (m) => m.x)));
  let span = Math.max(0, preceding(spans, first, (s) => s.start));
  for (let offset = 0; offset < count; span++) {
    const end = Math.min(count, (spans[span + 1]?.start ?? Infinity) - first);
    const { gain, pan } = spans[span];
    if (!gain?.length && !pan?.length) {
      offset = end;
      continue;
    }
    if (gain) gains ??= new Float64Array(count).fill(1);
    if (pan) pans ??= new Float64Array(count);
    let gainPoint: number | undefined, panPoint: number | undefined;
    for (; offset < end; offset++) {
      const frame = first + offset;
      while (marker < map.length - 2 && map[marker + 1].x <= frame) marker++;
      const a = map[marker], b = map[marker + 1];
      const phase = Math.max(0, Math.min(1, (frame - a.x) / (b.x - a.x)));
      const second = (region.map.curvedPosition ? region.map.curvedPosition(frame) : a.y + phase * (b.y - a.y)) / rate;
      if (gain) {
        gainPoint ??= preceding(gain, second, (p) => p.second);
        while (gainPoint + 1 < gain.length && gain[gainPoint + 1].second <= second) gainPoint++;
        gains![offset] = clipGainAt(gain, second, gainPoint);
      }
      if (pan) {
        panPoint ??= preceding(pan, second, (p) => p.second);
        while (panPoint + 1 < pan.length && pan[panPoint + 1].second <= second) panPoint++;
        pans![offset] = clipPanAt(pan, second, panPoint);
      }
    }
  }
  return { gains, pans };
}

type PanMatrix = { left: number; right: number; leftToRight: number; rightToLeft: number };
function setPanGains(mix: PanMatrix, pan: number, mono: boolean, balance: boolean) {
  mix.leftToRight = mix.rightToLeft = 0;
  if (balance || mono) {
    const angle = ((pan + 1) * Math.PI) / 4;
    const scale = balance ? Math.SQRT2 : 1;
    // Exact cardinal gains prevent leakage into silence and preserve centered stereo.
    mix.left = pan === 1 ? 0 : balance && pan === 0 ? 1 : scale * Math.cos(angle);
    mix.right = pan === -1 ? 0 : balance && pan === 0 ? 1 : scale * Math.sin(angle);
    return;
  }
  mix.left = mix.right = 1;
  if (pan === 0) return;
  const angle = ((pan < 0 ? pan + 1 : pan) * Math.PI) / 2;
  if (pan < 0) {
    mix.right = Math.sin(angle);
    mix.rightToLeft = Math.cos(angle);
  } else {
    mix.left = pan === 1 ? 0 : Math.cos(angle);
    mix.leftToRight = Math.sin(angle);
  }
}

export class TimelineMixer {
  private pool: Sources;
  private window: GrainWindow;
  private lanes: Lane[] = [];
  private last = -1;
  constructor(s: TimelineState, private rate: number, open: OpenPCM, trackId?: string) {
    if (trackId && !s.tracks.some((t) => t.id === trackId))
      throw Error('Choose an existing audio track.');
    this.pool = new Sources(rate, open);
    this.window = new GrainWindow(rate);
    const byId = new Map(s.assets.map((a) => [a.id, a]));
    const sharedPlans = new Map<string, LinkedGrainPlan>();
    const anySolo = s.tracks.some((t) => t.solo);
    const fade = Math.round(0.006 * rate);
    for (const track of s.tracks) {
      if (trackId ? track.id !== trackId : track.mute || (anySolo && !track.solo)) continue;
      if (!track.sections.length) continue;
      const group = groupForTrack(s, track.id);
      const maps = new Map<string, TakeMap>();
      const regions: LaneRegion[] = [];
      for (const r of track.sections) {
        let map = maps.get(r.takeId);
        if (!map) {
          const take = track.takes.find((t) => t.id === r.takeId);
          const asset = take && byId.get(take.assetId);
          if (!take || !asset) throw Error('Comp source is missing.');
          map = buildMap(s, take, asset, rate);
          if (group && !map.unity) {
            const pairing = resolvePass(s, group, track.id, take.id).members;
            const lead = pairing[0].take;
            if (lead && pairing.some((row, i) => i > 0 && row.take)) {
              const key = JSON.stringify([group.id, lead.id]);
              let plan = sharedPlans.get(key);
              if (!plan) {
                plan = new LinkedGrainPlan(
                  buildMap(s, lead, byId.get(lead.assetId)!, rate),
                  this.pool,
                  this.window,
                );
                sharedPlans.set(key, plan);
              }
              const points = plan.map.points;
              const offset = Math.round(points[0].y - map.points[0].y);
              if (
                points.length === map.points.length &&
                map.points.every(
                  (p, i) =>
                    Math.abs(points[i].x - p.x) < 1e-6 &&
                    Math.abs(points[i].y - p.y - offset) < 1e-6,
                )
              )
                map.shared = plan;
            }
          }
          maps.set(r.takeId, map);
        }
        const start = Math.round(beatToSeconds(r.startBeat, s.tempo) * rate),
          end = Math.round(beatToSeconds(r.endBeat, s.tempo) * rate);
        if (end <= start) continue;
        const prev = regions.at(-1);
        if (prev?.end === start && prev.map === map) {
          if (r.volumeEnvelope || r.panEnvelope || prev.envelopes) {
            (prev.envelopes ??= [{ start: prev.start }]).push({ start, gain: r.volumeEnvelope, pan: r.panEnvelope });
          }
          prev.end = end;
          continue;
        }
        regions.push({ start, end, fadeIn: fade, fadeOut: fade, map,
          envelopes: r.volumeEnvelope || r.panEnvelope ? [{ start, gain: r.volumeEnvelope, pan: r.panEnvelope }] : undefined,
        });
      }
      for (let i = 0; i < regions.length; i++) {
        const a = regions[i],
          b = regions[i + 1],
          length = a.end - a.start;
        a.fadeIn = Math.min(a.fadeIn, Math.floor(length / 2));
        a.fadeOut = Math.min(fade, Math.floor(length / 2));
        if (b && a.end === b.start && a.map.end > a.end) {
          const overlap = Math.min(a.fadeOut, a.map.end - a.end, Math.floor((b.end - b.start) / 2));
          a.end += overlap;
          a.fadeOut = overlap;
          b.fadeIn = overlap;
        }
      }
      this.lanes.push({
        id: track.id,
        gain: track.gain,
        pan: track.pan,
        balance: track.panLaw === 'constant-power-balance',
        regions,
        cursor: 0,
      });
    }
  }
  async read(start: number, count: number): Promise<Stereo> {
    return await this.readWindow(start, count, false) as Stereo;
  }
  /** Shared readers and linked warp plans render all channels on one worker.
   * Each track retains clip envelopes and pan; its fader follows the inserts. */
  async readTracks(start: number, count: number): Promise<TrackPCM> {
    return await this.readWindow(start, count, true) as TrackPCM;
  }
  private async readWindow(start: number, count: number, separate: boolean): Promise<Stereo | TrackPCM> {
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > 65536
    )
      throw Error('Invalid timeline render window.');
    const out = stereo(count);
    const tracks: TrackPCM = Object.create(null);
    // Tracks deliver float32 audio. Accumulate in double precision at this mix point:
    // rounding to float after every track can bury quiet signals and leave null residuals.
    const sum = this.lanes.length > 1 ? [new Float64Array(count), new Float64Array(count)] : out;
    for (const lane of this.lanes) {
      const target = separate ? (tracks[lane.id] = stereo(count)) : sum;
      if (start !== this.last) {
        for (const r of lane.regions) r.stream = undefined;
        let lo = 0,
          hi = lane.regions.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (lane.regions[mid].end <= start) lo = mid + 1;
          else hi = mid;
        }
        lane.cursor = lo;
      }
      while (lane.cursor < lane.regions.length && lane.regions[lane.cursor].end <= start) {
        lane.regions[lane.cursor].stream = undefined;
        lane.cursor++;
      }
      for (let k = lane.cursor; k < lane.regions.length; k++) {
        const r = lane.regions[k];
        if (r.start >= start + count) break;
        const first = Math.max(start, r.start),
          n = Math.min(start + count, r.end) - first;
        if (n <= 0) continue;
        const stream = (r.stream ??= r.map.shared
          ? new LinkedGrainStream(r.map, this.pool, r.map.shared)
          : new GrainStream(r.map, this.pool, this.window));
        const audio = await stream.read(first, n);
        // Completed micro-edits must not hold previous grains until the entire
        // requested window has finished. Only still-overlapping regions persist.
        if (first + n === r.end) r.stream = undefined;
        const mono = audio.length === 1;
        const mix: PanMatrix = { left: 1, right: 1, leftToRight: 0, rightToLeft: 0 };
        let currentPan = lane.pan;
        setPanGains(mix, currentPan, mono, lane.balance);
        const dst = first - start;
        const envelope = regionEnvelopes(r, first, n, this.rate);
        const gains = envelope?.gains, pans = envelope?.pans;
        for (let j = 0; j < n; j++) {
          if (pans) {
            const pan = Math.max(-1, Math.min(1, lane.pan + pans[j]));
            if (currentPan !== pan) {
              currentPan = pan;
              setPanGains(mix, pan, mono, lane.balance);
            }
          }
          const t = first + j;
          const enter = Math.max(0, Math.min(1, (t - r.start) / (r.fadeIn || 1)));
          const exit = Math.max(0, Math.min(1, (r.end - 1 - t) / (r.fadeOut || 1)));
          const edge = Math.min(enter, exit);
          const vol = (separate ? 1 : lane.gain) * (gains?.[j] ?? 1) * (edge === 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * edge));
          const l = audio[0][j],
            right = (audio[1] ?? audio[0])[j];
          target[0][dst + j] += Math.fround(
            vol * (l * mix.left + right * mix.rightToLeft),
          );
          target[1][dst + j] += Math.fround(
            vol * (right * mix.right + l * mix.leftToRight),
          );
        }
      }
    }
    if (!separate && sum !== out) {
      out[0].set(sum[0]);
      out[1].set(sum[1]);
    }
    this.last = start + count;
    return separate ? tracks : out;
  }
}
