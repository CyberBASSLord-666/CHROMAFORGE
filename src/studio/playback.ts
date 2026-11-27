import { prepareRecordedBank, recordedBankReady } from '../audio/recorded';
import type { WavPrecision } from '../audio/wav';
import { HardwareTimebase } from '../midi/outputTime';
import type { StudioMidiOutput } from '../midi/studioOutput';
import { scheduleMixLane } from './mixAutomation';
import {
  rulesForLayer,
  variedEvent,
  songCycle,
  phraseHasVariableNotes,
  type NoteRule,
} from '../loop/noteVariation';
import { RangeAudition } from './rangeAudition';
import { renderWindow, type RenderRange } from './renderRange';
import { SceneCapture } from './sceneCapture';
import { stepBeats } from './arrangementStep';
import type { ArrangementMidiClock, RemoteTransport } from '../midi/clock';
import { ReturnBus } from '../audio/returnBus';
import { crossfadeGain, directRoute, defaultRouting } from './routing';
import { sliceBounds } from './sampleSlices';
import { StudioStageFrames } from './stageFrames';
import { canContinue, clipEvents, phraseFingerprint } from './continuity';
import { linkedTimelineSeconds } from '../timeline/dsp';
import { queuePCM, RenderStream, TimelinePlayer } from '../timeline/render';
import { arrangementEndBeat, studioBarBeat, studioTempoMap } from './conductor';
import { ArrangementClock, arrangementSeconds } from './clock';
import { secondsToBeat, type TimelineState } from '../timeline/model';
import { BOUNCE_RATE, BounceCapture, bounceFrames, bounceModule } from './bounce';
import { drumHits, drumPeriod, PercussionKit } from './percussion';
import { masterDynamics, MixStem } from '../audio/stem';
import { newId, type PerformanceEvent } from '../model/types';
import {
  ASSET_BYTES,
  ASSET_LIMIT,
  ASSET_POOL_CHARS,
  emptyStudio,
  SAMPLE_TYPES,
  type StudioAsset,
  type StudioClip,
  type StudioState,
  type SampleClip,
  type StudioTrack,
} from './model';

interface StudioAudio {
  readonly now: number;
  readonly state: string;
  readonly mixContext: BaseAudioContext;
  readonly masterMixInput?: AudioNode;
  start(): Promise<void>;
  onPanic(fn: () => void): () => void;
  createMixStem(onError: (message: string) => void, destination?: AudioNode): MixStem;
}
export interface RenderOptions {
  /** Encoding for a post-limiter stereo mix. All isolated stems retain float headroom. */
  masterPrecision?: WavPrecision;
  /** A new Timeline take ends with its Studio arrangement and effects tail. */
  studioTrackOnlyLength?: boolean;
  groupId?: string;
  includeMutedPrints?: boolean;
  timelineTrackId?: string;
  trackId?: string;
  tailSeconds?: number;
  range?: RenderRange;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}
type Mode = 'scene' | 'arrangement' | 'stopped';
export interface PlaybackSnapshot {
  mode: Mode;
  sceneId: string | null;
  queuedSceneId: string | null;
  arrangementIndex: number;
  repetition: number;
  beat: number;
  bar: number;
  songBeat: number;
  currentBpm: number;
  songPosition: ReturnType<typeof studioBarBeat> | null;
  activeClips: Record<string, string>;
  meters: Record<string, number>;
  error: string | null;
}
const stopped = (): PlaybackSnapshot => ({
  mode: 'stopped',
  sceneId: null,
  queuedSceneId: null,
  arrangementIndex: -1,
  repetition: 0,
  beat: 0,
  bar: 0,
  songBeat: 0,
  currentBpm: 0,
  songPosition: null,
  activeClips: {},
  meters: {},
  error: null,
});
type Action =
  | { kind: 'scene'; sceneId: string }
  | { kind: 'clip'; sceneId: string; trackId: string };
type Item =
  | { beat: number; event: PerformanceEvent | 'forget'; source: string; rule?: NoteRule }
  | { beat: number; drum: number; level: number; timed: boolean }
  | { beat: number; asset: string; pad?: number; velocity?: number };
type Pattern = { length: number; items: Item[]; span: number };
type Slot = {
  trackId: string;
  sceneId: string;
  clip: StudioClip;
  start: number;
  token: number;
  arranged: boolean;
  fromArrangement: boolean;
  pattern: Pattern;
};
type Marker = {
  at: number;
  start: number;
  sceneId: string;
  mode: Mode;
  step: number;
  repeat: number;
  clips: Record<string, string>;
};
const EPS = 1e-7,
  AHEAD = 0.085;
const MAX_SAMPLE_SECONDS = 15,
  MAX_CACHE = 64 * 1024 * 1024;

function makePattern(
  clip: StudioClip,
  bars: number,
  maxBpm = 300,
  edge?: { arranged: boolean; linkedIn: boolean },
): Pattern {
  let length = bars * 4;
  const items: Item[] = [];
  if (clip.kind === 'synth') {
    length = clip.phrase.bars * 4;
    for (const layer of clip.phrase.layers) {
      const endings = new Map<string, number>();
      const events = edge?.linkedIn ? clipEvents(clip, true, false) : layer.events;
      const rules = rulesForLayer(layer);
      for (const row of events) {
        const { beat, event } = row;
        const source = JSON.stringify([layer.id, event.source]);
        items.push({ beat, event, source, rule: rules?.get(row) });
        endings.set(source, beat);
      }
      // A linked slot keeps channel pressure, pedal and actual voices alive until
      // assign() sees the next scene. A cut at a broken seam retires every source.
      if (!edge?.arranged)
        for (const [source, beat] of endings) items.push({ beat, event: 'forget', source });
    }
  } else if (clip.kind === 'drums') {
    length = drumPeriod(clip);
    const hits = drumHits(clip);
    for (const hit of hits) {
      const level = clip.hits ? hit.velocity / 127 : hit.note === 42 ? 0.84 : 1;
      items.push({ beat: hit.beat, drum: hit.note, level, timed: !!clip.hits });
    }
    if (clip.hits) {
      // Include the wrap when bounding the scheduler's largest look-ahead
      // window (85ms at the maximum Studio tempo).
      let first = 0;
      const beatAt = (i: number) =>
        hits[i % hits.length].beat + Math.floor(i / hits.length) * length;
      for (
        let last = 0;
        last < hits.length * (1 + Math.ceil((AHEAD * maxBpm) / 60 / length));
        last++
      ) {
        while (beatAt(last) - beatAt(first) > (AHEAD * maxBpm) / 60) first++;
        if (last - first + 1 > 64)
          throw Error(
            'More than 64 percussion hits are scheduled in one audio window. Thin the drum part before playback or rendering.',
          );
      }
    }
  } else if (clip.slices) {
    length = 4;
    clip.slices.steps.forEach((hit, step) => {
      if (hit)
        items.push({
          beat: step / 4,
          asset: clip.assetId,
          pad: hit.pad,
          velocity: hit.velocity / 127,
        });
    });
  } else items.push({ beat: 0, asset: clip.assetId });
  items.sort((a, b) => a.beat - b.beat);
  // Three adjacent loops can contribute at an identical wrapped boundary.
  // Reserve headroom in the worklet's bounded 8,192-event queue.
  if (clip.kind === 'synth') {
    let first = 0;
    for (let last = 0; last < items.length; last++) {
      while (items[last].beat - items[first].beat > (AHEAD * maxBpm) / 60) first++;
      if (last - first + 1 > 2048)
        throw Error(
          'This clip has too many simultaneous events. Thin dense controller data before playback or export.',
        );
    }
  }
  return { length, items, span: items.at(-1)?.beat ?? 0 };
}

function lowerBound(values: Item[], beat: number) {
  let low = 0,
    high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid].beat < beat) low = mid + 1;
    else high = mid;
  }
  return low;
}
const mimeByExtension: Record<string, string> = {
  wav: 'audio/wav',
  wave: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

function pcmDuration(bytes: ArrayBuffer) {
  const view = new DataView(bytes),
    id = (p: number) => view.getUint32(p, false);
  if (bytes.byteLength < 44 || id(0) !== 0x52494646 || id(8) !== 0x57415645) return undefined;
  let byteRate = 0,
    dataSize = 0;
  for (let pos = 12; pos + 8 <= bytes.byteLength; ) {
    const code = id(pos),
      len = view.getUint32(pos + 4, true),
      begin = pos + 8;
    if (begin + len > bytes.byteLength) throw Error('Truncated audio file.');
    if (code === 0x666d7420 && len >= 16) {
      const format = view.getUint16(begin, true),
        channels = view.getUint16(begin + 2, true);
      if (format !== 1 && format !== 3) return undefined;
      if (channels < 1 || channels > 2) throw Error('Choose a mono or stereo sample.');
      byteRate = view.getUint32(begin + 8, true);
    }
    if (code === 0x64617461) dataSize += len;
    pos = begin + len + (len % 2);
  }
  return byteRate ? dataSize / byteRate : undefined;
}
async function metadataDuration(bytes: ArrayBuffer, mime: string) {
  const pcm = pcmDuration(bytes);
  if (pcm !== undefined) return pcm;
  const url = URL.createObjectURL(new Blob([bytes], { type: mime })),
    element = new Audio();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<number>((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error('Could not read the sample duration. Try a PCM WAV file.')),
        4000,
      );
      element.onloadedmetadata = () => resolve(element.duration);
      element.onerror = () =>
        reject(Error('The browser could not read this sample. Try a PCM WAV file.'));
      element.preload = 'metadata';
      element.src = url;
    });
  } finally {
    clearTimeout(timer);
    element.onloadedmetadata = null;
    element.onerror = null;
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  }
}
async function decode(bytes: ArrayBuffer, mime: string) {
  const duration = await metadataDuration(bytes, mime);
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_SAMPLE_SECONDS)
    throw Error('Choose a mono or stereo sample up to 15 seconds long.');
  const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes);
  if (buffer.numberOfChannels > 2 || buffer.duration > MAX_SAMPLE_SECONDS + 0.001)
    throw Error('Sample exceeds the 15-second stereo limit.');
  return buffer;
}
const decodedBytes = (buffer: AudioBuffer) => buffer.length * buffer.numberOfChannels * 4;

export class StudioPlayback {
  private session: StudioState = emptyStudio();
  private tempo = 120;
  private originTime = 0;
  private originBeat = 0;
  private originSeconds = 0;
  private clock = new ArrangementClock([{ beat: 0, bpm: 120 }]);
  private arranged = false;
  private songEnd = Infinity;
  private checkBpm = 300;
  private configureClock(mode: Mode) {
    this.arranged = mode === 'arrangement';
    const map = this.arranged
      ? studioTempoMap(this.session, this.tempo)
      : [{ beat: 0, bpm: this.tempo }];
    this.clock = new ArrangementClock(map);
    this.checkBpm = map.reduce((peak, p) => Math.max(peak, p.bpm), 300);
    this.songEnd = this.arranged ? arrangementEndBeat(this.session) : Infinity;
  }
  private cursor = 0;
  private planned?: Marker;
  private phaseEnd = 0;
  private queuedAt = Infinity;
  private queued: Action[] = [];
  private history: Marker[] = [];
  private slots = new Map<string, Slot>();
  private stems = new Map<string, MixStem>();
  private patches = new Map<string, StudioTrack['patch']>();
  private kit?: PercussionKit;
  private kitContext?: BaseAudioContext;
  private cached = new Map<string, { data: string; buffer: AudioBuffer; reversed?: AudioBuffer }>();
  private timer?: ReturnType<typeof setInterval>;
  private tailTimer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private snapshot = stopped();
  private token = 0;
  private request = 0;
  private rendering = false;
  readonly rangeAudition = new RangeAudition(
    async () => {
      await this.engine.start();
      return this.engine.mixContext;
    },
    (range, signal, onProgress) =>
      this.renderArrangement({ range, signal, onProgress, tailSeconds: 0 }),
  );
  async auditionRange(range: RenderRange) {
    if (this.sceneCapture.active || (this.planned && this.planned.mode !== 'stopped'))
      throw Error('Finish capture and stop Studio before auditioning an export range.');
    const songSeconds = Math.max(
      arrangementSeconds(this.session, this.tempo),
      linkedTimelineSeconds(this.timeline),
    );
    const window = renderWindow(this.session, this.tempo, songSeconds, range);
    this.stop();
    await this.rangeAudition.play(range, window.endSeconds - window.startSeconds);
  }
  readonly sceneCapture = new SceneCapture();
  armSceneCapture() {
    if (this.snapshot.mode !== 'stopped' || this.preparingLinear)
      throw Error('Stop Studio before arming a scene capture.');
    if (!this.session.tracks.some((t) => Object.keys(t.clips).length))
      throw Error('Create a scene with a clip first.');
    this.rangeAudition.stop();
    this.sceneCapture.arm();
  }
  private timeline?: TimelineState;
  private linearPlayer?: TimelinePlayer;
  private preparingLinear?: TimelinePlayer;
  setTimeline(next: TimelineState) {
    if (this.timeline !== next) this.rangeAudition.stop();
    if (this.timeline !== next && (this.linearPlayer || this.preparingLinear)) this.stop();
    this.timeline = next;
  }
  private stage?: StudioStageFrames;
  private attachStage(track: string, stem: MixStem) {
    const stage = this.stage;
    stem.setStageFeed(
      stage
        ? {
            voices: (f) => stage.push(track, f),
            drum: (n, v, t, b) => stage.drum(track, n, v, t, b),
          }
        : undefined,
    );
  }
  watchStage() {
    const stage = new StudioStageFrames();
    this.stage = stage;
    if (this.planned) for (const [id, stem] of this.stems) this.attachStage(id, stem);
    return () => {
      if (this.stage !== stage) return;
      this.stage = undefined;
      for (const stem of this.stems.values()) stem.setStageFeed();
      stage.clear();
    };
  }
  stageVoices(at: number) {
    if (!this.stage || this.snapshot.mode === 'stopped') return [];
    const beat =
      this.snapshot.mode === 'arrangement' && this.session.automation?.length
        ? Math.max(0, Math.min(this.laneEnd(), this.beatAt(at)))
        : undefined;
    return this.stage.frame(at, this.session, beat);
  }
  private readonly hardwareTime = new HardwareTimebase();
  private unsubscribe: () => void;
  constructor(
    private engine: StudioAudio,
    private manualClock = false,
    private deviceClock?: ArrangementMidiClock,
    private hardware?: StudioMidiOutput,
  ) {
    this.unsubscribe = engine.onPanic(() => this.stop());
  }
  getSnapshot = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(value: PlaybackSnapshot) {
    this.snapshot = value;
    for (const f of this.listeners) f();
  }
  private beatAt(time: number) {
    return this.clock.beatAt(this.originSeconds + time - this.originTime);
  }
  private timeAt(beat: number) {
    return this.originTime + this.clock.secondsAt(beat) - this.originSeconds;
  }

  setTempo(value: number) {
    if (!Number.isFinite(value)) return;
    const bpm = Math.max(30, Math.min(300, value));
    if (bpm === this.tempo) return;
    this.rangeAudition.stop();
    this.tempo = bpm;
    if (this.arranged && this.session.conductor?.tempo.length) return;
    if (!this.planned) {
      this.clock = new ArrangementClock([{ beat: 0, bpm }]);
      return;
    }
    const at = this.timeAt(this.cursor);
    this.clock.constantFrom(this.cursor, bpm, this.beatAt(this.engine.now));
    this.sceneCapture.tempo(this.cursor, bpm);
    if (this.arranged && this.session.automation?.length) {
      this.automateMaster(this.cursor);
      for (const t of this.session.tracks) {
        const stem = this.stems.get(t.id);
        if (stem) this.mixStrip(stem, t, this.cursor);
      }
    }
    this.returns?.setTempo(bpm, at);
    for (const stem of this.stems.values()) stem.setTempo(bpm, at);
  }
  setSession(state: StudioState) {
    const previous = this.session,
      previousEnd = this.songEnd;
    this.hardware?.setTracks(
      state.tracks,
      state.routing?.groups.filter((g) => g.mute).map((g) => g.id),
    );
    if (state !== this.session) this.rangeAudition.stop();
    if (
      state !== this.session &&
      (this.sceneCapture.active ||
        (this.sceneCapture.getSnapshot().mode === 'review' &&
          (state.tracks !== this.session.tracks || state.scenes !== this.session.scenes)))
    )
      this.sceneCapture.discard('Studio changed. Arm again after editing the scene or mix.');
    if (
      (this.arranged || this.preparingLinear) &&
      this.session.conductor !== state.conductor &&
      JSON.stringify(this.session.conductor) !== JSON.stringify(state.conductor)
    )
      this.stop();
    if (this.arranged && this.session.automation !== state.automation) this.stop();
    if (this.planned?.mode === 'arrangement') {
      const end = arrangementEndBeat(state);
      if (end < this.cursor - EPS) this.stop();
      else if (end !== this.songEnd) {
        this.songEnd = end;
        this.phaseEnd = Math.min(this.phaseEnd, end);
      }
    }
    const routingChanged = this.session.routing !== state.routing;
    this.session = state;
    if (routingChanged && this.returns)
      this.returns.configure(
        state.routing ?? defaultRouting,
        false,
        this.clock.bpmAt(Math.max(0, this.beatAt(this.engine.now))),
      );
    this.linearPlayer?.setLevel(this.automationOutput ? 1 : (state.masterGain ?? 1));
    for (const [id, entry] of this.cached)
      if (!state.assets.some((a) => a.id === id && a.data === entry.data)) this.cached.delete(id);
    const mixBeat = Math.max(this.originBeat, this.beatAt(this.engine.now));
    const automated = this.arranged && !!state.automation?.length;
    const endChanged = previousEnd !== this.songEnd;
    const firstMaster = state.automation?.find((l) => l.target === 'masterGain')?.points[0];
    if (
      this.automationOutput &&
      (endChanged ||
        (previous.masterGain !== state.masterGain && (!firstMaster || mixBeat < firstMaster.beat)))
    )
      this.automateMaster(mixBeat);
    const sharedMixChanged =
      endChanged ||
      (!this.automationOutput && previous.masterGain !== state.masterGain) ||
      previous.routing?.crossfader !== state.routing?.crossfader ||
      previous.tracks.some((t) => t.solo) !== state.tracks.some((t) => t.solo);
    for (const [id, stem] of this.stems) {
      const track = state.tracks.find((t) => t.id === id);
      if (!track) {
        stem.dispose();
        this.stems.delete(id);
        this.stage?.remove(id);
        this.patches.delete(id);
        this.slots.delete(id);
        continue;
      }
      this.routeStem(stem, track);
      // Rebuilding every future envelope while one unrelated fader is dragged
      // can unnecessarily enqueue thousands of Web Audio parameter events.
      if (!automated || sharedMixChanged || previous.tracks.find((t) => t.id === id) !== track)
        this.mixStrip(stem, track, mixBeat);
      if (track.kind === 'synth' && this.patches.get(id) !== track.patch) {
        const bank = track.patch.recordedBank;
        this.patches.set(id, track.patch);
        if (!bank || recordedBankReady(this.engine.mixContext, bank)) stem.setPatch(track.patch);
        else {
          // Install once per context. An older download cannot replace a newer
          // selection, resurrect a stopped strip, or stop an unrelated song.
          const current = () => this.stems.get(id) === stem && this.patches.get(id) === track.patch;
          void prepareRecordedBank(this.engine.mixContext, bank)
            .then(() => {
              if (current()) stem.setPatch(track.patch);
            })
            .catch((error) => {
              if (current())
                this.fail(
                  error instanceof Error ? error.message : 'The recordings could not be loaded.',
                );
            });
        }
      }
    }
    if (
      this.planned &&
      (!state.scenes.some((s) => s.id === this.planned!.sceneId) || !state.tracks.length)
    )
      this.stop();
  }
  private async getAsset(asset: StudioAsset) {
    const old = this.cached.get(asset.id);
    if (old?.data === asset.data) return old.buffer;
    let binary: string;
    try {
      binary = atob(asset.data);
    } catch {
      throw Error('Invalid audio asset ' + asset.name);
    }
    if (binary.length > ASSET_BYTES) throw Error('Audio sample exceeds 2 MiB.');
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer;
    const buffer = await decode(bytes, asset.mime);
    let total = decodedBytes(buffer);
    for (const [id, entry] of this.cached)
      if (id !== asset.id) total += decodedBytes(entry.buffer) * (entry.reversed ? 2 : 1);
    if (total > MAX_CACHE)
      throw Error('Decoded Studio audio exceeds the 64 MiB limit. Use shorter samples.');
    this.cached.set(asset.id, { data: asset.data, buffer });
    return buffer;
  }
  private sourceBuffer(id: string, reverse = false) {
    const entry = this.cached.get(id);
    if (!entry) throw Error('Sample changed during playback. Launch the clip again to load it.');
    if (!reverse) return entry.buffer;
    if (!entry.reversed) {
      let total = decodedBytes(entry.buffer);
      for (const item of this.cached.values())
        total += decodedBytes(item.buffer) * (item.reversed ? 2 : 1);
      if (total > MAX_CACHE)
        throw Error('The reversed samples would exceed the 64 MiB decode budget.');
      const src = entry.buffer,
        output = new AudioBuffer({
          numberOfChannels: src.numberOfChannels,
          length: src.length,
          sampleRate: src.sampleRate,
        });
      for (let c = 0; c < src.numberOfChannels; c++) {
        const from = src.getChannelData(c),
          to = output.getChannelData(c);
        for (let i = 0; i < from.length; i++) to[i] = from[from.length - 1 - i];
      }
      entry.reversed = output;
    }
    return entry.reversed;
  }
  private auditionStem?: MixStem;
  private auditionEpoch = 0;
  stopSampleAudition() {
    this.auditionEpoch++;
    this.auditionStem?.dispose();
    this.auditionStem = undefined;
  }
  async prepareSamplePads(asset: StudioAsset) {
    await this.engine.start();
    await this.getAsset(asset);
  }
  async auditionSamplePad(
    trackId: string,
    clip: SampleClip,
    asset: StudioAsset,
    pad: number,
    velocity: number,
    hardware = false,
  ) {
    const epoch = this.auditionEpoch;
    if (this.engine.state !== 'running') {
      if (hardware) throw Error('Resume audio in the top bar before playing MIDI slice pads.');
      await this.engine.start();
    }
    if (epoch !== this.auditionEpoch) return;
    await this.getAsset(asset);
    if (
      epoch !== this.auditionEpoch ||
      !clip.slices ||
      !Number.isInteger(pad) ||
      pad < 0 ||
      pad >= clip.slices.starts.length
    )
      return;
    const track = this.session.tracks.find((t) => t.id === trackId);
    if (!track || !this.session.assets.some((a) => a.id === asset.id && a.data === asset.data))
      return;
    const stem = (this.auditionStem ??= this.engine.createMixStem((message) => {
      this.stopSampleAudition();
      this.fail(message);
    }));
    const solo = this.session.tracks.some((t) => t.solo);
    this.routeStem(stem, track);
    stem.mix(
      track.mute || (solo && !track.solo)
        ? 0
        : track.gain *
            crossfadeGain(track.route, this.session.routing) *
            (this.session.masterGain ?? 1),
      track.pan,
      undefined,
      track.devices,
    );
    const buffer = this.sourceBuffer(asset.id, clip.reverse);
    const [lo, hi] = sliceBounds(clip, clip.slices, pad);
    stem.sample(
      buffer,
      this.engine.now,
      (clip.gain ?? 1) * velocity,
      Infinity,
      (clip.reverse ? 1 - hi : lo) * buffer.duration,
      (hi - lo) * buffer.duration,
      2 ** ((clip.transpose ?? 0) / 12),
    );
  }
  async samplePeaks(asset: StudioAsset, bins = 96) {
    const buffer = await this.getAsset(asset),
      count = Math.max(1, Math.min(512, Math.round(bins) || 96));
    const peaks = Array<number>(count).fill(0);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const channel = buffer.getChannelData(c);
      for (let i = 0; i < count; i++) {
        const end = Math.min(
          channel.length,
          Math.max(1, Math.ceil(((i + 1) * channel.length) / count)),
        );
        for (let j = Math.floor((i * channel.length) / count); j < end; j++)
          peaks[i] = Math.max(peaks[i], Math.abs(channel[j]));
      }
    }
    return { peaks, duration: buffer.duration };
  }
  async importSample(file: File): Promise<StudioAsset> {
    if (!file.size || file.size > ASSET_BYTES) throw Error('Choose an audio file up to 2 MiB.');
    if (
      this.session.assets.length >= ASSET_LIMIT ||
      this.session.assets.reduce((n, a) => n + a.data.length, 0) + Math.ceil(file.size / 3) * 4 >
        ASSET_POOL_CHARS
    )
      throw Error(
        'The project sample pool is full. Remove an unused sample or use a smaller file.',
      );
    const provided = file.type.split(';')[0].toLowerCase();
    const mime = (SAMPLE_TYPES as readonly string[]).includes(provided)
      ? provided
      : mimeByExtension[file.name.split('.').at(-1)?.toLowerCase() ?? ''];
    if (!mime) throw Error('Choose a WAV, FLAC, MP3, Ogg, AAC, M4A, or WebM audio file.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    const asset = {
      id: newId(),
      name: file.name.slice(0, 180) || 'Sample',
      mime,
      data: btoa(binary),
    };
    await this.getAsset(asset);
    return asset;
  }
  private async ready(scenes: string[], onlyTrack?: string) {
    await this.engine.start();
    const needed = new Set<string>();
    const recorded = new Set<string>();
    const drumNotes = new Set<number>();
    for (const t of this.session.tracks)
      if (!onlyTrack || t.id === onlyTrack)
        for (const id of scenes) {
          const c = t.clips[id];
          if (c?.kind === 'synth' && t.patch.recordedBank) recorded.add(t.patch.recordedBank);
          if (c?.kind === 'sample') needed.add(c.assetId);
          if (c?.kind === 'drums' && c.hits) for (const hit of c.hits) drumNotes.add(hit.note);
        }
    if (recorded.size)
      await Promise.all([...recorded].map((id) => prepareRecordedBank(this.engine.mixContext, id)));
    if (drumNotes.size) {
      const bank = this.drumBank();
      for (const note of drumNotes) bank.sample(note);
    }
    for (const id of needed) {
      const a = this.session.assets.find((x) => x.id === id);
      if (!a) throw Error('A clip refers to an unavailable sample.');
      await this.getAsset(a);
    }
  }
  private drumBank() {
    const ctx = this.engine.mixContext;
    if (!this.kit || this.kitContext !== ctx) {
      this.kit = new PercussionKit(ctx);
      this.kitContext = ctx;
    }
    return this.kit;
  }
  private automationOutput?: GainNode;
  private automationLimit?: number;
  private laneEnd() {
    return (
      this.automationLimit ??
      Math.max(this.songEnd, this.clock.beatAt(linkedTimelineSeconds(this.timeline)))
    );
  }
  private automateMaster(beat: number) {
    const lane = this.arranged && this.session.automation?.find((l) => l.target === 'masterGain');
    if (lane && !this.automationOutput) {
      const dest = this.engine.masterMixInput;
      if (!dest) throw Error('The Studio master output is unavailable.');
      this.automationOutput = this.engine.mixContext.createGain();
      this.automationOutput.connect(dest);
    }
    if (!this.automationOutput) return;
    const param = this.automationOutput.gain,
      base = this.session.masterGain ?? 1;
    if (lane)
      scheduleMixLane(param, lane, base, beat, this.laneEnd(), this.clock, (b) => this.timeAt(b));
    else {
      const at = this.timeAt(beat);
      param.cancelAndHoldAtTime(at);
      param.setTargetAtTime(base, at, 0.005);
    }
  }
  private mixStrip(stem: MixStem, track: StudioTrack, beat: number) {
    const lanes = this.arranged ? this.session.automation : undefined;
    const gain = lanes?.find((l) => l.trackId === track.id && l.target === 'gain');
    const pan = lanes?.find((l) => l.trackId === track.id && l.target === 'pan');
    const cross = track.route?.side && lanes?.find((l) => l.target === 'crossfader');
    const silent = track.mute || (!track.solo && this.session.tracks.some((t) => t.solo));
    const scale = silent
      ? 0
      : (this.automationOutput ? 1 : (this.session.masterGain ?? 1)) *
        (cross ? 1 : crossfadeGain(track.route, this.session.routing));
    const at = this.timeAt(beat);
    stem.mix(
      track.gain * scale,
      track.pan,
      this.session.automation?.length ? at : undefined,
      track.devices,
    );
    if (!gain && !pan && !cross) return;
    const params = stem.mixAutomation(cross ? track.route?.side : undefined),
      end = this.laneEnd();
    const time = (b: number) => this.timeAt(b);
    if (gain) scheduleMixLane(params.gain, gain, track.gain, beat, end, this.clock, time, scale);
    if (pan) scheduleMixLane(params.pan, pan, track.pan, beat, end, this.clock, time);
    if (cross && params.cross)
      scheduleMixLane(
        params.cross,
        cross,
        this.session.routing?.crossfader ?? 0.5,
        beat,
        end,
        this.clock,
        time,
      );
  }
  private returns?: ReturnBus;
  private detectorOnly?: string;
  private routeStem(stem: MixStem, track: StudioTrack) {
    if (
      !this.returns &&
      track.route &&
      (track.route.group || track.route.echo || track.route.room)
    ) {
      const destination = this.automationOutput ?? this.engine.masterMixInput;
      if (!destination) return;
      this.returns = new ReturnBus(this.engine.mixContext, destination, this.detectorOnly);
      this.returns.configure(this.session.routing ?? defaultRouting, true);
      this.returns.setTempo(this.clock.bpmAt(Math.max(0, this.cursor)), this.engine.now, true);
    }
    this.returns && stem.setRouting(this.returns, track.route ?? directRoute);
  }
  private strip(track: StudioTrack, at: number) {
    let stem = this.stems.get(track.id);
    if (stem) return stem;
    stem = this.engine.createMixStem((msg) => this.fail(msg), this.automationOutput);
    this.stems.set(track.id, stem);
    this.routeStem(stem, track);
    if (this.stage) this.attachStage(track.id, stem);
    stem.setTempo(this.clock.bpmAt(at));
    this.mixStrip(stem, track, at);
    if (track.kind === 'synth') {
      stem.setPatch(track.patch);
      this.patches.set(track.id, track.patch);
    }
    return stem;
  }
  private fail(message: string) {
    this.stop();
    this.publish({ ...stopped(), error: message });
  }
  private scene(id: string) {
    const scene = this.session.scenes.find((s) => s.id === id);
    if (!scene) throw Error('Choose an existing scene.');
    return scene;
  }
  async launchScene(id: string) {
    this.scene(id);
    if (!this.session.tracks.some((t) => t.clips[id]))
      throw Error('Add a clip to this scene first.');
    await this.launch({ kind: 'scene', sceneId: id });
  }
  async launchClip(trackId: string, id: string) {
    if (this.sceneCapture.active) throw Error('Launch a whole scene while scene capture is armed.');
    this.scene(id);
    if (!this.session.tracks.find((t) => t.id === trackId)?.clips[id])
      throw Error('Choose a populated clip.');
    await this.launch({ kind: 'clip', trackId, sceneId: id });
  }
  private async launch(action: Action) {
    const req = this.request;
    await this.ready([action.sceneId], action.kind === 'clip' ? action.trackId : undefined);
    if (req !== this.request) return;
    if (!this.timer || !this.planned || this.planned.mode === 'stopped') {
      this.begin(action.sceneId, 'scene', action.kind === 'clip' ? action.trackId : undefined);
      return;
    }
    const next = 4 * Math.max(1, Math.ceil((this.beatAt(this.engine.now) + EPS) / 4));
    if (next < this.cursor - EPS) {
      this.command(action, next);
      this.scheduleWindow(next, this.cursor, action.kind === 'clip' ? action.trackId : undefined);
    } else {
      this.queuedAt = next;
      if (action.kind === 'scene') this.queued = [];
      else
        this.queued = this.queued.filter((a) => a.kind !== 'clip' || a.trackId !== action.trackId);
      this.queued.push(action);
    }
    this.refresh();
  }
  async receiveMidiTransport(command: RemoteTransport) {
    if (command.kind === 'stop') {
      this.stop();
      return;
    }
    if (this.engine.state !== 'running') {
      throw Error('Start audio before enabling remote transport.');
    }
    if (command.kind === 'start') {
      await this.playArrangement();
      return;
    }
    let beat = 0;
    const index = this.session.arrangement.findIndex((step) => {
      if (Math.abs(beat - command.beat) < EPS) return true;
      beat += stepBeats(step, this.scene(step.sceneId).bars) * step.repeats;
      return false;
    });
    if (index < 0) {
      throw Error(
        'Incoming Continue is at beat ' +
          Number(command.beat.toFixed(3)) +
          '. Set Song Position to a Studio arrangement section start.',
      );
    }
    await this.playArrangement(index);
  }
  async playArrangement(startStep = 0) {
    if (this.sceneCapture.active)
      throw Error('Finish or cancel scene capture before playing the arrangement.');
    if (!Number.isInteger(startStep) || startStep < 0)
      throw Error('Choose a section in the arrangement.');
    const first = this.session.arrangement[startStep];
    if (!first) throw Error('Add or select a scene in the arrangement.');
    const req = ++this.request;
    await this.ready([...new Set(this.session.arrangement.slice(startStep).map((s) => s.sceneId))]);
    if (req !== this.request) return;
    if (this.session.arrangement[startStep] !== first)
      throw Error('The arrangement changed. Choose a section again.');
    const startBeat = this.session.arrangement
      .slice(0, startStep)
      .reduce(
        (beats, step) => beats + stepBeats(step, this.scene(step.sceneId).bars) * step.repeats,
        0,
      );
    if (startBeat >= arrangementEndBeat(this.session))
      throw Error('This section is beyond the song end.');
    const elapsed = new ArrangementClock(studioTempoMap(this.session, this.tempo)).secondsAt(
      startBeat,
    );
    if (!this.timeline || elapsed >= linkedTimelineSeconds(this.timeline)) {
      this.begin(first.sceneId, 'arrangement', undefined, 0.04, startBeat, startStep);
      return;
    }
    if (!this.engine.masterMixInput) throw Error('The master audio output is unavailable.');
    this.preparingLinear?.dispose();
    const linear = new TimelinePlayer(
      this.engine as StudioAudio & { readonly masterMixInput: AudioNode },
    );
    this.preparingLinear = linear;
    try {
      await linear.prepare(this.timeline, secondsToBeat(elapsed, this.timeline.tempo));
      if (req !== this.request) return;
      this.preparingLinear = undefined;
      this.begin(first.sceneId, 'arrangement', undefined, 0.12, startBeat, startStep);
      this.linearPlayer = linear;
      linear.setLevel(this.automationOutput ? 1 : (this.session.masterGain ?? 1));
      linear.startPrepared(this.originTime, this.automationOutput);
    } catch (error) {
      if (this.linearPlayer === linear)
        this.fail(error instanceof Error ? error.message : 'Timeline playback failed.');
      throw error;
    } finally {
      if (this.preparingLinear === linear) this.preparingLinear = undefined;
      if (this.linearPlayer !== linear) linear.dispose();
    }
  }
  private begin(
    sceneId: string,
    mode: Mode,
    onlyTrack?: string,
    lead = 0.04,
    startBeat = 0,
    startStep = 0,
  ) {
    this.stop(false);
    this.configureClock(mode);
    this.originBeat = startBeat;
    this.originTime = this.engine.now + (this.manualClock ? 0 : lead);
    this.cursor = startBeat;
    this.originSeconds = this.clock.secondsAt(this.originBeat);
    try {
      if (mode === 'arrangement') this.automateMaster(startBeat);
      if (mode === 'arrangement') {
        this.deviceClock?.begin();
        this.hardwareTime.reset();
        this.hardware?.begin();
      }
      this.enter(sceneId, mode, startBeat, mode === 'arrangement' ? startStep : -1, 1, onlyTrack);
      if (!this.manualClock) this.timer = setInterval(() => this.tick(), 20);
      this.tick();
      if (this.snapshot.error) throw Error(this.snapshot.error);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Studio playback failed.');
      throw error;
    }
  }
  private assign(
    track: StudioTrack,
    sceneId: string,
    at: number,
    allowContinue = false,
    arrangement = false,
    fromArrangement = false,
  ) {
    const clip = track.clips[sceneId],
      old = this.slots.get(track.id);
    const arranged = !!(
      arrangement &&
      clip?.kind === 'synth' &&
      clip.continuity &&
      !phraseHasVariableNotes(clip.phrase) &&
      clip.phrase.bars === this.scene(sceneId).bars &&
      clip.continuity.fingerprint === phraseFingerprint(clip.phrase)
    );
    const linkedIn = !!(
      arranged &&
      old?.arranged &&
      canContinue(old.clip, clip, at - old.start) &&
      canContinue(track.clips[old.sceneId], clip, at - old.start)
    );
    if (
      allowContinue &&
      !arranged &&
      clip &&
      old?.sceneId === sceneId &&
      old.fromArrangement === fromArrangement &&
      old.clip === clip &&
      Math.abs(
        (at - old.start) / old.pattern.length - Math.round((at - old.start) / old.pattern.length),
      ) < EPS
    )
      return;
    if (old && !linkedIn) {
      this.stems.get(track.id)?.cut(this.timeAt(at));
      if (old.fromArrangement && this.hardware)
        this.hardware.cutAt(
          track.id,
          this.hardwareTime.at(this.engine.mixContext, this.timeAt(at)),
        );
    }
    this.slots.delete(track.id);
    if (!clip) return;
    const stem = this.strip(track, at);
    if (old && !linkedIn && clip.kind === 'synth') stem.setPatch(track.patch, this.timeAt(at));
    if (clip.kind === 'drums') this.drumBank();
    this.slots.set(track.id, {
      trackId: track.id,
      sceneId,
      clip,
      token: linkedIn ? old!.token : ++this.token,
      arranged,
      fromArrangement,
      start: at,
      pattern: makePattern(clip, this.scene(sceneId).bars, this.checkBpm, { arranged, linkedIn }),
    });
  }
  private mark(at: number) {
    if (!this.planned) return;
    this.planned = {
      ...this.planned,
      at,
      clips: Object.fromEntries([...this.slots].map(([id, s]) => [id, s.sceneId])),
    };
    this.history = this.history.filter((m) => m.at < at - EPS);
    this.history.push(this.planned);
  }
  private enter(
    sceneId: string,
    mode: Mode,
    at: number,
    step: number,
    repeat: number,
    onlyTrack?: string,
    continueSame = false,
  ) {
    const scene = this.scene(sceneId);
    const section = mode === 'arrangement' ? this.session.arrangement[step] : undefined;
    const keepSlot = continueSame && !(repeat === 1 && section?.launch === 'restart');
    for (const t of this.session.tracks)
      if (!onlyTrack || t.id === onlyTrack)
        this.assign(
          t,
          sceneId,
          at,
          keepSlot,
          mode === 'arrangement' && !section?.launch,
          mode === 'arrangement',
        );
    this.planned = { sceneId, at, start: at, mode, step, repeat, clips: {} };
    this.phaseEnd = Math.min(
      at + (section ? stepBeats(section, scene.bars) : scene.bars * 4),
      this.songEnd,
    );
    if (mode === 'scene' && !onlyTrack)
      this.sceneCapture.launched(sceneId, at, this.clock.bpmAt(at));
    this.mark(at);
  }
  private command(action: Action, beat: number) {
    if (action.kind === 'scene') {
      if (this.arranged) {
        const at = this.timeAt(beat);
        if (this.deviceClock) this.deviceClock.finish(this.hardwareTime.at(this.engine.mixContext, at));
        if (this.hardware) this.hardware.finish(this.hardwareTime.at(this.engine.mixContext, at));
        // A launch can replace a bar already in look-ahead. Supersede any old
        // conductor changes queued after the launch on the same audio frame.
        this.clock.changes(beat, this.cursor + EPS, (p) => {
          this.returns?.setTempo(this.tempo, this.timeAt(p.beat));
          for (const stem of this.stems.values()) stem.setTempo(this.tempo, this.timeAt(p.beat));
        });
        this.clock.constantFrom(beat, this.tempo, this.beatAt(this.engine.now));
        this.songEnd = Infinity;
        this.arranged = false;
        if (this.session.automation?.length) {
          this.automateMaster(beat);
          for (const t of this.session.tracks) {
            const stem = this.stems.get(t.id);
            if (stem) this.mixStrip(stem, t, beat);
          }
        }
        this.checkBpm = 300;
        this.returns?.setTempo(this.tempo, at);
        for (const stem of this.stems.values()) stem.setTempo(this.tempo, at);
      }
      this.linearPlayer?.dispose(this.timeAt(beat));
      this.linearPlayer = undefined;
      this.enter(action.sceneId, 'scene', beat, -1, 1);
    } else {
      const track = this.session.tracks.find((t) => t.id === action.trackId);
      if (!track || !track.clips[action.sceneId]) return;
      this.assign(track, action.sceneId, beat);
      this.mark(beat);
    }
  }
  private boundary(beat: number) {
    const p = this.planned!;
    if (beat >= this.phaseEnd - EPS) {
      if (p.mode === 'arrangement') {
        const current = this.session.arrangement[p.step];
        const again = current?.sceneId === p.sceneId && p.repeat < current.repeats;
        const idx = again ? p.step : p.step + 1,
          step = this.session.arrangement[idx];
        if (step && beat < this.songEnd - EPS)
          this.enter(
            step.sceneId,
            'arrangement',
            beat,
            idx,
            again ? p.repeat + 1 : 1,
            undefined,
            step.sceneId === p.sceneId,
          );
        else {
          // A recorded Stop retires the playing voices at the captured instant.
          for (const stem of this.stems.values()) stem.cut(this.timeAt(beat), !current?.launch);
          if (this.deviceClock) {
            this.deviceClock.finish(this.hardwareTime.at(this.engine.mixContext, this.timeAt(beat)));
          }
          if (this.hardware)
            this.hardware.finish(this.hardwareTime.at(this.engine.mixContext, this.timeAt(beat)));
          this.planned = { ...p, mode: 'stopped' };
          this.mark(beat);
          this.phaseEnd = Infinity;
        }
      } else {
        // Independently launched slots keep playing their chosen cells. Refresh
        // edited patterns on the downbeat without resetting unaffected tracks.
        for (const t of this.session.tracks) {
          const slot = this.slots.get(t.id);
          if (slot) this.assign(t, slot.sceneId, beat, true);
        }
        this.planned = { ...p, start: beat, repeat: p.repeat + 1 };
        this.phaseEnd = beat + this.scene(p.sceneId).bars * 4;
        this.mark(beat);
      }
    }
    if (beat >= this.queuedAt - EPS) {
      for (const a of this.queued) this.command(a, beat);
      this.queued = [];
      this.queuedAt = Infinity;
    }
  }
  private scheduleWindow(from: number, to: number, onlyTrack?: string) {
    if (to <= from || this.planned?.mode === 'stopped') return;
    if (this.deviceClock && this.arranged && !onlyTrack) {
      this.deviceClock.window(from, to, (beat) =>
        this.hardwareTime.at(this.engine.mixContext, this.timeAt(beat)),
      );
    }
    if (this.arranged && !onlyTrack)
      this.clock.changes(from, to, (mark) => {
        const at = this.timeAt(mark.beat);
        this.returns?.setTempo(mark.bpm, at);
        for (const stem of this.stems.values()) stem.setTempo(mark.bpm, at);
      });
    for (const slot of this.slots.values()) {
      if (onlyTrack && onlyTrack !== slot.trackId) continue;
      const stem = this.stems.get(slot.trackId)!;
      const { length, span, items } = slot.pattern;
      const first = Math.max(0, Math.ceil((from - slot.start - span - EPS) / length));
      const last = Math.max(0, Math.floor((to - slot.start) / length));
      for (let cycle = first; cycle <= last; cycle++) {
        const start = slot.start + cycle * length;
        for (
          let i = lowerBound(items, from - start - EPS);
          i < items.length && start + items[i].beat < to - EPS;
          i++
        ) {
          const item = items[i],
            time = this.timeAt(start + item.beat);
          if ('event' in item) {
            const source = slot.token + '/' + cycle + '/' + item.source;
            if (item.event === 'forget') {
              stem.forget(source, time);
              if (slot.fromArrangement && this.hardware)
                this.hardware.event(
                  slot.trackId,
                  { type: 'forget', source },
                  this.hardwareTime.at(this.engine.mixContext, time),
                );
            } else {
              const event = variedEvent(item.event, item.rule, songCycle(start, length));
              if (!event) continue;
              const routed = { ...event, source };
              stem.event(routed, time);
              if (slot.fromArrangement && this.hardware)
                this.hardware.event(
                  slot.trackId,
                  routed,
                  this.hardwareTime.at(this.engine.mixContext, time),
                );
            }
          } else if ('drum' in item)
            stem.percussion(
              this.kit!.sample(item.drum),
              time,
              item.level,
              item.timed ? item.drum : undefined,
              item.drum,
            );
          else {
            const clip = slot.clip;
            if (clip.kind !== 'sample') continue;
            const buffer = this.sourceBuffer(item.asset, clip.reverse);
            const [lo, hi] =
              clip.slices && item.pad !== undefined
                ? sliceBounds(clip, clip.slices, item.pad)
                : [clip.trimStart ?? 0, clip.trimEnd ?? 1];
            const speed = 2 ** ((clip.transpose ?? 0) / 12);
            stem.sample(
              buffer,
              time,
              (clip.gain ?? 1) * (item.velocity ?? 1),
              this.timeAt(start + length) - time,
              (clip.reverse ? 1 - hi : lo) * buffer.duration,
              (hi - lo) * buffer.duration,
              speed,
            );
          }
        }
      }
    }
  }
  private tick() {
    try {
      if (this.engine.state !== 'running') {
        this.stop();
        return;
      }
      const now = Math.max(this.originBeat, this.beatAt(this.engine.now));
      const horizon = this.engine.now + AHEAD;
      let end = this.beatAt(horizon);
      const linearState = this.linearPlayer?.getSnapshot();
      if (linearState?.error) throw Error(linearState.error);
      if (this.planned?.mode !== 'stopped' && this.engine.now - this.timeAt(this.cursor) > 0.45) {
        this.fail('Studio playback was interrupted. Press Play to restart on a downbeat.');
        return;
      }
      while (this.cursor < end - EPS && this.planned?.mode !== 'stopped') {
        const next = Math.min(end, this.phaseEnd, this.queuedAt);
        this.scheduleWindow(this.cursor, next);
        this.cursor = next;
        if (next >= this.phaseEnd - EPS || next >= this.queuedAt - EPS) {
          this.boundary(next);
          end = this.beatAt(horizon);
        }
      }
      this.refresh();
      if (this.planned?.mode === 'stopped' && now >= this.planned.at - EPS) {
        if (linearState?.state === 'playing') return;
        this.linearPlayer?.dispose();
        this.linearPlayer = undefined;
        clearInterval(this.timer);
        this.timer = undefined;
        this.history = [];
        this.slots.clear();
        this.planned = undefined;
        if (this.stage) {
          this.stage.clear();
          for (const stem of this.stems.values()) stem.setStageFeed();
        }
        this.publish(stopped());
        if (!this.manualClock) this.tailTimer = setTimeout(() => this.releaseStrips(), 14000);
      }
    } catch (e) {
      this.fail(e instanceof Error ? e.message : 'Studio playback failed.');
    }
  }
  private refresh() {
    const now = Math.max(this.originBeat, this.beatAt(this.engine.now));
    while (this.history.length > 1 && this.history[1].at <= now + EPS) this.history.shift();
    const active = this.history[0];
    if (!active) return;
    const beat = Math.max(0, now - active.start);
    const songBeat = Math.min(this.songEnd, now);
    const songPosition =
      active.mode !== 'scene' && this.session.conductor
        ? studioBarBeat(this.session, songBeat)
        : null;
    this.publish({
      mode:
        active.mode === 'stopped' && this.linearPlayer?.getSnapshot().state === 'playing'
          ? 'arrangement'
          : active.mode,
      sceneId: active.sceneId,
      queuedSceneId: this.queued.at(-1)?.sceneId ?? null,
      arrangementIndex: active.step,
      repetition: active.repeat,
      beat,
      bar: songPosition?.bar ?? 1 + Math.floor(beat / 4),
      songBeat,
      currentBpm: this.clock.bpmAt(songBeat),
      songPosition,
      activeClips: active.clips,
      meters: this.manualClock
        ? {}
        : Object.fromEntries([...this.stems].map(([id, stem]) => [id, stem.peak()])),
      error: null,
    });
  }
  /** Render a private snapshot. The explicit tail and time origin are identical
   * for the master and every stem, even when rendering a silent opening scene. */
  async renderArrangement(options: RenderOptions = {}): Promise<Blob> {
    if (this.rendering) throw Error('Another offline export is still running.');
    const state = this.session,
      bpm = this.tempo,
      rate = BOUNCE_RATE;
    const tail = options.tailSeconds ?? 4;
    if (!Number.isFinite(tail) || tail < 0 || tail > 12)
      throw Error('Choose a render tail between 0 and 12 seconds.');
    if (!state.arrangement.length) throw Error('Add a scene to the arrangement first.');
    if (options.trackId && !state.tracks.some((t) => t.id === options.trackId))
      throw Error('Choose an existing stem.');
    const timeline = this.timeline;
    const linearDuration =
      options.trackId && options.studioTrackOnlyLength
        ? 0
        : linkedTimelineSeconds(timeline, !!options.timelineTrackId || options.includeMutedPrints);
    if (options.timelineTrackId && !timeline?.tracks.some((t) => t.id === options.timelineTrackId))
      throw Error('Choose an existing audio track.');
    if (options.timelineTrackId && options.trackId) throw Error('Choose one track per stem.');
    if (
      options.groupId &&
      (!state.routing?.groups.some((g) => g.id === options.groupId) ||
        options.trackId ||
        options.timelineTrackId)
    )
      throw Error('Choose one existing group to print.');
    const single = !!(options.groupId || options.trackId || options.timelineTrackId);
    const window = renderWindow(
      state,
      bpm,
      Math.max(arrangementSeconds(state, bpm), linearDuration),
      options.range,
    );
    const duration = window.endSeconds + tail;
    options.signal?.throwIfAborted();
    const frames = bounceFrames(duration);
    let offline: OfflineAudioContext;
    try {
      offline = new OfflineAudioContext(1, frames, rate);
    } catch {
      throw Error(
        'The browser could not allocate this offline audio clock. Shorten the arrangement or close other audio tabs and retry.',
      );
    }
    const { limiter, ceiling } = masterDynamics(offline);
    // Keep the native master's look-ahead delay on stems for sample alignment,
    // with unity dynamics and no ceiling. Float files can exceed full scale.
    if (single) {
      limiter.threshold.value = 0;
      limiter.knee.value = 0;
      limiter.ratio.value = 1;
    }
    const programGroup =
      options.groupId ?? state.tracks.find((t) => t.id === options.trackId)?.route?.group;
    const keyGroup = state.routing?.groups.find((g) => g.id === programGroup)?.duck?.key;
    const solo = state.tracks.some((t) => t.solo);
    const selectedTrackIds = new Set(
      state.tracks
        .filter(
          (t) =>
            t.id === options.trackId ||
            (!!options.groupId && t.route?.group === options.groupId) ||
            (!!keyGroup && t.route?.group === keyGroup),
        )
        .map((t) => t.id),
    );
    const scoped = single
      ? {
          ...state,
          masterGain: 1,
          automation: state.automation?.filter(
            (l) =>
              (l.trackId && selectedTrackIds.has(l.trackId)) ||
              ((!!keyGroup || !!options.groupId) && l.target === 'crossfader'),
          ),
          routing: state.routing && {
            ...state.routing,
            groups: state.routing.groups.map((g) =>
              g.id === programGroup ? { ...g, mute: false } : g,
            ),
          },
          tracks: state.tracks
            .filter((t) => selectedTrackIds.has(t.id))
            .map((t) => {
              if (t.id === options.trackId)
                return {
                  ...t,
                  solo: false,
                  mute: false,
                  route: t.route && { ...t.route, side: undefined },
                };
              return { ...t, solo: false, mute: t.mute || (solo && !t.solo) };
            }),
        }
      : state;
    let fault = '';
    const virtual: StudioAudio = {
      get now() {
        return offline.currentTime;
      },
      state: 'running',
      mixContext: offline,
      masterMixInput: limiter,
      start: async () => {},
      onPanic: () => () => {},
      createMixStem: (_fault, destination) =>
        new MixStem(offline, destination ?? limiter, (message) => {
          fault = message;
        }),
    };
    const player = new StudioPlayback(virtual, true);
    player.detectorOnly = keyGroup;
    // Preserve synth envelopes, controller state and ringing effects from before the selection.
    // Trim at the right locator so later notes never bleed into the requested effects tail.
    const selection = options.range;
    player.automationLimit =
      selection?.end ?? new ArrangementClock(studioTempoMap(state, bpm)).beatAt(window.endSeconds);
    player.setSession(
      selection
        ? {
            ...scoped,
            conductor: {
              tempo: [],
              meter: [],
              ...scoped.conductor,
              endBeat: Math.min(selection.end, arrangementEndBeat(scoped)),
            },
          }
        : scoped,
    );
    player.setTempo(bpm);
    player.cached = new Map(this.cached);
    const abort = () => {
      if (options.signal?.aborted) throw new DOMException('Render cancelled.', 'AbortError');
    };
    let render: Promise<AudioBuffer> | undefined;
    let capture: BounceCapture | undefined;
    let linear: RenderStream | undefined;
    const takeBus = offline.createGain();
    takeBus.gain.value = single ? 1 : (state.masterGain ?? 1);
    takeBus.connect(limiter);
    let takeFrame = 0;
    const queueTakes = async () => {
      if (!linear) return;
      const last = Math.min(linear.total, Math.ceil(window.endSeconds * rate));
      while (takeFrame < last && takeFrame / rate < offline.currentTime + 0.25) {
        const pcm = await linear.read(takeFrame, Math.min(16384, last - takeFrame));
        abort();
        queuePCM(offline, takeBus, pcm, takeFrame / rate);
        takeFrame += pcm[0].length;
      }
    };
    const cancelTakes = () => linear?.close();
    const confirmQueuedEvents = () =>
      Promise.all(
        [...player.stems.values()].map((stem) => stem.confirmQueuedEvents(options.signal)),
      );
    try {
      this.rendering = true;
      abort();
      options.onProgress?.(0);
      if (timeline && linearDuration && !options.trackId && !options.groupId) {
        linear = new RenderStream(timeline, options.timelineTrackId);
        options.signal?.addEventListener('abort', cancelTakes, { once: true });
        await queueTakes();
      }
      if (!offline.audioWorklet)
        throw Error(
          'Offline AudioWorklet is unavailable. Use Record WAV or a standalone Chrome or Edge tab.',
        );
      await Promise.all([
        offline.audioWorklet.addModule(new URL('../audio/instrument.js', import.meta.url).href),
        offline.audioWorklet.addModule(bounceModule),
        ...(state.routing?.groups.some((g) => g.duck)
          ? [offline.audioWorklet.addModule(new URL('../audio/ducker.js', import.meta.url).href)]
          : []),
      ]);
      abort();
      capture = new BounceCapture(
        offline,
        frames,
        single ? 'float32' : (options.masterPrecision ?? 'pcm16'),
        Math.round(window.startSeconds * rate),
      );
      (single ? limiter : ceiling).connect(capture.node);
      abort();
      await player.playArrangement();
      if (player.automationOutput) {
        takeBus.disconnect();
        takeBus.gain.value = 1;
        takeBus.connect(player.automationOutput);
      }
      await confirmQueuedEvents();
      abort();
      if (player.snapshot.error) throw Error(player.snapshot.error);
      // Suspend on exact 128-frame multiples. This gives each real worklet time
      // to receive the next event window before the faster-than-realtime clock
      // advances. No animation or wall-clock timer drives the bounce.
      const stride = 2048;
      let nextFrame = stride;
      let gate = nextFrame < frames - 128 ? offline.suspend(nextFrame / rate) : undefined;
      render = offline.startRendering();
      let lastUpdate = -1;
      while (gate) {
        await Promise.race([gate, render]);
        abort();
        if (fault) throw Error(fault);
        capture.check();
        await queueTakes();
        if (player.planned) {
          player.tick();
          if (player.snapshot.error) throw Error(player.snapshot.error);
          await confirmQueuedEvents();
        }
        const wall = performance.now();
        if (wall - lastUpdate >= 32) {
          options.onProgress?.(Math.min(0.98, (offline.currentTime / duration) * 0.98));
          lastUpdate = wall;
        }
        nextFrame += stride;
        gate = nextFrame < frames - 128 ? offline.suspend(nextFrame / rate) : undefined;
        await offline.resume();
      }
      await render;
      abort();
      if (fault) throw Error(fault);
      const wav = await capture.result(options.signal);
      options.onProgress?.(1);
      return wav;
    } finally {
      options.signal?.removeEventListener('abort', cancelTakes);
      linear?.close();
      takeBus.disconnect();
      player.dispose();
      ceiling.disconnect();
      limiter.disconnect();
      capture?.dispose();
      if (render) {
        // OfflineAudioContext has no cancellation method. Disconnect the graph and
        // finish its silent clock before a retry can allocate another native buffer.
        if (offline.state === 'suspended') void offline.resume().catch(() => {});
        await render.catch(() => {});
      }
      this.rendering = false;
    }
  }

  private releaseStrips() {
    for (const stem of this.stems.values()) stem.dispose();
    this.stems.clear();
    this.returns?.dispose();
    this.returns = undefined;
    this.automationOutput?.disconnect();
    this.automationOutput = undefined;
    this.patches.clear();
  }
  stop(invalidate = true) {
    this.rangeAudition.stop();
    if (invalidate && this.sceneCapture.active)
      this.sceneCapture.stop(this.planned ? this.beatAt(this.engine.now) : 0);
    this.deviceClock?.stop();
    this.hardware?.stop();
    this.stopSampleAudition();
    this.stage?.clear();
    this.arranged = false;
    if (invalidate) ++this.request;
    this.preparingLinear?.dispose();
    this.preparingLinear = undefined;
    this.linearPlayer?.dispose();
    this.linearPlayer = undefined;
    clearInterval(this.timer);
    this.timer = undefined;
    clearTimeout(this.tailTimer);
    this.planned = undefined;
    this.queued = [];
    this.queuedAt = Infinity;
    this.history = [];
    this.slots.clear();
    this.releaseStrips();
    this.publish(stopped());
  }
  dispose() {
    this.stop();
    this.unsubscribe();
    this.listeners.clear();
    this.cached.clear();
    this.kit = undefined;
    this.kitContext = undefined;
  }
}
