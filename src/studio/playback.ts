import { reportLearnAction } from '../learn/model';
import { nativeMonitorIdentity } from '../native/print';
import { chosenFollowAction, defaultClipLaunch, followDestination, nextLaunchBeat, repeatInterval, type LaunchGrid } from './clipLaunch';
import { loadRenderDocument } from './renderDocument';
import { freezeActive, freezeBufferKey } from './freeze';
import { trackSampleIds } from './drumRack';
import { trackSourceChannels, type SourceChannels } from './sourceChannels';
import { openTimelinePCM } from '../timeline/assets';
import { linearRegionLength, regionAt, type LinearRegion } from './linearRegions';
import { chaseLayer } from './chase';
import { prepareRecordedBank, recordedBankReady, retainRecordedBanks } from '../audio/recorded';
import type { WavPrecision } from '../audio/wav';
import { HardwareTimebase } from '../midi/outputTime';
import type { StudioMidiOutput } from '../midi/studioOutput';
import { mixBase, mixEffectSampler, scheduleEchoDivision, scheduleMixLane, type MixLane } from './mixAutomation';
import { measureProductionEffectLatency, registerProductionEffects, type ProductionEffectLatency } from '../audio/trackEffects';
import { LatencyPad } from '../audio/latencyPad';
import { planStudioLatency, type StudioLatencyPlan } from './latency';
import { isSend, isReturn, isInsert } from './mixTargets';
import { neutralChannel } from './channelSettings';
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
import { MixCapture, sameMixStructure, type MixCaptureOptions } from './mixCapture';
import { stepBeats } from './arrangementStep';
import type { ArrangementMidiClock, RemoteTransport } from '../midi/clock';
import { ReturnBus } from '../audio/returnBus';
import { crossfadeGain, directRoute, defaultRouting } from './routing';
import { sliceBounds } from './sampleSlices';
import { StudioStageFrames } from './stageFrames';
import { canContinue, clipEvents, phraseFingerprint } from './continuity';
import { soundedClip } from './clipGroove';
import { linkedTimelineSeconds, pcmReaderAtRate } from '../timeline/dsp';
import { queuePCM, RenderStream, TimelinePlayer } from '../timeline/render';
import { needsTimelineGraph, TimelineAudioGraph } from '../timeline/audioGraph';
import {
  arrangementEndBeat,
  arrangementGridEndBeat,
  studioBarBeat,
  studioTempoMap,
} from './conductor';
import { ArrangementClock, arrangementSeconds } from './clock';
import { secondsToBeat, type TimelineState } from '../timeline/model';
import { BOUNCE_RATE, BounceCapture, bounceFrames, bounceModule } from './bounce';
import { GrainCache } from './granular';
import { drumHits, drumPeriod, PercussionKit } from './percussion';
import type { LiveTrackGraph } from '../audio/liveTrackGraph';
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
  type TimedDrumClip,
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
  /** Cache instrument audio before track gain, pan, inserts and the master limiter. */
  freezeSource?: boolean;
  /** Channel interpretation of a raw cache, before inserts or the track panner. */
  onSourceChannels?: (channels: SourceChannels) => void;
  /** A reinsertable range goes to its own stereo bus before master look-ahead. */
  timelineClip?: boolean;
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
class RenderDocumentPolicyError extends Error {}

type Mode = 'scene' | 'arrangement' | 'stopped';
export interface PlaybackSnapshot {
  mode: Mode;
  sceneId: string | null;
  queuedSceneId: string | null;
  queuedSlot?: { kind: 'clip' | 'stop'; sceneId: string; trackId: string };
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
  | { kind: 'clip' | 'stop'; sceneId: string; trackId: string; gateSceneId?: string;
      repeatSceneId?: string; repeatGroup?: string; fromFollow?: boolean };
type Item =
  | { beat: number; event: PerformanceEvent | 'forget'; source: string; rule?: NoteRule }
  | { beat: number; drum: number; level: number; timed: boolean }
  | { beat: number; asset: string; pad?: number; velocity?: number };
type Pattern = { length: number; items: Item[]; span: number };
type Slot = {
  region?: LinearRegion;
  trackId: string;
  sceneId: string;
  clip: StudioClip;
  start: number;
  launchedAt: number;
  gateSceneId?: string;
  followAt?: number;
  scheduleGroup?: string;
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
  phases: Record<string, number>;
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
  private scoreEnd = Infinity;
  /** An isolated freeze uses the same final cut as the whole song. */
  private sourceScoreEnd?: number;
  private sceneEnd = Infinity;
  private regionEdges: number[] = [];
  /** Only an offline stem/range can have a duration with no local source tracks. */
  private offlineEndSeconds = 0;
  private updateSongEnd() {
    this.scoreEnd = this.sourceScoreEnd ?? arrangementEndBeat(this.session);
    this.sceneEnd = Math.min(arrangementGridEndBeat(this.session), this.scoreEnd);
    this.songEnd = Math.max(
      this.scoreEnd,
      this.clock.beatAt(Math.max(this.offlineEndSeconds, linkedTimelineSeconds(this.timeline))),
    );
  }
  private nextRegionEdge(at: number) {
    if (!this.arranged) return Infinity;
    let low = 0,
      high = this.regionEdges.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.regionEdges[mid] <= at + EPS) low = mid + 1;
      else high = mid;
    }
    return this.regionEdges[low] ?? Infinity;
  }
  private configureClock(mode: Mode) {
    this.arranged = mode === 'arrangement';
    const map = this.arranged
      ? studioTempoMap(this.session, this.tempo)
      : [{ beat: 0, bpm: this.tempo }];
    this.clock = new ArrangementClock(map);
    this.checkBpm = map.reduce((peak, p) => Math.max(peak, p.bpm, p.rampTo ?? 0), 300);
    if (this.arranged) {
      this.updateSongEnd();
      this.regionEdges = [
        ...new Set(
          this.session.tracks
            .flatMap((t) =>
              (t.regions ?? []).flatMap((r) => [r.startBeat, r.startBeat + r.lengthBeats]),
            )
            .concat(this.scoreEnd),
        ),
      ].sort((a, b) => a - b);
    } else {
      this.regionEdges = [];
      this.songEnd = Infinity;
    }
  }
  private cursor = 0;
  private planned?: Marker;
  private phaseEnd = 0;
  private queuedAt = Infinity;
  private queued: (Action & { at: number })[] = [];
  private pendingClips = new Map<string, { sceneId: string; token: symbol }>();
  private followCounts = new Map<string, number>();
  private sceneFollowCounts = new Map<string, number>();
  private sceneFollow?: { sceneId: string; at: number };
  private repeatSequence = 0;
  private heldRepeats = new Map<string, { sceneId: string; interval: number; nextAt: number;
    until?: number; groups: { group: string; beat: number; previous: Slot }[] }>();
  private history: Marker[] = [];
  private slots = new Map<string, Slot>();
  private stems = new Map<string, MixStem>();
  private liveTrackGraph?: LiveTrackGraph;
  private rackInvalidated?: (message: string) => void;
  private rackPluginId?: string | Readonly<Record<string, string>>;
  private rackChanged?: (tracks: readonly StudioTrack[]) => void;
  private rackPending?: {
    ids: readonly string[];
    pluginId: string | Readonly<Record<string, string>>;
    cancel: (reason: string) => void;
  };
  private timelineRackTap?: { input: GainNode; disconnect: () => void };
  private rackIssue(tracks: StudioTrack[], ids: readonly string[], pluginId?: string | Readonly<Record<string, string>>) {
    for (const id of ids) {
      const t = tracks.find((t) => t.id === id);
      if (!t) return 'A monitored track was removed. The original mix is restored.';
      if (t.frozen) return 'Unfreeze “' + t.name + '” before live monitoring its source.';
      if (t.midiOut)
        return 'Choose an internal audio output for “' + t.name + '” before monitoring it.';
      const expected = typeof pluginId === 'string' ? pluginId : pluginId?.[id];
      const actual = typeof pluginId === 'string' ? t.nativeMonitor?.effect.id :
        t.nativeMonitor && nativeMonitorIdentity(t.nativeMonitor.effect);
      if (pluginId && (!expected || actual !== expected))
        return 'The track effect assignment changed. Restart the native rack.';
    }
  }
  watchPendingRack(ids: readonly string[], pluginId: string | Readonly<Record<string, string>>, cancel: (reason: string) => void) {
    if (this.rackPending) throw Error('Another native rack is opening.');
    const watch = { ids, pluginId, cancel };
    this.rackPending = watch;
    return () => {
      if (this.rackPending === watch) this.rackPending = undefined;
    };
  }
  checkLiveRack(ids: readonly string[], pluginId: string | Readonly<Record<string, string>>) {
    if (
      this.liveTrackGraph ||
      this.planned ||
      this.preparingLinear ||
      this.sceneCapture.active ||
      this.getSnapshot().mode !== 'stopped' ||
      this.rangeAudition.getSnapshot().mode !== 'idle'
    )
      throw Error('Stop Studio playback, recording or range audition before starting the rack.');
    const invalid = this.rackIssue(this.session.tracks, ids, pluginId);
    if (invalid) throw Error(invalid);
  }
  setLiveRack(
    graph: LiveTrackGraph,
    pluginId: string | Readonly<Record<string, string>>,
    invalidated: (reason: string) => void,
    changed: (tracks: readonly StudioTrack[]) => void,
  ) {
    this.checkLiveRack(graph.ids, pluginId);
    this.stop();
    this.liveTrackGraph = graph;
    this.stage?.setMonitorDelay(this.monitorDelay);
    this.rackPluginId = pluginId;
    this.rackInvalidated = invalidated;
    this.rackChanged = changed;
    const release = () => {
      if (this.liveTrackGraph !== graph) return;
      this.rackInvalidated = undefined;
      this.rackChanged = undefined;
      this.rackPluginId = undefined;
      this.liveTrackGraph = undefined;
      this.stage?.setMonitorDelay(this.monitorDelay);
      this.linearPlayer?.setExternalDelaySeconds(0);
      for (const stem of this.stems.values()) stem.releaseLiveInsert();

      // A currently playing linked Timeline keeps its gain automation and dry signal.
      this.timelineRackTap?.disconnect();
      if (this.timelineRackTap && this.automationOutput)
        this.timelineRackTap.input.connect(this.automationOutput);
      const beat = this.beatAt(this.engine.now);
      if (this.planned && this.arranged) {
        this.automateMaster(beat);
        for (const t of this.session.tracks) {
          const stem = this.stems.get(t.id);
          if (stem) this.mixStrip(stem, t, beat);
        }
      }
    };
    return release;
  }
  syncLiveRack() {
    this.rackChanged?.(this.session.tracks);
  }
  private patches = new Map<string, StudioTrack['patch']>();
  private bankContext?: BaseAudioContext;
  private retainSongBanks(ctx: BaseAudioContext, tracks: StudioTrack[]) {
    if (this.bankContext && this.bankContext !== ctx) retainRecordedBanks(this.bankContext, this, []);
    const ids = tracks.flatMap((track) => track.patch.userInstrument && track.patch.recordedBank ? [track.patch.recordedBank] : []);
    retainRecordedBanks(ctx, this, ids);
    this.bankContext = ctx;
  }
  private kit?: PercussionKit;
  private kitContext?: BaseAudioContext;
  private grains = new GrainCache();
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
  readonly mixCapture = new MixCapture();
  startMixCapture(options: MixCaptureOptions) {
    const mode = this.snapshot.mode;
    if (mode === 'stopped' || !this.planned)
      throw Error('Play an arrangement, or start an armed scene take, before recording mixer gestures.');
    if (mode === 'scene' && this.sceneCapture.getSnapshot().mode !== 'recording')
      throw Error('Arm scene capture while stopped, launch a clip, then start mixer capture. The gestures and launches are saved together.');
    this.mixCapture.start(this.session, this.audibleBeat(), mode, options);
    this.refreshCapturedMix();
    reportLearnAction('mix-capture-started');
  }
  previewCapturedMix(state: StudioState) {
    const source = this.mixCapture.source;
    if (this.mixCapture.edit(state, this.audibleBeat())) this.setSession(state);
    else {
      if (source) this.setSession(source);
      this.refreshCapturedMix();
    }
  }
  private refreshCapturedMix() {
    if (!this.planned) return;
    const beat = this.audibleBeat();
    if (this.arranged) this.automateMaster(beat);
    this.linearPlayer?.setLevel(this.automationOutput ? 1 : this.session.masterGain);
    for (const track of this.session.tracks) {
      const stem = this.stems.get(track.id);
      if (stem) { this.routeStem(stem, track, beat); this.mixStrip(stem, track, beat); }
    }
  }
  private advanceMixCapture() {
    if (!this.mixCapture.active) return;
    const source = this.mixCapture.source;
    this.mixCapture.advance(this.audibleBeat());
    if (!this.mixCapture.active && source) {
      this.setSession(source);
      this.refreshCapturedMix();
    }
  }
  finishMixCapture(reason = 'Mixer take ready to review.', beat?: number) {
    if (!this.mixCapture.active) return;
    const source = this.mixCapture.source;
    this.mixCapture.finish(beat ?? (this.planned ? this.audibleBeat() : this.snapshot.songBeat), reason);
    if (source) this.setSession(source);
    this.refreshCapturedMix();
  }
  discardMixCapture(message = 'Mixer take discarded. The original mix is restored.') {
    const source = this.mixCapture.source;
    this.mixCapture.discard(message);
    if (source) this.setSession(source);
    this.refreshCapturedMix();
  }
  armSceneCapture() {
    if (this.mixCapture.getSnapshot().mode !== 'idle')
      throw Error('Apply or discard the previous mixer take before arming a new scene performance.');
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
    stage.setMonitorDelay(this.monitorDelay);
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
    const studio = this.mixCapture.active
      ? { ...this.session, automation: this.session.automation?.filter((lane) => !this.mixCapture.overrides(lane)) }
      : this.session;
    return this.stage.frame(at, studio, beat);
  }
  private readonly hardwareTime = new HardwareTimebase();
  private unsubscribe: () => void;
  get sampleRate() {
    return this.engine.state === 'running' ? this.engine.mixContext.sampleRate : 44100;
  }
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
  private latencyPlan?: StudioLatencyPlan;
  private preparedLatency?: StudioLatencyPlan;
  private offlineLatency?: StudioLatencyPlan;
  private effectCalibration?: ProductionEffectLatency;
  private latencyIncludesTimeline = false;
  private preparedLatencyIncludesTimeline = false;
  private playbackNotice?: string;
  private get nativeDelay() { return this.liveTrackGraph?.seconds ?? 0; }
  private get monitorDelay() {
    return this.nativeDelay + (this.latencyPlan ? this.latencyPlan.totalFrames / this.latencyPlan.sampleRate : 0);
  }
  private mixTimeAt(beat: number) {
    return this.timeAt(beat) + this.nativeDelay + (this.latencyPlan ? this.latencyPlan.trackFrames / this.latencyPlan.sampleRate : 0);
  }
  private outputTimeAt(beat: number) {
    return this.timeAt(beat) + this.monitorDelay;
  }
  private padDelay(trackId?: string) {
    return trackId && this.latencyPlan ? (this.latencyPlan.pads[trackId] ?? 0) / this.latencyPlan.sampleRate : 0;
  }
  private insertTimeAt(beat: number, trackId?: string) {
    return this.timeAt(beat) + this.padDelay(trackId) + this.nativeDelay;
  }
  private timeAt(beat: number) {
    return this.originTime + this.clock.secondsAt(beat) - this.originSeconds;
  }
  /** Native control events use source time; downstream monitor compensation is
   * already applied by the rack and must not shift these events a second time. */
  nativeRackPosition(): { mode: PlaybackSnapshot['mode']; timeAtBeat: (beat: number) => number;
    trackTimeAtBeat: (trackId: string, beat: number) => number } {
    return { mode: this.snapshot.mode, timeAtBeat: beat => this.timeAt(beat),
      trackTimeAtBeat: (trackId, beat) => this.timeAt(beat) + this.padDelay(trackId) };
  }

  setTempo(value: number) {
    if (!Number.isFinite(value)) return;
    const bpm = Math.max(30, Math.min(300, value));
    if (bpm === this.tempo) return;
    this.rangeAudition.stop();
    if (this.activeFrozen.size && !this.session.conductor?.tempo.length) this.stop();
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
    this.returns?.setTempo(bpm, this.mixTimeAt(this.cursor));
    for (const [id, stem] of this.stems) stem.setTempo(bpm, at, this.insertTimeAt(this.cursor, id));
  }
  setSession(state: StudioState) {
    const nextLatency = this.effectCalibration && !this.offlineLatency
      ? planStudioLatency(state, this.effectCalibration, this.latencyIncludesTimeline ? this.timeline : undefined,
        this.latencyIncludesTimeline ? new Set(state.tracks.filter(track => freezeActive(state, track, this.tempo)).map(track => track.id)) : undefined)
      : this.offlineLatency;
    const latencyChanged = !!(state !== this.session && this.planned && this.latencyPlan && nextLatency &&
      nextLatency.signature !== this.latencyPlan.signature);
    // Delay alignment is fixed for a transport pass. End both capture clocks
    // together before a graph rebuild instead of bending a live delay line.
    if (latencyChanged) this.stop();
    const mix = this.mixCapture.getSnapshot();
    if (mix.mode === 'recording' && state === this.mixCapture.source && mix.preview !== state)
      return;
    if (!latencyChanged && mix.mode !== 'idle' && state !== mix.preview && state !== this.mixCapture.source)
      this.mixCapture.discard('The project changed. The uncommitted mixer take was discarded.');
    const rack = this.rackPending ?? (this.liveTrackGraph && this.rackInvalidated
      ? { ids: this.liveTrackGraph.ids, pluginId: this.rackPluginId, cancel: this.rackInvalidated }
      : undefined);
    if (rack) {
      const invalid = this.rackIssue(state.tracks, rack.ids, rack.pluginId);
      const added = state.tracks.some((track) =>
        track.nativeMonitor && !rack.ids.includes(track.id) &&
        !this.session.tracks.find((previous) => previous.id === track.id)?.nativeMonitor
      );
      if (invalid || added) {
        rack.cancel(invalid ?? 'The track effect assignments changed. Restart the native rack.');
      } else {
        try {
          this.rackChanged?.(state.tracks);
        } catch {
          rack.cancel('The track effect controls disconnected. The original mix is restored.');
        }
      }
    }
    const previous = this.session,
      previousEnd = this.songEnd;
    this.hardware?.setTracks(
      state.tracks,
      state.routing?.groups.filter((g) => g.mute).map((g) => g.id),
    );
    if (state !== this.session) this.rangeAudition.stop();
    if (
      !latencyChanged && state !== this.session && !sameMixStructure(this.session, state) &&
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
    if (
      this.arranged &&
      (this.session.automation !== state.automation ||
        this.session.grooves !== state.grooves || this.session.grooveAmount !== state.grooveAmount ||
        this.session.tracks.some((t) => {
          const next = state.tracks.find((other) => other.id === t.id);
          return next?.regions !== t.regions || (!!t.regions && next?.clips !== t.clips);
        }) ||
        state.tracks.some((t) => t.regions && !this.session.tracks.some((old) => old.id === t.id)))
    )
      this.stop();
    if (this.planned?.mode === 'arrangement') {
      const end = Math.max(
        arrangementEndBeat(state),
        this.clock.beatAt(linkedTimelineSeconds(this.timeline)),
      );
      this.scoreEnd = arrangementEndBeat(state);
      this.sceneEnd = Math.min(arrangementGridEndBeat(state), this.scoreEnd);
      if (end < this.cursor - EPS) this.stop();
      else if (end !== this.songEnd) {
        this.songEnd = end;
        this.phaseEnd = Math.min(this.phaseEnd, end);
      }
    }
    if (
      this.activeFrozen.size &&
      [...this.activeFrozen].some((id) => {
        const t = state.tracks.find((t) => t.id === id),
          old = this.session.tracks.find((t) => t.id === id);
        return (
          !t || !t.frozen || !old?.frozen || freezeBufferKey(t.frozen) !== freezeBufferKey(old.frozen) ||
          !freezeActive(state, t, this.tempo)
        );
      })
    )
      this.stop();
    const keep = new Set(state.tracks.flatMap((t) => (t.frozen ? [freezeBufferKey(t.frozen)] : [])));
    for (const id of this.frozenBuffers.keys())
      if (!keep.has(id)) {
        this.frozenBuffers.delete(id);
        this.preparedFrozen.delete(id);
      }
    const routingChanged = this.session.routing !== state.routing;
    this.session = state;
    if (nextLatency) {
      this.preparedLatency = nextLatency;
      if (!this.planned) this.latencyPlan = nextLatency;
    }
    if (this.bankContext && previous.tracks !== state.tracks) this.retainSongBanks(this.bankContext, state.tracks);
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
    if (routingChanged && automated) this.automateReturns(mixBeat);
    const endChanged = previousEnd !== this.songEnd;
    const firstMaster = state.automation?.find((l) => l.target === 'masterGain')?.points[0];
    if (
      this.automationOutput &&
      (endChanged ||
        (previous.masterGain !== state.masterGain && (!firstMaster || mixBeat < firstMaster.beat ||
          this.mixCapture.overrides({ target: 'masterGain' }))))
    )
      this.automateMaster(mixBeat);
    const sharedMixChanged =
      routingChanged ||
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
      if (
        track.kind === 'synth' &&
        !this.activeFrozen.has(id) &&
        this.patches.get(id) !== track.patch
      ) {
        const bank = track.patch.recordedBank;
        this.patches.set(id, track.patch);
        if (!bank || recordedBankReady(this.engine.mixContext, bank)) stem.setPatch(track.patch);
        else {
          // Install once per context. An older download cannot replace a newer
          // selection, resurrect a stopped strip, or stop an unrelated song.
          const current = () => this.stems.get(id) === stem && this.patches.get(id) === track.patch;
          void prepareRecordedBank(this.engine.mixContext, bank, track.patch.userInstrument)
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
    if (latencyChanged) this.publish({ ...this.snapshot,
      error: 'Insert latency changed. Playback stopped at the current beat; restart to use the new alignment.' });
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
  private sourceChannels(track: StudioTrack): SourceChannels {
    return trackSourceChannels(track, id => this.cached.get(id)?.buffer.numberOfChannels);
  }
  private async prepareSourceChannels(track: StudioTrack) {
    if (track.kind === 'synth' || track.drumRack?.some(pad => !!pad.pan)) return;
    // Session launches can prepare just one scene, while a later scene may use
    // stereo audio. Resolve the whole track's layout once before its strip is
    // created so lookahead, seeks and frozen playback use the same panning law.
    const ids = [...new Set(trackSampleIds(track))];
    if (ids.some(id => (this.cached.get(id)?.buffer.numberOfChannels ?? 0) > 1)) return;
    for (const id of ids) {
      const asset = this.session.assets.find(a => a.id === id);
      if (!asset) throw Error('A track refers to an unavailable sample.');
      if ((await this.getAsset(asset)).numberOfChannels > 1) return;
    }
  }
  private drumDraftEpoch = 0;
  private drumDraftSource?: AudioBufferSourceNode;
  private drumDraftEnded?: () => void;
  onPreviewPanic(listener: () => void) { return this.engine.onPanic(listener); }
  stopDrumDraft() {
    this.drumDraftEpoch++;
    const source = this.drumDraftSource;
    this.drumDraftSource = undefined;
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* A failed start may have left the source unscheduled. */ }
      source.disconnect();
    }
    const ended = this.drumDraftEnded;
    this.drumDraftEnded = undefined;
    ended?.();
  }
  async listenToDrumDraft(clip: TimedDrumClip, bpm: number, ended: () => void) {
    this.stopDrumDraft();
    const epoch = this.drumDraftEpoch;
    if (clip.hits.length > 512) throw Error('Preview up to 512 drum hits at a time.');
    this.drumDraftEnded = ended;
    try {
      if (this.engine.state !== 'running') await this.engine.start();
      if (epoch !== this.drumDraftEpoch) return;
      const context = this.engine.mixContext;
      const sampleRate = context.sampleRate, bank = this.drumBank();
      const length = Math.ceil(sampleRate * (clip.beats * 60 / bpm + .65));
      const buffer = context.createBuffer(1, length, sampleRate);
      const mix = buffer.getChannelData(0);
      for (const hit of clip.hits) {
        const pcm = bank.sample(hit.note).getChannelData(0);
        const offset = Math.round(sampleRate * hit.beat * 60 / bpm);
        const gain = .72 * hit.velocity / 127;
        for (let i = 0; i < Math.min(pcm.length, length - offset); i++) mix[offset + i] += pcm[i] * gain;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      this.drumDraftSource = source;
      source.connect(this.engine.masterMixInput ?? context.destination);
      source.onended = () => {
        source.disconnect();
        if (source === this.drumDraftSource) {
          this.drumDraftSource = undefined;
          this.drumDraftEnded = undefined;
          ended();
        }
      };
      source.start();
    } catch (error) {
      if (epoch === this.drumDraftEpoch) this.stopDrumDraft();
      throw error;
    }
  }
  private auditionStem?: MixStem;
  private auditionEpoch = 0;
  stopSampleAudition() {
    this.auditionEpoch++;
    this.auditionStem?.dispose();
    this.auditionStem = undefined;
  }
  private auditionMix(track: StudioTrack) {
    const stem = (this.auditionStem ??= this.engine.createMixStem((message) => {
      this.stopSampleAudition();
      this.fail(message);
    }));
    stem.setSourceChannels?.(this.sourceChannels(track));
    if (this.liveTrackGraph) {
      // The preview owns its voices, so Stop pad sound cannot cut the playing clip.
      // Its sample feeds the same pre-insert input as the transport.
      const beat = this.planned ? this.beatAt(this.engine.now) : 0;
      const destination = this.strip(track, beat).sampleInput;
      stem.setDrumRack?.(track.kind === 'drums' ? track.drumRack : undefined, destination);
      return { stem, destination };
    }
    const solo = this.session.tracks.some((t) => t.solo);
    stem.setDrumRack?.(track.kind === 'drums' ? track.drumRack : undefined);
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
    stem.setLatencyAlignment?.(Math.max(this.latencyPlan?.trackFrames ?? 0, stem.insertLatencyFrames ?? 0));
    return { stem, destination: undefined };
  }
  async prepareDrumPads(trackId: string) {
    await this.engine.start();
    const track = this.session.tracks.find(t => t.id === trackId);
    if (track?.kind !== 'drums') return;
    for (const id of new Set(track.drumRack?.map(p => p.assetId))) {
      const asset = this.session.assets.find(a => a.id === id);
      if (asset) await this.getAsset(asset);
    }
    this.drumBank();
  }
  async auditionDrumPad(trackId: string, note: number, velocity: number, hardware = false) {
    const epoch = this.auditionEpoch;
    if (this.engine.state !== 'running') {
      if (hardware) return;
      await this.engine.start();
    }
    let track = this.session.tracks.find(t => t.id === trackId);
    if (track?.kind !== 'drums' || epoch !== this.auditionEpoch) return;
    const pad = track.drumRack?.find(p => p.note === note);
    if (pad && !this.cached.has(pad.assetId)) {
      const asset = this.session.assets.find(a => a.id === pad.assetId);
      if (!asset) throw Error('The selected drum sample is unavailable.');
      await this.getAsset(asset);
      track = this.session.tracks.find(t => t.id === trackId);
      if (!track || epoch !== this.auditionEpoch || !track.drumRack?.some(p => p.note === note && p.assetId === pad.assetId)) return;
    }
    const buffer = pad ? this.sourceBuffer(pad.assetId) : this.drumBank().sample(note);
    await this.prepareSourceChannels(track);
    if (epoch !== this.auditionEpoch) return;
    const { stem, destination } = this.auditionMix(track);
    const level = velocity * (pad?.gain ?? 1);
    const started = stem.percussion(buffer, this.engine.now, level, note, note, pad, destination);
    if (started && pad && level > 0) {
      reportLearnAction('custom-drum-pad-played');
      if (pad.pan && pad.filter?.enabled) reportLearnAction('shaped-drum-pad-played');
      if (pad.devices?.enabled) reportLearnAction('drum-pad-effects-played');
    }
  }
  private sampleRegion(clip: SampleClip, asset: string, pad: number | undefined, elapsed: number) {
    const source = this.sourceBuffer(asset, clip.reverse);
    const [low, high] = clip.slices && pad !== undefined
      ? sliceBounds(clip, clip.slices, pad) : [clip.trimStart ?? 0, clip.trimEnd ?? 1];
    const begin = clip.reverse ? 1 - high : low;
    const duration = (high - low) * source.duration;
    if (clip.granular?.enabled) {
      const remaining = duration - elapsed;
      if (remaining <= 0) return;
      const buffer = this.grains.get(this.engine.mixContext, source, begin,
        clip.reverse ? 1 - low : high, clip.granular, clip.transpose ?? 0);
      return { buffer, offset: elapsed % buffer.duration, remaining, speed: 1, loop: true };
    }
    const speed = 2 ** ((clip.transpose ?? 0) / 12), slip = elapsed * speed;
    return { buffer: source, offset: begin * source.duration + slip, remaining: duration - slip, speed, loop: false };
  }
  async prepareSamplePads(asset: StudioAsset, clip: SampleClip, current: () => boolean) {
    await this.engine.start();
    await this.getAsset(asset);
    if (!clip.granular?.enabled || !clip.slices) return;
    for (let pad = 0; pad < clip.slices.starts.length; pad++) {
      if (!current()) return;
      this.sampleRegion(clip, asset.id, pad, 0);
      // Let the browser paint the arming state and handle cancellation between pads.
      if (pad + 1 < clip.slices.starts.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  async auditionSamplePad(
    trackId: string,
    clip: SampleClip,
    asset: StudioAsset,
    pad: number | undefined,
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
      (pad !== undefined && (!clip.slices || !Number.isInteger(pad) || pad < 0 || pad >= clip.slices.starts.length))
    )
      return;
    const track = this.session.tracks.find((t) => t.id === trackId);
    if (!track || !this.session.assets.some((a) => a.id === asset.id && a.data === asset.data))
      return;
    await this.prepareSourceChannels(track);
    if (epoch !== this.auditionEpoch) return;
    const { stem, destination } = this.auditionMix(track);
    const region = this.sampleRegion(clip, asset.id, pad, 0);
    if (region) return stem.sample(region.buffer, this.engine.now, (clip.gain ?? 1) * velocity,
      Infinity, region.offset, region.remaining, region.speed, undefined, destination, region.loop);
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
  async importSample(file: File, retainedAssets = this.session.assets): Promise<StudioAsset> {
    if (!file.size || file.size > ASSET_BYTES) throw Error('Choose an audio file up to 2 MiB.');
    const provided = file.type.split(';')[0].toLowerCase();
    const mime = (SAMPLE_TYPES as readonly string[]).includes(provided)
      ? provided
      : mimeByExtension[file.name.split('.').at(-1)?.toLowerCase() ?? ''];
    if (!mime) throw Error('Choose a WAV, FLAC, MP3, Ogg, AAC, M4A, or WebM audio file.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    const data = btoa(binary);
    const shared = this.session.assets.find(a => a.data.length === data.length && a.data === data);
    if (!shared || !retainedAssets.some(a => a.id === shared.id)) {
      if (retainedAssets.length >= ASSET_LIMIT || retainedAssets.reduce((n, a) => n + a.data.length, 0) + data.length > ASSET_POOL_CHARS)
        throw Error('The project sample pool is full. Remove an unused sample or use a smaller file.');
    }
    const asset = shared ?? {
      id: newId(),
      name: file.name.slice(0, 180) || 'Sample',
      mime,
      data,
    };
    await this.getAsset(asset);
    return asset;
  }
  private allowFreeze = true;
  private offlineFrozen?: Set<string>;
  private printCutSeconds?: number;
  private useFrozen(track: StudioTrack) {
    return this.allowFreeze && (this.offlineFrozen
      ? this.offlineFrozen.has(track.id)
      : freezeActive(this.session, track, this.tempo));
  }
  private frozenBuffers = new Map<string, Promise<AudioBuffer>>();
  private frozenRate = 0;
  private activeFrozen = new Set<string>();
  private async loadFreeze(track: StudioTrack): Promise<AudioBuffer> {
    const frozen = track.frozen!, asset = frozen.asset, key = freezeBufferKey(frozen);
    const context = this.engine.mixContext, rate = context.sampleRate;
    if (this.frozenRate !== rate) {
      this.frozenBuffers.clear();
      this.preparedFrozen.clear();
      this.frozenRate = rate;
    }
    const previous = this.frozenBuffers.get(key);
    if (previous) return previous;
    const load = (async () => {
      // WebKit's cross-rate BufferSource playback attenuates treble. Convert once
      // off the transport clock, so the native source runs at exactly one frame per frame.
      const data = pcmReaderAtRate(asset, rate, await openTimelinePCM(asset));
      const frames = Math.round(asset.frames * rate / asset.sampleRate);
      const channels = frozen.sourceChannels ?? 2;
      const buffer = context.createBuffer(channels, frames, rate);
      for (let start = 0; start < frames; start += 32768) {
        const block = await data.readFrames(start, Math.min(32768, frames - start));
        buffer.copyToChannel(block[0] as Float32Array<ArrayBuffer>, 0, start);
        if (channels === 2) buffer.copyToChannel(block[1] as Float32Array<ArrayBuffer>, 1, start);
      }
      return buffer;
    })();
    this.frozenBuffers.set(key, load);
    try {
      return await load;
    } catch (error) {
      if (this.frozenBuffers.get(key) === load) this.frozenBuffers.delete(key);
      throw Error(
        'The frozen WAV for ' +
          track.name +
          ' could not be loaded. Unfreeze the track or restore its project bundle.',
        { cause: error },
      );
    }
  }
  private preparedFrozen = new Map<string, AudioBuffer>();
  private async ready(scenes: string[], onlyTrack?: string, fromBeat?: number) {
    const request = this.request;
    await this.engine.start();
    if (this.engine.mixContext?.sampleRate) {
      if (this.effectCalibration?.sampleRate !== this.engine.mixContext.sampleRate)
        this.effectCalibration = await measureProductionEffectLatency(this.engine.mixContext.sampleRate);
      this.preparedLatencyIncludesTimeline = fromBeat !== undefined;
      this.preparedLatency = this.offlineLatency ?? planStudioLatency(this.session, this.effectCalibration,
        this.preparedLatencyIncludesTimeline ? this.timeline : undefined,
        fromBeat !== undefined ? new Set(this.session.tracks.filter(track => this.useFrozen(track)).map(track => track.id)) : undefined);
    }
    const needed = new Set<string>();
    const recorded = new Map<string, StudioTrack['patch']['userInstrument']>();
    const drumNotes = new Set<number>();
    const textures: SampleClip[] = [];
    for (const t of this.session.tracks) {
      if (onlyTrack && t.id !== onlyTrack) continue;
      if (
        fromBeat !== undefined &&
        this.useFrozen(t)
      ) {
        const id = freezeBufferKey(t.frozen!),
          buffer = await this.loadFreeze(t);
        if (this.frozenBuffers.has(id) && buffer.sampleRate === this.frozenRate) this.preparedFrozen.set(id, buffer);
        continue;
      }
      for (const id of fromBeat !== undefined && t.regions
        ? new Set(
            t.regions.filter((r) => r.startBeat + r.lengthBeats > fromBeat).map((r) => r.sceneId),
          )
        : scenes) {
        const c = t.clips[id];
        if (c?.kind === 'synth' && t.patch.recordedBank && c.phrase.layers.some((l) => l.events.length))
          recorded.set(t.patch.recordedBank, t.patch.userInstrument);
        if (c?.kind === 'sample') {
          needed.add(c.assetId);
          if (c.granular?.enabled && textures.length < 4 && !textures.includes(c)) textures.push(c);
        }
        if (c?.kind === 'drums') {
          for (const note of new Set(drumHits(c).map(hit => hit.note))) {
            const pad = t.drumRack?.find(p => p.note === note);
            if (pad) needed.add(pad.assetId);
            else drumNotes.add(note);
          }
        }
      }
    }
    if (recorded.size && request === this.request) this.retainSongBanks(this.engine.mixContext, this.session.tracks);
    const banks = [...recorded];
    for (let i = 0; i < banks.length; i += 4) {
      await Promise.all(banks.slice(i, i + 4).map(([id, source]) =>
        prepareRecordedBank(this.engine.mixContext, id, source),
      ));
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
    for (const track of this.session.tracks) {
      if ((onlyTrack && track.id !== onlyTrack) || (fromBeat !== undefined && this.useFrozen(track))) continue;
      await this.prepareSourceChannels(track);
    }
    // Warm the first playable regions before starting the transport clock.
    for (const clip of textures) {
      if (request !== this.request) break;
      this.sampleRegion(clip, clip.assetId, clip.slices?.steps.find((step) => step !== null)?.pad, 0);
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
    this.automateReturns(beat);
    const lane = this.arranged && this.session.automation?.find((l) => l.target === 'masterGain');
    if (lane && !this.automationOutput) {
      const dest = this.liveTrackGraph?.alignedOutput ?? this.engine.masterMixInput;
      if (!dest) throw Error('The Studio master output is unavailable.');
      this.automationOutput = this.engine.mixContext.createGain();
      this.automationOutput.connect(dest);
    }
    if (!this.automationOutput) return;
    const param = this.automationOutput.gain,
      base = this.session.masterGain ?? 1;
    if (lane && !this.mixCapture.overrides(lane))
      scheduleMixLane(param, lane, base, beat, this.laneEnd(), this.clock, (b) =>
        this.outputTimeAt(b),
      );
    else {
      const at = this.outputTimeAt(beat);
      param.cancelAndHoldAtTime(at);
      param.setTargetAtTime(base, at, 0.005);
    }
  }
  private applyLane(
    param: AudioParam | undefined,
    lane: MixLane,
    beat: number,
    scale = 1,
    active = this.arranged,
    convert?: (value: number) => number,
    time: (beat: number) => number = b => this.mixTimeAt(b),
  ) {
    if (!param) return;
    const base = mixBase(this.session, lane);
    if (active && !this.mixCapture.overrides(lane))
      scheduleMixLane(
        param,
        lane,
        base,
        beat,
        this.laneEnd(),
        this.clock,
        time,
        scale,
        convert,
      );
    else {
      const at = time(beat);
      param.cancelAndHoldAtTime(at);
      param.setTargetAtTime((convert ? convert(base) : base) * scale, at, 0.006);
    }
  }
  private automateReturns(beat: number) {
    if (!this.returns) return;
    for (const lane of this.session.automation ?? []) {
      if (lane.target === 'delayBeats') {
        const param = this.returns.automationParam('delayBeats');
        this.returns.divisionAutomated = this.arranged && !this.mixCapture.overrides(lane);
        if (this.returns.divisionAutomated)
          scheduleEchoDivision(
            param, lane, mixBase(this.session, lane), beat, this.laneEnd(),
            this.clock, b => this.mixTimeAt(b),
          );
        else {
          const at = this.mixTimeAt(beat);
          param.cancelAndHoldAtTime(at);
          this.returns.setTempo(this.clock.bpmAt(beat), at);
        }
      } else if (isReturn(lane.target))
        this.applyLane(this.returns.automationParam(lane.target), lane, beat, 1, this.arranged, undefined,
          lane.target === 'feedback' ? b => this.mixTimeAt(b) : b => this.outputTimeAt(b));
    }
  }
  private mixStrip(stem: MixStem, track: StudioTrack, beat: number) {
    stem.setSourceChannels?.(this.activeFrozen.has(track.id)
      ? (track.frozen?.sourceChannels ?? 2) : this.sourceChannels(track));
    stem.setDrumRack?.(track.kind === 'drums' && !this.activeFrozen.has(track.id) ? track.drumRack : undefined);
    const lanes = this.arranged
      ? this.session.automation?.filter((lane) => !this.mixCapture.overrides(lane))
      : undefined;
    const gain = lanes?.find((l) => l.trackId === track.id && l.target === 'gain');
    const pan = lanes?.find((l) => l.trackId === track.id && l.target === 'pan');
    const cross = track.route?.side && lanes?.find((l) => l.target === 'crossfader');
    const silent = track.mute || (!track.solo && this.session.tracks.some((t) => t.solo));
    const scale = silent
      ? 0
      : (this.automationOutput ? 1 : (this.session.masterGain ?? 1)) *
        (cross ? 1 : crossfadeGain(track.route, this.session.routing));
    const at = this.mixTimeAt(beat);
    const effectLanes =
      this.session.automation?.filter(
        (lane) => lane.trackId === track.id && (isInsert(lane.target) || isSend(lane.target)),
      ) ?? [];
    const channel =
      track.devices ??
      (this.arranged && effectLanes.some((lane) => isInsert(lane.target))
        ? neutralChannel
        : undefined);
    stem.mix(
      track.gain * scale,
      track.pan,
      this.session.automation?.length ? at : this.latencyPlan?.trackFrames
        ? this.engine.now + this.latencyPlan.trackFrames / this.latencyPlan.sampleRate : undefined,
      channel,
    );
    stem.setLatencyAlignment?.(this.latencyPlan?.trackFrames ?? stem.insertLatencyFrames ?? 0);
    const insertAt = this.insertTimeAt(beat, track.id);
    for (const lane of effectLanes) {
      const target = lane.target;
      if (isSend(target))
        this.applyLane(
          stem.sendParam(target),
          lane,
          beat,
          this.returns?.sendLevel(track.route ?? directRoute) ?? 0,
        );
      if (isInsert(target)) {
        const unitScale = target === 'attack' || target === 'release' ? 0.001 : 1;
        if (target === 'width') {
          stem.widthParams.forEach((p, i) => {
            const coefficient = (width: number) =>
              (1 + ((i === 0 || i === 3 ? 1 : -1) * width) / 100) / 2;
            if (channel?.enabled === false) {
              p.cancelAndHoldAtTime(insertAt);
              p.setValueAtTime(coefficient(100), insertAt);
            } else this.applyLane(p, lane, beat, 1, this.arranged, coefficient, b => this.insertTimeAt(b, track.id));
          });
          continue;
        }
        const param = stem.insertParam(target);
        if (target === 'makeup') {
          const outputTime = (b: number) => this.insertTimeAt(b, track.id) + (channel?.enabled && channel.compressor && this.effectCalibration
            ? this.effectCalibration.compressor / this.effectCalibration.sampleRate : 0);
          if (param && (!channel?.enabled || !channel.compressor)) {
            param.cancelAndHoldAtTime(insertAt);
            param.setValueAtTime(0, insertAt);
          } else this.applyLane(param, lane, beat, 1, this.arranged, (db) => 10 ** (db / 20), outputTime);
          continue;
        }
        if (param && channel?.enabled === false) {
          param.cancelAndHoldAtTime(insertAt);
          param.setValueAtTime(neutralChannel[target] * unitScale, insertAt);
        } else this.applyLane(param, lane, beat, unitScale, this.arranged, undefined, b => this.insertTimeAt(b, track.id));
      }
    }
    if (!gain && !pan && !cross) return;
    const params = stem.mixAutomation(cross ? track.route?.side : undefined),
      end = this.laneEnd();
    const time = (b: number) => this.mixTimeAt(b);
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
  private deviceSampler(trackId: string) {
    return this.arranged ? mixEffectSampler(this.session, trackId, lane => !this.mixCapture.overrides(lane)) : undefined;
  }
  private returns?: ReturnBus;
  private detectorOnly?: string;
  private routeStem(
    stem: MixStem,
    track: StudioTrack,
    beat = Math.max(this.originBeat, this.beatAt(this.engine.now)),
  ) {
    const sends = !!this.session.automation?.some(
      (l) => l.trackId === track.id && isSend(l.target),
    );
    if (!this.returns && (sends || track.route?.group || track.route?.echo || track.route?.room || this.latencyPlan?.busFrames)) {
      const destination =
        this.automationOutput ?? this.liveTrackGraph?.alignedOutput ?? this.engine.masterMixInput;
      if (!destination) return;
      this.returns = new ReturnBus(this.engine.mixContext, destination, this.detectorOnly);
      this.returns.configure(this.session.routing ?? defaultRouting, true);
      this.returns.setLatencyAlignment(this.latencyPlan?.busFrames ?? this.returns.latencyFrames);
      this.returns.setTempo(this.clock.bpmAt(beat), this.engine.now, true);
      this.automateReturns(beat);
    }
    this.returns && stem.setRouting(this.returns, track.route ?? directRoute, sends);
  }
  private strip(track: StudioTrack, at: number) {
    let stem = this.stems.get(track.id);
    if (stem) return stem;
    stem = this.engine.createMixStem(
      (msg) => this.fail(msg),
      this.automationOutput ?? this.liveTrackGraph?.alignedOutput,
    );
    this.stems.set(track.id, stem);
    if (this.liveTrackGraph) stem.attachLiveInsert(this.liveTrackGraph, track.id);
    this.routeStem(stem, track, at);
    if (this.stage) this.attachStage(track.id, stem);
    stem.setTempo(this.clock.bpmAt(at));
    this.mixStrip(stem, track, at);
    if (track.kind === 'synth' && !this.activeFrozen.has(track.id)) {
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
    if (!this.session.tracks.length) throw Error('Add a track before launching a scene.');
    await this.launch({ kind: 'scene', sceneId: id });
  }
  async launchClip(trackId: string, id: string, signal?: AbortSignal) {
    this.scene(id);
    const clip = this.session.tracks.find((t) => t.id === trackId)?.clips[id];
    if (!clip) throw Error('Choose a populated clip.');
    if (signal?.aborted) return false;
    const settings = clip.launch ?? defaultClipLaunch;
    if (settings.mode === 'toggle') {
      if (this.pendingClips.get(trackId)?.sceneId === id ||
          this.queued.some(a => a.kind === 'clip' && a.trackId === trackId && a.sceneId === id)) {
        this.pendingClips.delete(trackId);
        this.queued = this.queued.filter(a => a.kind === 'scene' || a.trackId !== trackId);
        this.updateQueuedAt();
        this.refresh();
        reportLearnAction('clip-launch-used');
        return true;
      }
      if (this.slots.get(trackId)?.sceneId === id && this.planned?.mode === 'scene') {
        const slot = this.slots.get(trackId)!;
        if (this.timeAt(slot.launchedAt) > this.engine.now + EPS)
          this.command({ kind: 'stop', trackId, sceneId: id }, slot.launchedAt);
        else this.queueLaunch({ kind: 'stop', trackId, sceneId: id }, settings.quantize);
        this.refresh();
        reportLearnAction('clip-launch-used');
        return true;
      }
    }
    const pending = { sceneId: id, token: Symbol() };
    this.pendingClips.set(trackId, pending);
    try {
      const accepted = await this.launch({ kind: 'clip', trackId, sceneId: id,
        ...(settings.mode === 'gate' ? { gateSceneId: id } : {}),
        ...(settings.mode === 'repeat' ? { repeatSceneId: id } : {}) },
      () => !signal?.aborted && this.pendingClips.get(trackId) === pending);
      if (accepted) reportLearnAction('clip-launch-used');
      return accepted;
    } finally {
      if (this.pendingClips.get(trackId) === pending) this.pendingClips.delete(trackId);
    }
  }
  /** Releasing a gate before decode or its queued boundary cancels that launch.
   * Gates followed into another slot retain ownership until the original release. */
  releaseClip(trackId: string, sceneId: string) {
    const repeat = this.heldRepeats.get(trackId);
    if (repeat?.sceneId === sceneId) {
      this.heldRepeats.delete(trackId);
      const future = repeat.groups.filter(group => this.timeAt(group.beat) > this.engine.now + EPS);
      for (const group of [...future].reverse()) {
        this.stems.get(trackId)?.cancelScheduleGroup?.(group.group, this.timeAt(group.beat));
        this.sceneCapture.cancelScheduleGroup(group.group);
      }
      if (future.length) {
        const first = future[0];
        const until = repeat.until ?? Infinity, scheduled = this.slots.get(trackId);
        this.slots.set(trackId, first.previous);
        this.history = this.history.map(marker => marker.at >= first.beat - EPS && marker.at < until - EPS
          ? { ...marker, clips: { ...marker.clips, [trackId]: first.previous.sceneId }, phases: { ...marker.phases, [trackId]: first.previous.start } }
          : marker);
        this.planned = this.history.at(-1);
        const end = Math.min(this.cursor, until);
        let from = first.beat;
        while (from < end - EPS) {
          const slot = this.slots.get(trackId), followAt = slot?.followAt ?? Infinity;
          const next = Math.min(end, Math.max(from, followAt));
          this.scheduleWindow(from, next, trackId);
          if (slot && followAt <= next + EPS) this.followSlot(slot, next);
          from = next;
        }
        if (until < Infinity) {
          if (scheduled) this.slots.set(trackId, scheduled); else this.slots.delete(trackId);
        }
      } else if (repeat.until === undefined) {
        const slot = this.slots.get(trackId);
        if (slot && this.timeAt(slot.launchedAt) > this.engine.now + EPS) {
          this.sceneCapture.supersede(slot.launchedAt, trackId, this.session.tracks);
          this.releaseSlot(trackId, slot.launchedAt);
          this.mark(slot.launchedAt, trackId);
        }
      }
    }
    if (this.pendingClips.get(trackId)?.sceneId === sceneId) this.pendingClips.delete(trackId);
    const repeatRelease = repeat?.sceneId === sceneId || this.session.tracks.find(track => track.id === trackId)?.clips[sceneId]?.launch?.mode === 'repeat';
    this.queued = this.queued.filter(a => a.kind === 'scene' || a.trackId !== trackId ||
      (repeatRelease && a.kind === 'stop') ||
      (a.sceneId !== sceneId && a.gateSceneId !== sceneId));
    this.updateQueuedAt();
    const slot = this.slots.get(trackId);
    if (this.planned?.mode === 'scene' && slot?.gateSceneId === sceneId) {
      const settings = this.session.tracks.find(t => t.id === trackId)?.clips[sceneId]?.launch ?? defaultClipLaunch;
      if (this.timeAt(slot.launchedAt) > this.engine.now + EPS) {
        // A look-ahead launch can already have been sent but is not audible yet.
        // cutTrack removes its queued note events at exactly that launch frame.
        this.command({ kind: 'stop', trackId, sceneId: slot.sceneId }, slot.launchedAt);
      } else this.queueLaunch({ kind: 'stop', trackId, sceneId: slot.sceneId }, settings.quantize);
    }
    this.refresh();
  }
  private async launch(action: Action, valid = () => true) {
    const req = this.request;
    const onlyTrack = action.kind === 'clip' ? action.trackId : undefined;
    const follows = action.kind === 'scene' && this.session.scenes.some(scene => scene.follow) ||
      this.session.tracks.some(t => (!onlyTrack || t.id === onlyTrack) && Object.values(t.clips).some(c => c.launch?.follow));
    await this.ready(follows ? this.session.scenes.map(s => s.id) : [action.sceneId], onlyTrack);
    if (req !== this.request || !valid()) return false;
    const timingRestart = !!(this.planned && this.planned.mode !== 'stopped' && this.latencyPlan && this.preparedLatency &&
      this.latencyPlan.signature !== this.preparedLatency.signature);
    if (timingRestart) {
      // Finishing a mixer take restores its source session. That restoration
      // must not replace the already prepared raw-clip plan with the old
      // Arrangement's frozen-source plan.
      const prepared = this.preparedLatency, includesTimeline = this.preparedLatencyIncludesTimeline;
      this.stop();
      this.preparedLatency = prepared;
      this.preparedLatencyIncludesTimeline = includesTimeline;
    }
    this.playbackNotice = undefined;
    if (!this.planned || this.planned.mode === 'stopped') {
      this.begin(action.sceneId, 'scene', action.kind === 'clip' ? action.trackId : undefined);
      if (action.kind === 'clip' && action.gateSceneId) {
        const slot = this.slots.get(action.trackId);
        if (slot) slot.gateSceneId = action.gateSceneId;
      }
      if (action.kind === 'clip' && action.repeatSceneId) this.startRepeat(action.trackId, action.repeatSceneId, this.originBeat);
      if (timingRestart) {
        this.playbackNotice = 'The source timing changed. The previous transport finished and this Session launch restarted on a new clock.';
        this.publish({ ...this.snapshot, error: this.playbackNotice });
      }
      return true;
    }
    const grid = action.kind === 'clip'
      ? this.session.tracks.find(t => t.id === action.trackId)?.clips[action.sceneId]?.launch?.quantize ?? 4
      : 4;
    this.queueLaunch(action, grid);
    return true;
  }
  stopClip(trackId: string) {
    if (this.planned?.mode !== 'scene')
      throw Error('Launch a Session clip or scene before stopping a slot.');
    const sceneId = this.slots.get(trackId)?.sceneId ??
      this.queued.find(action => action.kind === 'clip' && action.trackId === trackId)?.sceneId;
    if (sceneId) this.queueLaunch({ kind: 'stop', trackId, sceneId });
  }
  private updateQueuedAt() {
    this.queuedAt = Math.min(...this.queued.map(a => a.at), Infinity);
  }
  private queueLaunch(action: Action, grid: LaunchGrid = 4) {
    const next = nextLaunchBeat(this.beatAt(this.engine.now), grid, this.beatAt(this.engine.now + 0.005));
    if (action.kind === 'scene') this.queued = [];
    else this.queued = this.queued.filter(a => a.kind === 'scene' || a.trackId !== action.trackId);
    if (next < this.cursor - EPS) {
      this.sceneCapture.supersede(next, action.kind === 'scene' ? undefined : action.trackId,
        this.session.tracks);
      // The future slot may already have stopped and disappeared from `slots`.
      // Retire its scheduled events before rebuilding the superseding window.
      for (const [id, stem] of this.stems)
        if (action.kind === 'scene' || id === action.trackId) stem.cut(this.timeAt(next));
      this.command(action, next);
      this.scheduleWindow(next, this.cursor, action.kind !== 'scene' ? action.trackId : undefined);
    } else {
      this.queued.push({ ...action, at: next });
    }
    this.updateQueuedAt();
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
    if (
      !Number.isInteger(startStep) ||
      startStep < 0 ||
      (startStep !== 0 && !this.session.arrangement[startStep])
    )
      throw Error('Choose an existing arrangement section.');
    const beat = this.session.arrangement
      .slice(0, startStep)
      .reduce(
        (sum, step) => sum + stepBeats(step, this.scene(step.sceneId).bars) * step.repeats,
        0,
      );
    await this.playFromBeat(beat);
  }
  async playFromBeat(startBeat: number) {
    if (this.sceneCapture.active)
      throw Error('Finish or cancel scene capture before playing the arrangement.');
    const session = this.session;
    const clock = new ArrangementClock(studioTempoMap(session, this.tempo));
    const scoreEnd = arrangementEndBeat(session);
    const audioEnd = Math.max(this.offlineEndSeconds, linkedTimelineSeconds(this.timeline));
    if (
      !Number.isFinite(startBeat) ||
      startBeat < 0 ||
      startBeat >= Math.max(scoreEnd, clock.beatAt(audioEnd))
    )
      throw Error('Choose a beat inside the arrangement. Add a scene, region or audio take first.');
    let phaseStart = 0,
      startStep = -1,
      repeat = 1;
    if (startBeat < scoreEnd)
      for (const [index, step] of session.arrangement.entries()) {
        const pass = stepBeats(step, this.scene(step.sceneId).bars),
          end = phaseStart + pass * step.repeats;
        if (startBeat < end - EPS) {
          const before = Math.floor((startBeat - phaseStart + EPS) / pass);
          phaseStart += before * pass;
          repeat = before + 1;
          startStep = index;
          break;
        }
        phaseStart = end;
      }
    const sceneId = session.arrangement[startStep]?.sceneId ?? session.scenes[0].id;
    const req = ++this.request;
    const sources = new Set(
      session.arrangement.slice(Math.max(0, startStep)).map((s) => s.sceneId),
    );
    await this.ready([...sources], undefined, startBeat);
    if (req !== this.request) return;
    if (this.session !== session) throw Error('The arrangement changed. Start playback again.');
    const elapsed = clock.secondsAt(startBeat);
    const launch = (lead: number) =>
      this.begin(sceneId, 'arrangement', undefined, lead, startBeat, startStep, repeat, phaseStart);
    if (!this.timeline || elapsed >= linkedTimelineSeconds(this.timeline)) {
      launch(0.04);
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
      launch(0.12);
      this.linearPlayer = linear;
      linear.setLevel(this.automationOutput ? 1 : (this.session.masterGain ?? 1));
      let timelineOutput: AudioNode | undefined = this.automationOutput;
      if (this.liveTrackGraph && this.automationOutput) {
        const input = this.engine.mixContext.createGain();
        this.timelineRackTap = { input, disconnect: this.liveTrackGraph.connect(input, this.automationOutput) };
        timelineOutput = input;
      }
      linear.startPrepared(this.originTime, timelineOutput, {
        alignmentFrames: this.latencyPlan?.totalFrames ?? linear.latencyFrames,
        externalDelaySeconds: this.nativeDelay,
      });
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
    repeat = 1,
    phaseStart = startBeat,
  ) {
    const prepared = this.preparedLatency, includesTimeline = this.preparedLatencyIncludesTimeline;
    this.stop(false);
    this.preparedLatency = this.latencyPlan = prepared;
    this.preparedLatencyIncludesTimeline = this.latencyIncludesTimeline = includesTimeline;
    this.stage?.setMonitorDelay(this.monitorDelay);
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
      if (mode === 'arrangement' && this.allowFreeze)
        for (const track of this.session.tracks) {
          if (!track.frozen || !this.useFrozen(track)) continue;
          const buffer = this.preparedFrozen.get(freezeBufferKey(track.frozen));
          if (!buffer) continue;
          this.activeFrozen.add(track.id);
          this.strip(track, startBeat).playFrozen(
            buffer,
            this.originTime,
            this.clock.secondsAt(startBeat),
            this.printCutSeconds,
          );
        }
      this.enter(
        sceneId,
        mode,
        startBeat,
        mode === 'arrangement' ? startStep : -1,
        repeat,
        onlyTrack,
        false,
        phaseStart,
      );
      if (mode === 'arrangement') this.syncRegions(startBeat);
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
    const source = track.clips[sceneId],
      clip = source && soundedClip(source, this.session.grooves, this.session.grooveAmount),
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
      track.clips[old.sceneId] && canContinue(
        soundedClip(track.clips[old.sceneId], this.session.grooves, this.session.grooveAmount), clip, at - old.start)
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
    const pattern = makePattern(clip, this.scene(sceneId).bars, this.checkBpm, { arranged, linkedIn });
    // Empty launch slots still report their position. They need no audio graph.
    if (pattern.items.length) {
      const stem = this.strip(track, at);
      if (old && !linkedIn && clip.kind === 'synth') stem.setPatch(track.patch, this.timeAt(at));
      if (clip.kind === 'drums') this.drumBank();
    }
    this.slots.set(track.id, {
      trackId: track.id,
      sceneId,
      clip,
      token: linkedIn ? old!.token : ++this.token,
      arranged,
      fromArrangement,
      start: at,
      launchedAt: at,
      ...(!fromArrangement && clip.launch?.follow
        ? { followAt: at + clip.launch.follow.afterBeats } : {}),
      pattern,
    });
  }
  private releaseSlot(id: string, beat: number, natural = false) {
    const old = this.slots.get(id);
    if (!old) return;
    const time = this.timeAt(beat);
    this.stems.get(id)?.cut(time,natural);
    if (old.fromArrangement && this.hardware)
      this.hardware.cutAt(id, this.hardwareTime.at(this.engine.mixContext, time));
    this.slots.delete(id);
  }
  private sendSlotEvent(slot: Slot, event: PerformanceEvent, time: number) {
    this.stems.get(slot.trackId)!.event(event, time);
    if (slot.fromArrangement && this.hardware)
      this.hardware.event(slot.trackId, event, this.hardwareTime.at(this.engine.mixContext, time));
  }
  private sampleItem(
    slot: Slot,
    item: Extract<Item, { asset: string }>,
    base: number,
    beat: number,
  ) {
    const clip = slot.clip;
    if (clip.kind !== 'sample') return;
    const time = this.timeAt(beat);
    const elapsed = Math.max(0, time - this.timeAt(base + item.beat));
    const region = this.sampleRegion(clip, item.asset, item.pad, elapsed);
    if (!region || region.remaining <= 0) return;
    this.stems.get(slot.trackId)!.sample(region.buffer, time, (clip.gain ?? 1) * (item.velocity ?? 1),
      this.timeAt(base + slot.pattern.length) - time, region.offset, region.remaining, region.speed,
      undefined, undefined, region.loop);
  }
  private seekSlot(trackId: string, origin: number, beat: number) {
    const slot = this.slots.get(trackId);
    if (!slot) return;
    slot.start = origin;
    const { length, span, items } = slot.pattern;
    const last = Math.floor((beat - origin + EPS) / length);
    // Phrases can spill one cycle beyond the wrap. Sources have independent
    // identities per cycle, including when the same key is still held.
    const first = Math.max(0, last - 1);
    let chased = 0;
    for (let cycle = first; cycle <= last; cycle++) {
      const base = origin + cycle * length,
        offset = beat - base;
      if (offset <= EPS) continue;
      if (slot.clip.kind === 'synth' && (cycle === last || offset <= span + EPS))
        for (const layer of slot.clip.phrase.layers) {
          for (const event of chaseLayer(layer, offset, songCycle(base, length))) {
            if (++chased > 2048)
              throw Error('Too many held notes or controls at this source offset. Choose an earlier beat or thin the source.');
            const source =
              slot.token + '/' + cycle + '/' + JSON.stringify([layer.id, event.source]);
            this.sendSlotEvent(slot, { ...event, source }, this.timeAt(beat));
          }
        }
      if (slot.clip.kind === 'sample' && cycle === last)
        for (const item of items)
          if ('asset' in item && item.beat < offset - EPS) this.sampleItem(slot, item, base, beat);
    }
  }
  private syncRegions(beat: number) {
    let changed = false;
    for (const track of this.session.tracks) {
      if (!track.regions || this.activeFrozen.has(track.id)) continue;
      const r = beat < this.scoreEnd - EPS ? regionAt(track.regions, beat) : undefined;
      const old = this.slots.get(track.id);
      if (!r) {
        if (old) {
          this.releaseSlot(track.id, beat, beat >= this.scoreEnd - EPS);
          changed = true;
        }
        continue;
      }
      if (old?.region === r) continue;
      const origin = r.startBeat - (r.offsetBeats ?? 0) -
        (r.priorCycle ? linearRegionLength(this.session, track, r.sceneId) : 0);
      const fromHead = Math.abs(origin - beat) < EPS;
      this.assign(track, r.sceneId, beat, fromHead && !r.restart, fromHead && !r.restart, true);
      const slot = this.slots.get(track.id);
      if (slot) {
        slot.region = r;
        if (!fromHead) this.seekSlot(track.id, origin, beat);
      }
      changed = true;
    }
    if (changed) this.mark(beat);
  }
  private mark(at: number, onlyTrack?: string) {
    if (!this.planned) return;
    const marker = {
      ...this.planned,
      at,
      clips: Object.fromEntries([...this.slots].map(([id, s]) => [id, s.sceneId])),
      phases: Object.fromEntries([...this.slots].map(([id, s]) => [id, s.start])),
    };
    if (onlyTrack && this.history.some(item => item.at > at + EPS)) {
      // An immediate command can supersede sound already in look-ahead. Keep
      // unrelated tracks' future markers and do not display them prematurely.
      const previous = this.history.filter(item => item.at <= at + EPS).at(-1) ?? marker;
      const updateTrack = (item: Marker): Marker => {
        const clips = { ...item.clips }, phases = { ...item.phases };
        if (marker.clips[onlyTrack]) {
          clips[onlyTrack] = marker.clips[onlyTrack]; phases[onlyTrack] = marker.phases[onlyTrack];
        } else { delete clips[onlyTrack]; delete phases[onlyTrack]; }
        return { ...item, clips, phases };
      };
      this.history = [...this.history.filter(item => item.at < at - EPS),
        { ...updateTrack(previous), at },
        ...this.history.filter(item => item.at > at + EPS).map(updateTrack)];
      this.planned = this.history.at(-1);
      return;
    }
    this.planned = marker;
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
    phaseStart = at,
  ) {
    const scene = this.scene(sceneId);
    this.sceneFollow = mode === 'scene' && !onlyTrack && scene.follow
      ? { sceneId, at: at + scene.follow.afterBeats } : undefined;
    const section = mode === 'arrangement' ? this.session.arrangement[step] : undefined;
    const keepSlot = continueSame && !(repeat === 1 && section?.launch === 'restart');
    for (const t of this.session.tracks) {
      if (this.activeFrozen.has(t.id)) continue;
      if ((onlyTrack && t.id !== onlyTrack) || (mode === 'arrangement' && t.regions)) continue;
      if (mode === 'arrangement' && !section) {
        this.releaseSlot(t.id, at, !this.session.arrangement[this.planned?.step ?? -1]?.launch);
        continue;
      }
      this.assign(
        t,
        sceneId,
        at,
        keepSlot,
        mode === 'arrangement' && !section?.launch,
        mode === 'arrangement',
      );
      if (at > phaseStart + EPS) this.seekSlot(t.id, phaseStart, at);
    }
    this.planned = { sceneId, at, start: phaseStart, mode, step, repeat, clips: {}, phases: {} };
    this.phaseEnd =
      mode === 'arrangement'
        ? section
          ? Math.min(phaseStart + stepBeats(section, scene.bars), this.sceneEnd)
          : this.songEnd
        : phaseStart + scene.bars * 4;
    if (mode === 'scene') this.sceneCapture.launched(sceneId, at, this.clock.bpmAt(at), onlyTrack);
    this.mark(at);
  }
  private releaseFrozen(id: string, beat: number) {
    if (!this.activeFrozen.delete(id)) return;
    const stem = this.stems.get(id),
      track = this.session.tracks.find((t) => t.id === id);
    stem?.stopFrozen(this.timeAt(beat));
    if (stem && track?.kind === 'synth') {
      stem.setPatch(track.patch, this.timeAt(beat));
      this.patches.set(id, track.patch);
    }
  }
  private command(action: Action, beat: number) {
    if (action.kind === 'scene') {
      for (const id of this.heldRepeats.keys()) this.endRepeat(id, beat);
      if (this.arranged) {
        const at = this.timeAt(beat);
        if (this.deviceClock) this.deviceClock.finish(this.hardwareTime.at(this.engine.mixContext, at));
        if (this.hardware) this.hardware.finish(this.hardwareTime.at(this.engine.mixContext, at));
        // A launch can replace a bar already in look-ahead. Supersede any old
        // conductor changes queued after the launch on the same audio frame.
        this.clock.changes(beat, this.cursor + EPS, (p) => {
          this.returns?.setTempo(this.tempo, this.mixTimeAt(p.beat));
          for (const [id, stem] of this.stems) stem.setTempo(this.tempo, this.timeAt(p.beat), this.insertTimeAt(p.beat, id));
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
        this.returns?.setTempo(this.tempo, this.mixTimeAt(beat));
        for (const [id, stem] of this.stems) stem.setTempo(this.tempo, at, this.insertTimeAt(beat, id));
      }
      this.linearPlayer?.dispose(this.timeAt(beat));
      this.linearPlayer = undefined;
      for (const id of this.activeFrozen) this.releaseFrozen(id, beat);
      this.enter(action.sceneId, 'scene', beat, -1, 1);
    } else {
      const track = this.session.tracks.find((t) => t.id === action.trackId);
      if (!track) return;
      if (!action.fromFollow && !action.repeatGroup) this.endRepeat(track.id, beat);
      if (action.kind === 'stop') {
        const active = this.slots.get(track.id);
        const heard = this.history.filter(marker => marker.at <= beat + EPS).at(-1)?.clips[track.id];
        if (active || heard) {
          this.sceneCapture.launched(active?.sceneId ?? heard!, beat, this.clock.bpmAt(beat), track.id, true);
          this.releaseSlot(track.id, beat);
        }
        this.mark(beat, track.id);
        return;
      }
      if (!track.clips[action.sceneId]) return;
      this.releaseFrozen(track.id, beat);
      const old = this.slots.get(track.id);
      const legato = !action.repeatGroup && !this.arranged && track.clips[action.sceneId].launch?.legato;
      const heard = this.history.filter(marker => marker.at <= beat + EPS).at(-1);
      const oldStart = heard?.phases[track.id] ?? (old && old.launchedAt <= beat + EPS ? old.start : undefined);
      const oldPhase = legato && oldStart !== undefined ? Math.max(0, beat - oldStart) : 0;
      this.assign(track, action.sceneId, beat);
      const slot = this.slots.get(track.id);
      const offset = slot ? oldPhase % slot.pattern.length : 0;
      const priorCycle = !!(slot && slot.clip.kind === 'synth' && oldPhase >= slot.pattern.length);
      if (slot) {
        slot.gateSceneId = action.gateSceneId;
        slot.scheduleGroup = action.repeatGroup;
        if (offset > EPS || priorCycle)
          this.seekSlot(track.id, beat - offset - (priorCycle ? slot.pattern.length : 0), beat);
      }
      this.sceneCapture.launched(action.sceneId, beat, this.clock.bpmAt(beat), track.id, false,
        offset, priorCycle, action.repeatGroup);
      if (action.repeatSceneId && !action.repeatGroup) this.startRepeat(track.id, action.repeatSceneId, beat);
      this.mark(beat, track.id);
    }
  }
  private nextFollowAt() {
    if (this.planned?.mode !== 'scene') return Infinity;
    return Math.min(this.sceneFollow?.at ?? Infinity,
      ...[...this.slots.values()].map(slot => slot.followAt ?? Infinity),
      ...[...this.heldRepeats.values()].map(repeat => repeat.nextAt), Infinity);
  }
  private startRepeat(trackId: string, sceneId: string, beat: number) {
    const grid = this.session.tracks.find(track => track.id === trackId)?.clips[sceneId]?.launch?.quantize ?? 4;
    const interval = repeatInterval(grid);
    this.heldRepeats.set(trackId, { sceneId, interval, nextAt: beat + interval, groups: [] });
  }
  private endRepeat(trackId: string, beat: number) {
    const repeat = this.heldRepeats.get(trackId);
    if (!repeat) return;
    repeat.nextAt = Infinity;
    repeat.until = Math.min(repeat.until ?? Infinity, beat);
  }
  private followSlot(slot: Slot, beat: number) {
    delete slot.followAt;
    const settings = slot.clip.launch?.follow;
    const track = this.session.tracks.find(t => t.id === slot.trackId);
    if (!settings || !track || this.slots.get(track.id) !== slot) return;
    const all = this.session.scenes.map(scene => scene.id);
    const index = all.indexOf(slot.sceneId);
    let first = index, last = index;
    while (first > 0 && track.clips[all[first - 1]]) first--;
    while (last + 1 < all.length && track.clips[all[last + 1]]) last++;
    const count = this.followCounts.get(track.id) ?? 0;
    this.followCounts.set(track.id, count + 1);
    const target = followDestination(settings, all.slice(first, last + 1), slot.sceneId, track.id, count,
      all.filter(id => !!track.clips[id]));
    if (target === undefined) return;
    if (target === null) this.endRepeat(track.id, beat);
    this.command({ kind: target === null ? 'stop' : 'clip', trackId: track.id, fromFollow: true,
      sceneId: target ?? slot.sceneId, ...(slot.gateSceneId ? { gateSceneId: slot.gateSceneId } : {}) }, beat);
    if (chosenFollowAction(settings, track.id, count) === 'jump') reportLearnAction('clip-jump-used');
  }
  private follow(beat: number) {
    if (this.planned?.mode !== 'scene') return;
    if (this.sceneFollow && this.sceneFollow.at <= beat + EPS) {
      const scene = this.scene(this.sceneFollow.sceneId), settings = scene.follow;
      this.sceneFollow = undefined;
      if (settings) {
        const count = this.sceneFollowCounts.get(scene.id) ?? 0;
        this.sceneFollowCounts.set(scene.id, count + 1);
        const target = followDestination(settings, this.session.scenes.map(s => s.id), scene.id, 'scene/' + scene.id, count);
        if (target !== undefined) {
          if (target === null) {
            for (const id of this.heldRepeats.keys()) this.endRepeat(id, beat);
            for (const slot of [...this.slots.values()]) this.command({ kind: 'stop', trackId: slot.trackId, sceneId: slot.sceneId }, beat);
          } else this.command({ kind: 'scene', sceneId: target }, beat);
          reportLearnAction('scene-follow-used');
          return;
        }
      }
    }
    // Work from a snapshot: replacing one slot must not evaluate the new clip a
    // second time on the same boundary, even in a one-clip cyclic group.
    for (const slot of [...this.slots.values()]) {
      if (slot.followAt === undefined || slot.followAt > beat + EPS) continue;
      if ((this.heldRepeats.get(slot.trackId)?.nextAt ?? Infinity) <= beat + EPS) continue;
      this.followSlot(slot, beat);
    }
    for (const [trackId, repeat] of this.heldRepeats) {
      if (repeat.nextAt > beat + EPS) continue;
      const previous = this.slots.get(trackId);
      repeat.nextAt = beat + repeat.interval;
      if (!previous) continue;
      const group = 'repeat/' + ++this.repeatSequence;
      repeat.groups = repeat.groups.filter(item => this.timeAt(item.beat) > this.engine.now + EPS);
      repeat.groups.push({ group, beat, previous: { ...previous } });
      const run = () => this.command({ kind: 'clip', sceneId: repeat.sceneId, trackId,
        repeatGroup: group, repeatSceneId: repeat.sceneId, fromFollow: true }, beat);
      const stem = this.stems.get(trackId);
      if (stem?.withScheduleGroup) stem.withScheduleGroup(group, run); else run();
      reportLearnAction('clip-repeat-used');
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
        if (p.step >= 0 && step && beat < this.sceneEnd - EPS)
          this.enter(
            step.sceneId,
            'arrangement',
            beat,
            idx,
            again ? p.repeat + 1 : 1,
            undefined,
            step.sceneId === p.sceneId,
          );
        else if (beat < this.songEnd - EPS) {
          this.enter(p.sceneId, 'arrangement', beat, -1, 1);
        } else {
          // A recorded Stop retires the playing voices at the captured instant.
          for (const stem of this.stems.values()) stem.cut(this.timeAt(beat), !current?.launch);
          if (this.deviceClock) {
            this.deviceClock.finish(this.hardwareTime.at(this.engine.mixContext, this.timeAt(beat)));
          }
          if (this.hardware)
            this.hardware.finish(this.hardwareTime.at(this.engine.mixContext, this.timeAt(beat)));
          this.planned = { ...p, mode: 'stopped' };
          this.mark(beat);
          const tailEnd = this.clock.beatAt(this.clock.secondsAt(beat) + 14);
          this.returns?.scheduleEffects(this.clock, beat, tailEnd, b => this.mixTimeAt(b));
          for (const [id, stem] of this.stems)
            stem.scheduleEffects?.(this.clock, beat, tailEnd, b => this.insertTimeAt(b, id), this.deviceSampler(id), b => this.timeAt(b));
          this.phaseEnd = Infinity;
        }
      } else {
        // Independently launched slots keep playing their chosen cells. Refresh
        // edited patterns on the downbeat without resetting unaffected tracks.
        for (const t of this.session.tracks) {
          const slot = this.slots.get(t.id);
          const source = slot && t.clips[slot.sceneId];
          if (slot && (!source || soundedClip(source, this.session.grooves, this.session.grooveAmount) !== slot.clip)) {
            this.assign(t, slot.sceneId, beat, true);
            const replacement = this.slots.get(t.id);
            if (replacement) replacement.gateSceneId = slot.gateSceneId;
          }
        }
        this.planned = { ...p, start: beat, repeat: p.repeat + 1 };
        this.phaseEnd = beat + this.scene(p.sceneId).bars * 4;
        this.mark(beat);
      }
    }
    this.follow(beat);
    if (beat >= this.queuedAt - EPS) {
      const due = this.queued.filter(a => a.at <= beat + EPS);
      this.queued = this.queued.filter(a => a.at > beat + EPS);
      this.updateQueuedAt();
      for (const a of due) this.command(a, beat);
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
        this.returns?.setTempo(mark.bpm, this.mixTimeAt(mark.beat));
        for (const [id, stem] of this.stems) stem.setTempo(mark.bpm, at, this.insertTimeAt(mark.beat, id));
      });
    for (const [id, stem] of this.stems)
      if (!onlyTrack || id === onlyTrack)
        stem.scheduleEffects?.(this.clock, from, to, beat => this.insertTimeAt(beat, id), this.deviceSampler(id), beat => this.timeAt(beat));
    this.returns?.scheduleEffects(this.clock, from, to, beat => this.mixTimeAt(beat));
    for (const slot of this.slots.values()) {
      if (!slot.pattern.items.length || (onlyTrack && onlyTrack !== slot.trackId)) continue;
      const stem = this.stems.get(slot.trackId)!;
      const schedule = () => {
      const drumRack = slot.clip.kind === 'drums' ? this.session.tracks.find(t => t.id === slot.trackId)?.drumRack : undefined;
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
              this.sendSlotEvent(slot, { ...event, source }, time);
            }
          } else if ('drum' in item) {
            const pad = drumRack?.find(p => p.note === item.drum);
            const hit = stem.percussion(
              pad ? this.sourceBuffer(pad.assetId) : this.kit!.sample(item.drum),
              time,
              item.level * (pad?.gain ?? 1),
              item.timed || pad ? item.drum : undefined,
              item.drum,
              pad,
            );
            if (hit && !this.manualClock && pad?.devices?.enabled && item.level * pad.gain > 0)
              reportLearnAction('drum-pad-effects-played');
          } else this.sampleItem(slot, item, start, start + item.beat);
        }
      }
      };
      if (stem.withScheduleGroup) stem.withScheduleGroup(slot.scheduleGroup, schedule); else schedule();
    }
  }
  private tick() {
    try {
      if (this.engine.state !== 'running') {
        this.stop();
        return;
      }
      const now = this.audibleBeat();
      const horizon = this.engine.now + AHEAD;
      let end = this.beatAt(horizon);
      const linearState = this.linearPlayer?.getSnapshot();
      if (linearState?.error) throw Error(linearState.error);
      if (this.planned?.mode !== 'stopped' && this.engine.now - this.timeAt(this.cursor) > 0.45) {
        this.fail('Studio playback was interrupted. Press Play to restart on a downbeat.');
        return;
      }
      while (this.cursor < end - EPS && this.planned?.mode !== 'stopped') {
        const edge = this.nextRegionEdge(this.cursor);
        const followAt = this.nextFollowAt();
        const next = Math.min(end, this.phaseEnd, this.queuedAt, edge, followAt);
        this.scheduleWindow(this.cursor, next);
        this.cursor = next;
        if (next >= this.phaseEnd - EPS || next >= this.queuedAt - EPS || next >= followAt - EPS) {
          this.boundary(next);
          end = this.beatAt(horizon);
        }
        if (this.arranged && this.planned?.mode === 'arrangement' && next >= edge - EPS)
          this.syncRegions(next);
      }
      this.advanceMixCapture();
      this.refresh();
      if (this.planned?.mode === 'stopped' && now >= this.planned.at - EPS) {
        if (linearState?.state === 'playing') return;
        this.linearPlayer?.dispose();
        this.linearPlayer = undefined;
        clearInterval(this.timer);
        this.timer = undefined;
        this.finishMixCapture('Song ended.');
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
  private queuedSlot() {
    const command = this.queued.at(-1);
    return command && command.kind !== 'scene' ? command : undefined;
  }
  private audibleBeat() {
    return Math.max(this.originBeat, this.beatAt(this.engine.now - this.monitorDelay));
  }
  private refresh() {
    const now = this.audibleBeat();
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
      sceneId: active.mode === 'arrangement' && active.step < 0 ? null : active.sceneId,
      queuedSceneId: this.queued.at(-1)?.sceneId ?? null,
      queuedSlot: this.queuedSlot(),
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
      error: this.playbackNotice ?? null,
    });
  }
  /** Render a private snapshot. The explicit tail and time origin are identical
   * for the master and every stem, even when rendering a silent opening scene. */
  async renderArrangement(options: RenderOptions = {}): Promise<Blob> {
    if (this.rendering) throw Error('Another offline export is still running.');
    options.signal?.throwIfAborted();
    const snapshot = {
      state: this.session, bpm: this.tempo, timeline: this.timeline, cached: new Map(this.cached),
    };
    // A completed OfflineAudioContext has no close() method. Retire its worklet
    // execution environment by removing its owning document after each render.
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = 'Offline audio renderer';
    this.rendering = true;
    try {
      const Context = await loadRenderDocument(frame, options.signal);
      options.signal?.throwIfAborted();
      if (Context && Context !== OfflineAudioContext) {
        try {
          return await this.renderInContext(options, Context, snapshot);
        } catch (error) {
          if (!(error instanceof RenderDocumentPolicyError)) throw error;
        }
      }
      // Restrictive embeds can block the child or its worklet module loads.
      // Retry only child setup failures, before any offline playback begins.
      frame.remove();
      options.signal?.throwIfAborted();
      return await this.renderInContext(options, OfflineAudioContext, snapshot);
    } finally {
      frame.remove();
      this.rendering = false;
    }
  }

  private async renderInContext(
    options: RenderOptions,
    Context: typeof OfflineAudioContext,
    snapshot: { state: StudioState; bpm: number; timeline?: TimelineState; cached: StudioPlayback['cached'] },
  ): Promise<Blob> {
    const { state, bpm, timeline } = snapshot;
    const rate = BOUNCE_RATE;
    const tail = options.tailSeconds ?? 4;
    if (!Number.isFinite(tail) || tail < 0 || tail > 12)
      throw Error('Choose a render tail between 0 and 12 seconds.');
    if (!arrangementEndBeat(state) && !linkedTimelineSeconds(timeline, true))
      throw Error('Add a scene, region or audio take to the arrangement first.');
    if (options.trackId && !state.tracks.some((t) => t.id === options.trackId))
      throw Error('Choose an existing stem.');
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
    if (options.timelineClip && (!single || !options.range || tail !== 0))
      throw Error('Choose one track and a range without an effects tail for a consolidated clip.');
    const clockFrames = bounceFrames(duration);
    const originalFrames = options.timelineClip ? Math.round(duration * rate) : clockFrames;
    const calibration = await measureProductionEffectLatency(rate);
    const latency = planStudioLatency(options.freezeSource ? { ...state, routing: undefined,
      tracks: state.tracks.filter(track => track.id === options.trackId).map(track => ({ ...track, devices: undefined })) } : state,
    calibration, !options.freezeSource && !options.trackId && !options.groupId ? timeline : undefined,
    options.freezeSource ? undefined : new Set(state.tracks.filter(track =>
      freezeActive(state, track, bpm) && (!options.range || track.frozen?.nativeInsert)).map(track => track.id)));
    const frames = originalFrames + latency.totalFrames;
    let offline: OfflineAudioContext;
    try {
      offline = new Context(1, frames, rate);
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
    let scoped = single
      ? {
          ...state,
          masterGain: 1,
          automation: state.automation?.filter(
            (l) =>
              (l.trackId && selectedTrackIds.has(l.trackId)) ||
              isReturn(l.target) ||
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
    const raw = options.freezeSource ? offline.createGain() : undefined;
    if (raw) {
      if (!options.trackId || options.groupId || options.timelineTrackId || options.range)
        throw Error('Choose one complete instrument track to freeze.');
      scoped = {
        ...scoped,
        automation: undefined,
        routing: undefined,
        tracks: scoped.tracks
          .filter((t) => t.id === options.trackId)
          .map((t) => ({
            ...t,
            frozen: undefined,
            devices: undefined,
            route: undefined,
            gain: 1,
            pan: 0,
            mute: false,
            solo: false,
          })),
      };
    }
    const trackBus = options.timelineClip ? offline.createGain() : limiter;
    let fault = '';
    const virtual: StudioAudio = {
      get now() {
        return offline.currentTime;
      },
      state: 'running',
      mixContext: offline,
      masterMixInput: raw ?? trackBus,
      start: async () => {},
      onPanic: () => () => {},
      createMixStem: (_fault, destination) =>
        new MixStem(offline, destination ?? raw ?? trackBus, (message) => {
          fault = message;
        }, false, !!raw),
    };
    const player = new StudioPlayback(virtual, true);
    player.offlineLatency = latency;
    player.detectorOnly = keyGroup;
    if(raw)player.sourceScoreEnd=arrangementEndBeat(state);
    player.allowFreeze = !raw;
    // A scoped stem/range can have a shorter conductor than the complete score.
    // Validate the source identity against the original session before scoping.
    player.offlineFrozen = new Set(state.tracks.filter((track) =>
      freezeActive(state, track, bpm) && (!options.range || track.frozen?.nativeInsert),
    ).map((track) => track.id));
    if (options.range && options.range.end < arrangementEndBeat(state))
      player.printCutSeconds = window.endSeconds;
    player.offlineEndSeconds = window.endSeconds;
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
              endBeat: Math.min(selection.end, arrangementEndBeat(scoped)) || undefined,
            },
          }
        : scoped,
    );
    player.setTempo(bpm);
    player.cached = new Map(snapshot.cached);
    const abort = () => {
      if (options.signal?.aborted) throw new DOMException('Render cancelled.', 'AbortError');
    };
    let render: Promise<AudioBuffer> | undefined;
    let capture: BounceCapture | undefined;
    let linear: RenderStream | undefined;
    let takeGraph: TimelineAudioGraph | undefined;
    let takeAlignment: LatencyPad | undefined;
    const takeBus = offline.createGain();
    takeBus.gain.value = single ? 1 : (state.masterGain ?? 1);
    takeBus.connect(trackBus);
    let takeFrame = 0;
    let takeTailScheduled = false;
    const queueTakes = async () => {
      if (!linear) return;
      const last = Math.min(linear.total, Math.ceil(window.endSeconds * rate));
      while (takeFrame < last && takeFrame / rate < offline.currentTime + 0.25) {
        const count = Math.min(16384, last - takeFrame);
        const pcm = takeGraph ? await linear.readTracks(takeFrame, count) : await linear.read(takeFrame, count);
        abort();
        if (takeGraph) takeGraph.queue(pcm as import('../timeline/dsp').TrackPCM, takeFrame, count, takeFrame / rate);
        else queuePCM(offline, takeAlignment?.input ?? takeBus, pcm as import('../timeline/dsp').Stereo, takeFrame / rate);
        takeFrame += count;
      }
      if (takeGraph && !takeTailScheduled && takeFrame >= last && last < frames) {
        takeGraph.schedule(last, frames - last, last / rate);
        takeTailScheduled = true;
      }
    };
    const cancelTakes = () => linear?.close();
    const confirmQueuedEvents = () =>
      Promise.all(
        [...player.stems.values()].map((stem) => stem.confirmQueuedEvents(options.signal)),
      );
    try {
      abort();
      options.onProgress?.(0);
      if (timeline && linearDuration && !options.trackId && !options.groupId) {
        linear = new RenderStream(timeline, options.timelineTrackId);
        options.signal?.addEventListener('abort', cancelTakes, { once: true });
      }
      if (!offline.audioWorklet)
        throw Error(
          'Offline AudioWorklet is unavailable. Use Record WAV or a standalone Chrome or Edge tab.',
        );
      await Promise.all([
        offline.audioWorklet.addModule(new URL('../audio/instrument.js', import.meta.url).href),
        offline.audioWorklet.addModule(bounceModule),
        registerProductionEffects(offline),
        ...(state.routing?.groups.some((g) => g.duck)
          ? [offline.audioWorklet.addModule(new URL('../audio/ducker.js', import.meta.url).href)]
          : []),
      ]);
      abort();
      if (timeline && linear && needsTimelineGraph(timeline, options.timelineTrackId)) {
        takeGraph = new TimelineAudioGraph(offline, timeline, takeBus, options.timelineTrackId);
        takeGraph.setLatencyAlignment(latency.totalFrames);
      } else if (linear && latency.totalFrames) {
        takeAlignment = new LatencyPad(offline, takeBus);
        takeAlignment.setFrames(latency.totalFrames);
      }
      await queueTakes();
      capture = new BounceCapture(
        offline,
        frames,
        single ? 'float32' : (options.masterPrecision ?? 'pcm16'),
        Math.round(window.startSeconds * rate) + latency.totalFrames,
      );
      (raw ?? (single ? trackBus : ceiling)).connect(capture.node);
      abort();
      await player.playArrangement();
      if (raw) options.onSourceChannels?.(player.sourceChannels(scoped.tracks[0]));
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
    } catch (error) {
      if (!render && Context !== OfflineAudioContext && !options.signal?.aborted &&
          (!offline.audioWorklet || /securityerror|cross.origin|content security policy|access control|notallowederror/i.test(String(error)))) {
        throw new RenderDocumentPolicyError(String(error));
      }
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', cancelTakes);
      linear?.close();
      takeGraph?.dispose();
      takeAlignment?.dispose();
      takeBus.disconnect();
      raw?.disconnect();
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
    }
  }

  private releaseStrips() {
    this.timelineRackTap?.disconnect();
    this.timelineRackTap?.input.disconnect();
    this.timelineRackTap = undefined;
    for (const stem of this.stems.values()) stem.dispose();
    this.stems.clear();
    this.returns?.dispose();
    this.returns = undefined;
    this.automationOutput?.disconnect();
    this.automationOutput = undefined;
    this.patches.clear();
  }
  stop(invalidate = true) {
    // Finishing the mixer restores and re-chases the original mix. The audio
    // clock can advance during that work, so both takes must share this boundary.
    const beat = this.planned ? this.audibleBeat() : this.snapshot.songBeat;
    this.playbackNotice = undefined;
    this.finishMixCapture(invalidate ? 'Playback stopped.' : 'Playback restarted.', beat);
    this.stopDrumDraft();
    this.rangeAudition.stop();
    if (invalidate && this.bankContext) {
      retainRecordedBanks(this.bankContext, this, []);
      this.bankContext = undefined;
    }
    if (invalidate && this.sceneCapture.active)
      this.sceneCapture.stop(beat);
    this.deviceClock?.stop();
    this.hardware?.stop();
    this.stopSampleAudition();
    this.stage?.clear();
    this.arranged = false;
    this.activeFrozen.clear();
    if (invalidate) ++this.request;
    if (invalidate) this.pendingClips.clear();
    this.followCounts.clear();
    this.sceneFollowCounts.clear();
    this.sceneFollow = undefined;
    this.heldRepeats.clear();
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
    this.rackPending?.cancel('Studio closed. The original mix is restored.');
    this.rackInvalidated?.('Studio closed. The original mix is restored.');
    this.stop();
    this.unsubscribe();
    this.listeners.clear();
    this.cached.clear();
    this.grains.clear();
    this.frozenBuffers.clear();
    this.preparedFrozen.clear();
    this.kit = undefined;
    this.kitContext = undefined;
  }
}
