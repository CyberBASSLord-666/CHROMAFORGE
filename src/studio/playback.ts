import {
  hasTimelineAudio,
  queuePCM,
  RenderStream,
  TimelinePlayer,
  timelineSeconds,
} from '../timeline/render';
import type { TimelineState } from '../timeline/model';
import { encodeWav } from '../audio/wav';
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
  type StudioTrack,
} from './model';

interface StudioAudio {
  readonly now: number;
  readonly state: string;
  readonly mixContext: BaseAudioContext;
  readonly masterMixInput?: AudioNode;
  start(): Promise<void>;
  onPanic(fn: () => void): () => void;
  createMixStem(onError: (message: string) => void): MixStem;
}
export interface RenderOptions {
  timelineTrackId?: string;
  trackId?: string;
  tailSeconds?: number;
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
  activeClips: {},
  meters: {},
  error: null,
});
type Action =
  | { kind: 'scene'; sceneId: string }
  | { kind: 'clip'; sceneId: string; trackId: string };
type Item =
  | { beat: number; event: PerformanceEvent | 'forget'; source: string }
  | { beat: number; drum: number; level: number; timed: boolean }
  | { beat: number; asset: string };
type Pattern = { length: number; items: Item[]; span: number };
type Slot = {
  trackId: string;
  sceneId: string;
  clip: StudioClip;
  start: number;
  token: number;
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

function makePattern(clip: StudioClip, bars: number): Pattern {
  let length = bars * 4;
  const items: Item[] = [];
  if (clip.kind === 'synth') {
    length = clip.phrase.bars * 4;
    for (const layer of clip.phrase.layers) {
      const endings = new Map<string, number>();
      for (const { beat, event } of layer.events) {
        const source = JSON.stringify([layer.id, event.source]);
        items.push({ beat, event, source });
        endings.set(source, beat);
      }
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
      const beatAt = (i: number) => hits[i % hits.length].beat + (i >= hits.length ? length : 0);
      for (let last = 0; last < hits.length * 2; last++) {
        while (beatAt(last) - beatAt(first) > 0.425) first++;
        if (last - first + 1 > 64)
          throw Error(
            'More than 64 percussion hits are scheduled in one audio window. Thin the drum part before playback or rendering.',
          );
      }
    }
  } else items.push({ beat: 0, asset: clip.assetId });
  items.sort((a, b) => a.beat - b.beat);
  // Three adjacent loops can contribute at an identical wrapped boundary.
  // Reserve headroom in the worklet's bounded 8,192-event queue.
  if (clip.kind === 'synth') {
    let first = 0;
    for (let last = 0; last < items.length; last++) {
      while (items[last].beat - items[first].beat > (AHEAD * 300) / 60) first++;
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
  private timeline?: TimelineState;
  private linearPlayer?: TimelinePlayer;
  private preparingLinear?: TimelinePlayer;
  setTimeline(next: TimelineState) {
    if (this.timeline !== next && (this.linearPlayer || this.preparingLinear)) this.stop();
    this.timeline = next;
  }
  private unsubscribe: () => void;
  constructor(
    private engine: StudioAudio,
    private manualClock = false,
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
    return this.originBeat + ((time - this.originTime) * this.tempo) / 60;
  }
  private timeAt(beat: number) {
    return this.originTime + ((beat - this.originBeat) * 60) / this.tempo;
  }

  setTempo(value: number) {
    if (!Number.isFinite(value)) return;
    const bpm = Math.max(30, Math.min(300, value));
    if (bpm === this.tempo) return;
    // Events already committed in look-ahead keep their timestamps. Splice the
    // new tempo at that frontier so successive events never overlap or drift.
    if (this.timer) {
      const beat = this.cursor,
        time = this.timeAt(beat);
      this.originTime = time;
      this.originBeat = beat;
    }
    this.tempo = bpm;
    for (const stem of this.stems.values())
      stem.setTempo(bpm, this.timer ? this.timeAt(this.cursor) : this.engine.now);
  }
  setSession(state: StudioState) {
    this.session = state;
    this.linearPlayer?.setLevel(state.masterGain ?? 1);
    for (const [id, entry] of this.cached)
      if (!state.assets.some((a) => a.id === id && a.data === entry.data)) this.cached.delete(id);
    const solo = state.tracks.some((t) => t.solo);
    for (const [id, stem] of this.stems) {
      const track = state.tracks.find((t) => t.id === id);
      if (!track) {
        stem.dispose();
        this.stems.delete(id);
        this.patches.delete(id);
        this.slots.delete(id);
        continue;
      }
      stem.mix(
        track.mute || (solo && !track.solo) ? 0 : track.gain * (state.masterGain ?? 1),
        track.pan,
      );
      if (track.kind === 'synth' && this.patches.get(id) !== track.patch) {
        stem.setPatch(track.patch);
        this.patches.set(id, track.patch);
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
    const drumNotes = new Set<number>();
    for (const t of this.session.tracks)
      if (!onlyTrack || t.id === onlyTrack)
        for (const id of scenes) {
          const c = t.clips[id];
          if (c?.kind === 'sample') needed.add(c.assetId);
          if (c?.kind === 'drums' && c.hits) for (const hit of c.hits) drumNotes.add(hit.note);
        }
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
  private strip(track: StudioTrack) {
    let stem = this.stems.get(track.id);
    if (stem) return stem;
    stem = this.engine.createMixStem((msg) => this.fail(msg));
    this.stems.set(track.id, stem);
    stem.setTempo(this.tempo);
    stem.mix(
      track.mute || (this.session.tracks.some((t) => t.solo) && !track.solo)
        ? 0
        : track.gain * (this.session.masterGain ?? 1),
      track.pan,
    );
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
  async playArrangement() {
    const first = this.session.arrangement[0];
    if (!first) throw Error('Add a scene to the arrangement.');
    const req = ++this.request;
    await this.ready([...new Set(this.session.arrangement.map((s) => s.sceneId))]);
    if (req !== this.request) return;
    if (!this.timeline || !hasTimelineAudio(this.timeline)) {
      this.begin(first.sceneId, 'arrangement');
      return;
    }
    if (!this.engine.masterMixInput) throw Error('The master audio output is unavailable.');
    this.preparingLinear?.dispose();
    const linear = new TimelinePlayer(
      this.engine as StudioAudio & { readonly masterMixInput: AudioNode },
    );
    this.preparingLinear = linear;
    try {
      await linear.prepare(this.timeline);
      if (req !== this.request) return;
      this.preparingLinear = undefined;
      this.begin(first.sceneId, 'arrangement', undefined, 0.12);
      this.linearPlayer = linear;
      linear.setLevel(this.session.masterGain ?? 1);
      linear.startPrepared(this.originTime);
    } catch (error) {
      if (this.linearPlayer === linear)
        this.fail(error instanceof Error ? error.message : 'Timeline playback failed.');
      throw error;
    } finally {
      if (this.preparingLinear === linear) this.preparingLinear = undefined;
      if (this.linearPlayer !== linear) linear.dispose();
    }
  }
  private begin(sceneId: string, mode: Mode, onlyTrack?: string, lead = 0.04) {
    this.stop(false);
    this.originBeat = 0;
    this.originTime = this.engine.now + (this.manualClock ? 0 : lead);
    this.cursor = 0;
    try {
      this.enter(sceneId, mode, 0, mode === 'arrangement' ? 0 : -1, 1, onlyTrack);
      if (!this.manualClock) this.timer = setInterval(() => this.tick(), 20);
      this.tick();
      if (this.snapshot.error) throw Error(this.snapshot.error);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : 'Studio playback failed.');
      throw error;
    }
  }
  private assign(track: StudioTrack, sceneId: string, at: number, allowContinue = false) {
    const clip = track.clips[sceneId],
      old = this.slots.get(track.id);
    if (
      allowContinue &&
      clip &&
      old?.sceneId === sceneId &&
      old.clip === clip &&
      Math.abs(
        (at - old.start) / old.pattern.length - Math.round((at - old.start) / old.pattern.length),
      ) < EPS
    )
      return;
    if (old) this.stems.get(track.id)?.cut(this.timeAt(at));
    this.slots.delete(track.id);
    if (!clip) return;
    const stem = this.strip(track);
    if (old && clip.kind === 'synth') stem.setPatch(track.patch, this.timeAt(at));
    if (clip.kind === 'drums') this.drumBank();
    this.slots.set(track.id, {
      trackId: track.id,
      sceneId,
      clip,
      token: ++this.token,
      start: at,
      pattern: makePattern(clip, this.scene(sceneId).bars),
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
    for (const t of this.session.tracks)
      if (!onlyTrack || t.id === onlyTrack) this.assign(t, sceneId, at, continueSame);
    this.planned = { sceneId, at, start: at, mode, step, repeat, clips: {} };
    this.phaseEnd = at + scene.bars * 4;
    this.mark(at);
  }
  private command(action: Action, beat: number) {
    if (action.kind === 'scene') {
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
        if (step)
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
          for (const stem of this.stems.values()) stem.cut(this.timeAt(beat), true);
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
            if (item.event === 'forget') stem.forget(source, time);
            else stem.event({ ...item.event, source }, time);
          } else if ('drum' in item)
            stem.percussion(
              this.kit!.sample(item.drum),
              time,
              item.level,
              item.timed ? item.drum : undefined,
            );
          else {
            const clip = slot.clip;
            if (clip.kind !== 'sample') continue;
            const buffer = this.sourceBuffer(item.asset, clip.reverse);
            const lo = clip.trimStart ?? 0,
              hi = clip.trimEnd ?? 1,
              speed = 2 ** ((clip.transpose ?? 0) / 12);
            stem.sample(
              buffer,
              time,
              clip.gain ?? 1,
              (length * 60) / this.tempo,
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
      const now = Math.max(0, this.beatAt(this.engine.now)),
        end = Math.max(0, this.beatAt(this.engine.now + AHEAD));
      const linearState = this.linearPlayer?.getSnapshot();
      if (linearState?.error) throw Error(linearState.error);
      if (this.planned?.mode !== 'stopped' && now - this.cursor > (this.tempo / 60) * 0.45) {
        this.fail('Studio playback was interrupted. Press Play to restart on a downbeat.');
        return;
      }
      while (this.cursor < end - EPS && this.planned?.mode !== 'stopped') {
        const next = Math.min(end, this.phaseEnd, this.queuedAt);
        this.scheduleWindow(this.cursor, next);
        this.cursor = next;
        if (next >= this.phaseEnd - EPS || next >= this.queuedAt - EPS) this.boundary(next);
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
        this.publish(stopped());
        if (!this.manualClock) this.tailTimer = setTimeout(() => this.releaseStrips(), 14000);
      }
    } catch (e) {
      this.fail(e instanceof Error ? e.message : 'Studio playback failed.');
    }
  }
  private refresh() {
    const now = Math.max(0, this.beatAt(this.engine.now));
    while (this.history.length > 1 && this.history[1].at <= now + EPS) this.history.shift();
    const active = this.history[0];
    if (!active) return;
    const beat = Math.max(0, now - active.start);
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
      bar: 1 + Math.floor(beat / 4),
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
      rate = 44100;
    const tail = options.tailSeconds ?? 4;
    if (!Number.isFinite(tail) || tail < 0 || tail > 12)
      throw Error('Choose a render tail between 0 and 12 seconds.');
    if (!state.arrangement.length) throw Error('Add a scene to the arrangement first.');
    if (options.trackId && !state.tracks.some((t) => t.id === options.trackId))
      throw Error('Choose an existing stem.');
    const beats = state.arrangement.reduce(
      (sum, step) => sum + this.scene(step.sceneId).bars * 4 * step.repeats,
      0,
    );
    const timeline = this.timeline;
    const linearDuration = timeline && hasTimelineAudio(timeline) ? timelineSeconds(timeline) : 0;
    if (options.timelineTrackId && !timeline?.tracks.some((t) => t.id === options.timelineTrackId))
      throw Error('Choose an existing audio track.');
    if (options.timelineTrackId && options.trackId) throw Error('Choose one track per stem.');
    const single = !!(options.trackId || options.timelineTrackId);
    const duration = Math.max((beats * 60) / bpm, linearDuration) + tail;
    if (duration > 240)
      throw Error(
        'Offline rendering supports up to four minutes including the tail. Use Record WAV for a longer arrangement.',
      );
    const frames = Math.ceil(duration * rate);
    const offline = new OfflineAudioContext(2, frames, rate);
    const { limiter, ceiling } = masterDynamics(offline);
    // Keep the native master's look-ahead delay on stems for sample alignment,
    // with unity dynamics and no ceiling. Float files can exceed full scale.
    if (single) {
      limiter.threshold.value = 0;
      limiter.knee.value = 0;
      limiter.ratio.value = 1;
      limiter.connect(offline.destination);
    } else ceiling.connect(offline.destination);
    const scoped = single
      ? {
          ...state,
          masterGain: 1,
          tracks: state.tracks
            .filter((t) => t.id === options.trackId)
            .map((t) => ({ ...t, solo: false, mute: false })),
        }
      : state;
    let fault = '';
    const virtual: StudioAudio = {
      get now() {
        return offline.currentTime;
      },
      state: 'running',
      mixContext: offline,
      start: async () => {},
      onPanic: () => () => {},
      createMixStem: () =>
        new MixStem(offline, limiter, (message) => {
          fault = message;
        }),
    };
    const player = new StudioPlayback(virtual, true);
    player.setSession(scoped);
    player.setTempo(bpm);
    player.cached = new Map(this.cached);
    const abort = () => {
      if (options.signal?.aborted) throw new DOMException('Render cancelled.', 'AbortError');
    };
    let render: Promise<AudioBuffer> | undefined;
    let linear: RenderStream | undefined;
    const takeBus = offline.createGain();
    takeBus.gain.value = single ? 1 : (state.masterGain ?? 1);
    takeBus.connect(limiter);
    let takeFrame = 0;
    const queueTakes = async () => {
      if (!linear) return;
      while (takeFrame < linear.total && takeFrame / rate < offline.currentTime + 0.25) {
        const pcm = await linear.read(takeFrame, Math.min(16384, linear.total - takeFrame));
        abort();
        queuePCM(offline, takeBus, pcm, takeFrame / rate);
        takeFrame += pcm[0].length;
      }
    };
    const cancelTakes = () => linear?.close();
    try {
      this.rendering = true;
      abort();
      options.onProgress?.(0);
      if (timeline && linearDuration && !options.trackId) {
        linear = new RenderStream(timeline, options.timelineTrackId);
        options.signal?.addEventListener('abort', cancelTakes, { once: true });
        await queueTakes();
      }
      if (!offline.audioWorklet)
        throw Error(
          'Offline AudioWorklet is unavailable. Use Record WAV or a standalone Chrome or Edge tab.',
        );
      await offline.audioWorklet.addModule(new URL('../audio/instrument.js', import.meta.url).href);
      abort();
      await player.playArrangement();
      abort();
      if (player.snapshot.error) throw Error(player.snapshot.error);
      // Suspend on exact 128-frame multiples. This gives each real worklet time
      // to receive the next event window before the faster-than-realtime clock
      // advances. No animation or wall-clock timer drives the bounce.
      const stride = 2048 / rate;
      let next = stride;
      let gate = next < duration ? offline.suspend(next) : undefined;
      render = offline.startRendering();
      let lastUpdate = -1;
      while (gate) {
        await Promise.race([gate, render]);
        abort();
        if (fault) throw Error(fault);
        await queueTakes();
        if (player.planned) {
          player.tick();
          if (player.snapshot.error) throw Error(player.snapshot.error);
        }
        const wall = performance.now();
        if (wall - lastUpdate >= 32) {
          options.onProgress?.(Math.min(0.98, (offline.currentTime / duration) * 0.98));
          lastUpdate = wall;
        }
        next += stride;
        gate = next < duration - 128 / rate ? offline.suspend(next) : undefined;
        await offline.resume();
      }
      const buffer = await render;
      abort();
      if (fault) throw Error(fault);
      const chunks: ArrayBuffer[] = [];
      const left = buffer.getChannelData(0),
        right = buffer.getChannelData(1);
      for (let pos = 0; pos < frames; pos += 16384) {
        const n = Math.min(16384, frames - pos);
        if (single) {
          const floats = new Float32Array(n * 2);
          for (let i = 0; i < n; i++) {
            floats[2 * i] = left[pos + i];
            floats[2 * i + 1] = right[pos + i];
          }
          chunks.push(floats.buffer);
          continue;
        }
        const pcm = new Int16Array(n * 2);
        for (let i = 0; i < n; i++) {
          const l = Math.min(1, Math.max(-1, left[pos + i])),
            r = Math.min(1, Math.max(-1, right[pos + i]));
          pcm[2 * i] = Math.round(l * (l < 0 ? 32768 : 32767));
          pcm[2 * i + 1] = Math.round(r * (r < 0 ? 32768 : 32767));
        }
        chunks.push(pcm.buffer);
      }
      options.onProgress?.(1);
      return encodeWav(chunks, rate, single ? 'float32' : 'pcm16');
    } finally {
      this.rendering = false;
      options.signal?.removeEventListener('abort', cancelTakes);
      linear?.close();
      takeBus.disconnect();
      player.dispose();
      ceiling.disconnect();
      limiter.disconnect();
      if (render && offline.state === 'suspended') {
        void offline.resume().catch(() => {});
        void render.catch(() => {});
      }
    }
  }

  private releaseStrips() {
    for (const stem of this.stems.values()) stem.dispose();
    this.stems.clear();
    this.patches.clear();
  }
  stop(invalidate = true) {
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
