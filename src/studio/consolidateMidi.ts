import {
  emptyPhrase,
  MAX_EVENTS,
  MAX_LAYERS,
  parsePhrase,
  type Bars,
  type Layer,
} from '../loop/phrase';
import {
  expressionKey,
  neutralValue,
  newId,
  type ControlEvent,
  type PerformanceEvent,
} from '../model/types';
import { arrangementEndBeat } from './conductor';
import { chaseLayer } from './chase';
import { regionsForTrack, REGION_MIN_LENGTH } from './linearRegions';
import { parseStudio, SCENE_LIMIT, type StudioState, type StudioTrack } from './model';
import type { RenderRange } from './renderRange';
import { clipTrack } from './songTimeSlices';

const EPS = 1e-9;
const rejectBoundary = () => {
  throw Error(
    'A note or sustain pedal crosses a join boundary. Move the boundary between notes, or consolidate to audio clips.',
  );
};
function midiPhrase(
  studio: StudioState,
  track: StudioTrack,
  range: RenderRange,
  bars: Bars,
  bpm: number,
  work: { remaining: number },
) {
  if (track.kind !== 'synth')
    throw Error('Choose only Studio instrument tracks to join as editable MIDI.');
  if (track.frozen) throw Error('Unfreeze ' + track.name + ' before joining its editable MIDI.');
  const layers = new Map<string, Layer>();
  let cycleIndex = 0,
    count = 0,
    notes = 0;
  const push = (layer: Layer, beat: number, event: PerformanceEvent) => {
    if (++count > MAX_EVENTS)
      throw Error('A joined phrase exceeds 32,000 events. Choose a shorter range.');
    layer.events.push({ beat, event });
    if (event.type === 'noteOn') notes++;
  };
  for (const region of regionsForTrack(studio, track)) {
    const from = Math.max(range.start, region.startBeat);
    const to = Math.min(range.end, region.startBeat + region.lengthBeats);
    if (to <= from) continue;
    const clip = track.clips[region.sceneId];
    if (clip.kind !== 'synth') throw Error('Choose melodic MIDI sources.');
    if (clip.continuity || region.priorCycle)
      throw Error(
        'This source carries notes over a linked clip or loop. Consolidate it to audio to keep that transition.',
      );
    const period = clip.phrase.bars * 4;
    const origin = region.startBeat - (region.offsetBeats ?? 0);
    for (const source of clip.phrase.layers) {
      let output = layers.get(source.id);
      if (!output) {
        if (layers.size >= MAX_LAYERS)
          throw Error('A joined phrase exceeds 24 source layers. Choose fewer regions.');
        output = { id: source.id, events: [] };
        layers.set(source.id, output);
      }
      if (
        source.variation ||
        source.events.some((row) => row.variation || row.event.type === 'automation') ||
        (source.events.at(-1)?.beat ?? 0) > period
      )
        throw Error(
          'This phrase uses note variation, patch automation or releases beyond its loop. Consolidate it to audio to keep those changes.',
        );
      if (!source.events.length) continue;
      const first = Math.max(0, Math.floor((from - origin + EPS) / period));
      for (let cycle = first; origin + cycle * period < to - EPS; cycle++) {
        const base = origin + cycle * period;
        const begin = Math.max(from, base);
        const finish = Math.min(to, base + period);
        const offset = begin - base;
        work.remaining -= source.events.length;
        if (work.remaining < 0)
          throw Error('This edit spans too many MIDI events. Join a shorter range at a time.');
        const enter = chaseLayer(source, offset, cycle);
        if (enter.some((e) => e.type === 'noteOn' || (e.type === 'sustain' && e.value >= 0.5)))
          rejectBoundary();
        const perSource = new Map<string, string>();
        const held = new Set<string>(),
          pedals = new Set<string>();
        const controls = new Map<string, ControlEvent>();
        const prefix = 'join-' + ++cycleIndex + '/';
        const send = (beat: number, e: PerformanceEvent) => {
          let alias = perSource.get(e.source);
          if (!alias) {
            alias = prefix + perSource.size + '/' + e.source.slice(0, 1100);
            perSource.set(e.source, alias);
          }
          const event = { ...e, source: alias };
          if (event.type === 'noteOn' || event.type === 'noteOff') {
            const key = JSON.stringify([alias, event.id]);
            if (event.type === 'noteOn') held.add(key);
            else held.delete(key);
          } else if (event.type !== 'noteExpression' && event.type !== 'automation') {
            if (event.type === 'sustain') {
              if (event.value >= 0.5) pedals.add(alias);
              else pedals.delete(alias);
            }
            const key = expressionKey(event);
            if (event.value === neutralValue(event)) controls.delete(key);
            else controls.set(key, event);
          }
          push(output!, beat, event);
        };
        for (const event of enter) send(begin - range.start, event);
        for (const row of source.events) {
          const at = base + row.beat;
          if (at < begin - EPS) continue;
          if (at >= finish - EPS) {
            if (
              Math.abs(at - finish) <= EPS &&
              (row.event.type === 'noteOff' ||
                (row.event.type === 'sustain' && row.event.value < 0.5))
            )
              send(finish - range.start, row.event);
            continue;
          }
          send(Math.max(0, at - range.start), row.event);
        }
        if (held.size || pedals.size) rejectBoundary();
        // The old region/cycle had its own controller identity. End the captured
        // state explicitly so an external MIDI destination also sees the reset.
        for (const event of controls.values())
          push(output, finish - range.start, { ...event, value: neutralValue(event) });
      }
    }
  }
  if (!notes) throw Error('No editable notes from ' + track.name + ' fall inside this range.');
  return parsePhrase({
    ...emptyPhrase(),
    bars,
    bpm,
    layers: [...layers.values()].filter((l) => l.events.length),
  });
}

export function joinMidiRange(
  studio: StudioState,
  bpm: number,
  range: RenderRange,
  lanes: string[],
) {
  const length = range.end - range.start;
  if (
    !Number.isFinite(range.start) ||
    !Number.isFinite(range.end) ||
    range.start < 0 ||
    length < REGION_MIN_LENGTH ||
    range.end > arrangementEndBeat(studio) + EPS
  )
    throw Error('Choose a range inside the Studio arrangement.');
  const bars = ([1, 2, 4, 8] as const).find((n) => n * 4 >= length);
  if (!bars)
    throw Error(
      'An editable phrase holds up to 32 beats. Join a shorter passage or consolidate to audio.',
    );
  if (!lanes.length || new Set(lanes).size !== lanes.length)
    throw Error('Select different Studio instrument tracks.');
  const selected = new Set(lanes);
  if (
    studio.tracks.filter((t) => selected.has('studio/' + t.id) && t.kind === 'synth').length !==
    lanes.length
  )
    throw Error('Choose only Studio instrument tracks to join as editable MIDI.');
  if (studio.scenes.length >= SCENE_LIMIT)
    throw Error('Free one scene slot for the joined MIDI sources.');
  const sceneId = newId();
  const start = Number(range.start.toFixed(3));
  const baseName = 'Joined MIDI · beat ' + start;
  let name = baseName;
  for (let n = 2; studio.scenes.some((s) => s.name === name); n++) name = baseName + ' (' + n + ')';
  const scene = { id: sceneId, name, bars };
  const work = { remaining: 2_000_000 };
  const targets: { trackId: string; regionId: string }[] = [];
  const tracks = studio.tracks.map((track) => {
    if (!selected.has('studio/' + track.id)) return track;
    const phrase = midiPhrase(studio, track, range, bars, bpm, work);
    const retained = clipTrack(studio, track, [
      { from: 0, to: range.start, at: 0 },
      { from: range.end, to: Infinity, at: range.end },
    ]);
    const regionId = newId();
    targets.push({ trackId: track.id, regionId });
    return {
      ...retained,
      clips: { ...retained.clips, [sceneId]: { kind: 'synth' as const, phrase } },
      regions: [
        ...retained.regions,
        { id: regionId, sceneId, startBeat: range.start, lengthBeats: length },
      ],
    };
  });
  const next = parseStudio({ ...studio, scenes: [...studio.scenes, scene], tracks });
  return { next, scene, targets };
}
