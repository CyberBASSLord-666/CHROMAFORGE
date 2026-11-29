import { hasTempoRamp, spliceTempoMap } from './tempoClock';
import { parseLinearRegions, regionsForTrack } from './linearRegions';
import { newId } from '../model/types';
import {
  arrangementEndBeat,
  parseConductor,
  CONDUCTOR_LIMITS,
  type TempoMarker,
} from './conductor';
import {
  ARRANGEMENT_LIMIT,
  SCENE_LIMIT,
  stepBeats,
  type ArrangementStep,
  type StudioState,
} from './model';

export interface SceneTake {
  launches: { sceneId: string; beat: number }[];
  tempo: TempoMarker[];
  end: number;
}
type CaptureState = {
  mode: 'idle' | 'armed' | 'recording' | 'review';
  launches: number;
  take?: SceneTake;
  message?: string;
};
const EPS = 1e-6;
/** Launch notifications arrive from the sample scheduler, sometimes before the
 * musician hears them. Stop drops every event still beyond the output clock. */
export class SceneCapture {
  private state: CaptureState = { mode: 'idle', launches: 0 };
  private listeners = new Set<() => void>();
  private launches: SceneTake['launches'] = [];
  private tempos: TempoMarker[] = [];
  private limit?: { beat: number; message: string };
  private limitAt(beat: number, message: string) {
    if (this.limit) return;
    this.limit = { beat, message };
    this.put({ ...this.state, message });
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private put(state: CaptureState) {
    this.state = state;
    for (const fn of this.listeners) fn();
  }
  get active() {
    return this.state.mode === 'armed' || this.state.mode === 'recording';
  }
  arm() {
    if (this.state.mode !== 'idle') throw Error('Finish or discard the previous scene take.');
    this.launches = [];
    this.tempos = [];
    this.limit = undefined;
    this.put({ mode: 'armed', launches: 0 });
  }
  discard(message?: string) {
    this.launches = [];
    this.tempos = [];
    this.limit = undefined;
    this.put({ mode: 'idle', launches: 0, message });
  }
  launched(sceneId: string, beat: number, bpm: number) {
    if (!this.active || this.limit) return;
    const prior = this.launches.at(-1);
    if (prior?.beat === beat) {
      prior.sceneId = sceneId;
      return;
    }
    if (this.launches.length >= ARRANGEMENT_LIMIT) {
      this.limitAt(
        beat,
        'Capture reached 64 launches. Stop to review the performance up to this change.',
      );
      return;
    }
    if (!this.tempos.length) this.tempos.push({ beat, bpm });
    this.launches.push({ sceneId, beat });
    this.put({ mode: 'recording', launches: this.launches.length });
  }
  tempo(beat: number, bpm: number) {
    if (this.state.mode !== 'recording' || this.limit) return;
    const previous = this.tempos.at(-1)!;
    if (previous.beat === beat) previous.bpm = bpm;
    else if (previous.bpm !== bpm) {
      if (this.tempos.length >= CONDUCTOR_LIMITS.markers) {
        this.limitAt(
          beat,
          'Capture reached its tempo marker limit. Stop to review the performance up to this change.',
        );
        return;
      }
      this.tempos.push({ beat, bpm });
    }
  }
  stop(beat: number) {
    if (!this.active) return;
    const limited = this.limit && beat >= this.limit.beat;
    if (limited) beat = this.limit!.beat;
    const onset = this.launches[0]?.beat;
    if (onset === undefined || beat - onset < EPS) {
      this.discard('No scene sounded before capture stopped.');
      return;
    }
    const launches = this.launches
      .filter((p) => p.beat < beat - EPS)
      .map((p) => ({ ...p, beat: p.beat - onset }));
    if (!launches.length) {
      this.discard('No scene sounded before capture stopped.');
      return;
    }
    const tempo = this.tempos
      .filter((p) => p.beat < beat)
      .map((p) => ({ ...p, beat: p.beat - onset }));
    this.put({
      mode: 'review',
      ...(limited ? { message: 'The capture stopped at the recording limit.' } : {}),
      launches: launches.length,
      take: { launches, tempo, end: beat - onset },
    });
  }
}

/** Preserve existing playback up to its original end, including an imported
 * final partial scene. No prior clips, tracks or performance events are copied. */
export function appendSceneTake(
  studio: StudioState,
  take: SceneTake,
  projectBpm: number,
): StudioState {
  if (
    !take.launches.length ||
    !take.tempo.length ||
    !Number.isFinite(take.end) ||
    take.end < EPS ||
    take.launches[0].beat !== 0 ||
    take.tempo[0].beat !== 0
  )
    throw Error('Launch a scene to record a take.');
  const start = arrangementEndBeat(studio),
    scenes = new Map(studio.scenes.map((s) => [s.id, s]));
  const arrangement: ArrangementStep[] = [];
  const append = (step: ArrangementStep) => {
    if (arrangement.length >= ARRANGEMENT_LIMIT)
      throw Error(
        'There is no room for this take in the 64-section arrangement. Undo or shorten the arrangement before recording.',
      );
    arrangement.push(step);
  };
  function segment(step: ArrangementStep, duration: number, pass: number, preserveId: boolean) {
    let full = Math.floor((duration + 1e-10) / pass);
    const remainder = duration - full * pass;
    let first = true;
    const add = (repeats: number, beats?: number) => {
      const launch = step.launch ? (first ? step.launch : 'continue') : undefined;
      append({
        id: first && preserveId ? step.id : newId(),
        sceneId: step.sceneId,
        repeats,
        ...(beats === undefined ? {} : { beats }),
        ...(launch ? { launch } : {}),
      });
      first = false;
    };
    while (full > 0) {
      const count = Math.min(16, full);
      add(count, step.beats);
      full -= count;
    }
    if (remainder > EPS) add(1, remainder);
  }
  let before = 0;
  for (const prior of studio.arrangement) {
    if (before >= start - EPS) break;
    const pass = stepBeats(prior, scenes.get(prior.sceneId)!.bars),
      length = pass * prior.repeats;
    if (before + length <= start + 1e-10) append(prior);
    else segment(prior, start - before, pass, true);
    before += length;
  }
  // Independent placements can extend beyond the last scene. Preserve this
  // intervening silence in the chain for every lane still following scenes.
  let sceneBank = studio.scenes;
  if (before < start - EPS) {
    let rest = sceneBank.find((scene) => studio.tracks.every((track) => !track.clips[scene.id]));
    if (!rest) {
      if (sceneBank.length >= SCENE_LIMIT)
        throw Error('Free one scene to preserve the empty bars before this capture.');
      rest = { id: newId(), name: 'Arrangement rest', bars: 8 };
      sceneBank = [...sceneBank, rest];
    }
    segment({ id: newId(), sceneId: rest.id, repeats: 1 }, start - before, rest.bars * 4, true);
  }
  const captureIndex = arrangement.length;
  for (const [i, mark] of take.launches.entries()) {
    const scene = scenes.get(mark.sceneId);
    if (!scene) throw Error('A captured scene no longer exists.');
    const duration = (take.launches[i + 1]?.beat ?? take.end) - mark.beat;
    if (!Number.isFinite(duration) || duration <= 0) throw Error('Invalid captured scene timing.');
    segment(
      { id: '', sceneId: mark.sceneId, repeats: 1, launch: 'restart' },
      duration,
      scene.bars * 4,
      false,
    );
  }
  const captured = {
    ...studio,
    scenes: sceneBank,
    conductor: undefined,
    arrangement: arrangement.slice(captureIndex),
  };
  const tracks = studio.tracks.some((track) => track.regions)
    ? studio.tracks.map((track) => {
        if (!track.regions) return track;
        const appended = regionsForTrack(captured, { ...track, regions: undefined }).map((r) => ({
          ...r,
          id: newId(),
          startBeat: r.startBeat + start,
        }));
        return {
          ...track,
          regions: parseLinearRegions([...track.regions, ...appended], track.clips, captured),
        };
      })
    : studio.tracks;
  const next = { ...studio, scenes: sceneBank, tracks, arrangement };
  const prior = studio.conductor;
  const needsMap =
    !!prior?.tempo.length || take.tempo.length > 1 || take.tempo[0].bpm !== projectBpm;
  let tempo: TempoMarker[] = [];
  if (needsMap) {
    tempo = prior?.tempo.filter((p) => p.beat < start) ?? [];
    if (start > 0 && !tempo.length) tempo.push({ beat: 0, bpm: projectBpm });
    for (const p of take.tempo)
      if (tempo.at(-1)?.bpm !== p.bpm) tempo.push({ beat: start + p.beat, bpm: p.bpm });
    for (const p of prior?.tempo ?? [])
      if (p.beat >= start && p.beat > 0) tempo.push({ ...p, beat: p.beat + take.end });
  }
  if (prior && hasTempoRamp(prior.tempo)) {
    tempo = spliceTempoMap([
      {points: prior.tempo, from: 0, to: start, at: 0},
      {points: take.tempo, from: 0, to: take.end, at: start},
      {points: prior.tempo, from: start, to: Infinity, at: start + take.end},
    ]);
  }
  if (!prior && !needsMap) return next;
  const { endBeat: _trim, ...old } = prior ?? {};
  // Session's launcher counts four quarter notes per bar. Keep that meter
  // in the captured passage when the earlier arrangement used a different one.
  const meter = prior?.meter.filter((p) => p.beat < start) ?? [];
  if (prior?.meter.length && (meter.at(-1)?.numerator !== 4 || meter.at(-1)?.denominator !== 4)) {
    if (start > 0 && !meter.length) meter.push({ beat: 0, numerator: 4, denominator: 4 });
    meter.push({ beat: start, numerator: 4, denominator: 4 });
  }
  for (const p of prior?.meter ?? [])
    if (p.beat >= start && p.beat > 0) meter.push({ ...p, beat: p.beat + take.end });
  const conductor = parseConductor({ ...old, tempo, meter });
  return { ...next, conductor };
}
