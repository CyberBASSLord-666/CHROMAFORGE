import { midiTempoEvents } from './tempoMidi';
import { hasTempoRamp } from './tempoClock';
import { usesMpe, mpeTracks } from '../loop/mpeFile';
import { LOCATOR_MIDI_TAG } from './locators';
import { linearRegionLength } from './linearRegions';
import { chaseLayer } from './chase';
import {rulesForLayer,variedEvent,songCycle,phraseHasVariableNotes} from '../loop/noteVariation';
import {
  arrangementEndBeat,
  studioTempoMap,
  studioMeterMap,
  studioBeatToSeconds,
  studioSecondsToBeat,
} from './conductor';
import type { Layer } from '../loop/phrase';
import { canContinue, clipEvents, type SynthClip } from './continuity';
import { drumDuration, drumHits, drumPeriod } from './percussion';
import { soundedClip } from './clipGroove';
import type { PerformanceEvent } from '../model/types';
import {
  EXPORT_CC,
  PPQ,
  Track,
  finishMidi,
  partName,
  setBendRange,
  splitUnisons,
  trackName,
  writeLane,
  type Part,
  type PartEvent,
} from '../loop/smf';
import {
  parseStudio,
  stepBeats,
  type StudioClip,
  type StudioScene,
  type StudioState,
  type StudioTrack,
} from './model';

const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
const EVENT_LIMIT = 250_000,
  FILE_LIMIT = 16 * 1024 * 1024;
const text = (value: string) => Array.from(new TextEncoder().encode(value));

interface SceneVisit {
  launch?:'restart'|'continue';
  scene: StudioScene;
  start: number;
  end: number;
  repeat: number;
  repeats: number;
}
interface Run {
  offset?: number;
  captured?:boolean;
  scene: string;
  start: number;
  end: number;
  clip: StudioClip;
  period: number;
  layers?: Layer[];
  sceneBeats: number;
}
interface Budget {
  count: number;
}
function cost(b: Budget, n = 1) {
  b.count += n;
  if (b.count > EVENT_LIMIT)
    throw Error(
      'Arrangement MIDI exceeds 250,000 expanded events. Shorten repeats, split the arrangement or thin its controller automation.',
    );
}
function visitsOf(s: StudioState): SceneVisit[] {
  const visits: SceneVisit[] = [];
  let cursor = 0;
  const endBeat = arrangementEndBeat(s);
  for (const step of s.arrangement) {
    const scene = s.scenes.find((x) => x.id === step.sceneId)!;
    for (let repeat = 1; repeat <= step.repeats; repeat++) {
      if (cursor >= endBeat) return visits;
      const end = Math.min(endBeat, cursor + stepBeats(step,scene.bars));
      visits.push({ scene, start: cursor, end, repeat, repeats: step.repeats,launch:step.launch });
      cursor = end;
    }
  }
  return visits;
}
/** StudioPlayback continues a repeated scene only on an exact pattern boundary.
 * A longer synth phrase launched in a shorter scene restarts on that scene's downbeat. */
function runsOf(studio: StudioState, track: StudioTrack, visits: SceneVisit[]): Run[] {
  if (track.regions) {
    const finish = arrangementEndBeat(studio);
    const runs: Run[] = [];
    for (const region of track.regions) {
      if (region.startBeat >= finish) break;
      const clip = soundedClip(track.clips[region.sceneId], studio.grooves, studio.grooveAmount);
      const period = linearRegionLength(studio, track, region.sceneId);
      const end = Math.min(finish, region.startBeat + region.lengthBeats);
      const previous = runs.at(-1);
      const phase = previous
        ? (region.startBeat - previous.start + (previous.offset ?? 0)) / period
        : 0;
      if (
        previous &&
        !region.restart &&
        !region.offsetBeats &&
        !region.priorCycle &&
        !(clip.kind === 'synth' && clip.continuity) &&
        previous.clip === clip &&
        Math.abs(previous.end - region.startBeat) < 1e-7 &&
        Math.abs(phase - Math.round(phase)) < 1e-7
      ) {
        previous.end = end;
      } else {
        runs.push({
          scene: region.sceneId,
          start: region.startBeat,
          end,
          captured: region.restart || !!region.offsetBeats || region.priorCycle,
          offset: (region.offsetBeats ?? 0) + (region.priorCycle ? period : 0),
          clip,
          period,
          sceneBeats: studio.scenes.find((scene) => scene.id === region.sceneId)!.bars * 4,
        });
      }
    }
    return runs;
  }
  const runs: Run[] = [];
  for (const v of visits) {
    const source = track.clips[v.scene.id];
    if (!source) continue;
    const clip = soundedClip(source, studio.grooves, studio.grooveAmount);
    const period =
      clip.kind === 'synth'
        ? clip.phrase.bars * 4
        : clip.kind === 'drums'
          ? drumPeriod(clip)
          : v.scene.bars * 4;
    const prior = runs.at(-1);
    if (
      prior &&
      !(v.launch==='restart' && v.repeat===1) &&
      (v.launch || !(clip.kind === 'synth' && clip.continuity)) &&
      prior.end === v.start &&
      prior.scene === v.scene.id &&
      (v.start - prior.start) % period === 0
    )
      prior.end = v.end;
    else
      runs.push({
        captured:!!v.launch,
        scene: v.scene.id,
        start: v.start,
        end: v.end,
        clip,
        period,
        sceneBeats: v.scene.bars * 4,
      });
  }
  return runs;
}
function mix(track: Track, channel: number, strip: StudioTrack) {
  // Expression carries the track fader. CC7 remains available for patch volume automation.
  track.event(0, [0xb0 | channel, 11, Math.round(strip.gain * 127)]);
  track.event(0, [0xb0 | channel, 10, Math.round((strip.pan + 1) * 63.5)]);
}

interface SourceState {
  part: Part;
  held: Map<string, { note: number; id: string }>;
  expression: Map<string, Exclude<PerformanceEvent, { type: 'noteOn' | 'noteOff' | 'automation' }>>;
  last: number;
}
// Yield one continuous section at a time. Edited, reordered, or independently
// repeated clips remain self-contained. The editable phrases supply every note.
function* stitchedRuns(runs: Run[]): Generator<Run> {
  for (let i = 0; i < runs.length; ) {
    const begin = i++,
      head = runs[begin];
    while (
      i < runs.length &&
      !runs[i].captured && !runs[i-1].captured &&
      runs[i].period === runs[i].sceneBeats &&
      runs[i - 1].end === runs[i].start &&
      canContinue(runs[i - 1].clip, runs[i].clip, runs[i - 1].end - runs[i - 1].start)
    )
      i++;
    if (i === begin + 1) {
      yield head;
      continue;
    }
    const first = (head.clip as SynthClip).phrase.layers[0],
      layer: Layer = { id: first.id, events: [] };
    for (let j = begin; j < i; j++)
      for (const item of clipEvents(runs[j].clip as SynthClip, j > begin, j < i - 1))
        layer.events.push({ ...item, beat: runs[j].start - head.start + item.beat });
    const end = runs[i - 1].end;
    yield { ...head, end, period: end - head.start, layers: [layer] };
  }
}
function synthParts(runs: Run[], budget: Budget, ticks: (beat: number) => number) {
  const parts = new Map<string, Part>(),
    global: PartEvent[] = [];
  const spillSources = new WeakMap<StudioClip, Set<string>>();
  let sequence = 0,
    serial = 0;
  function append(target: PartEvent[], tick: number, event: PerformanceEvent) {
    cost(budget);
    target.push({ tick, event, order: sequence++ });
  }
  for (const r of stitchedRuns(runs)) {
    if (r.clip.kind !== 'synth') continue;
    const layers = r.layers ?? r.clip.phrase.layers;
    let spill = spillSources.get(r.clip);
    if (!spill) {
      spill = new Set();
      for (const l of layers)
        for (const item of l.events)
          if (item.beat > r.period && item.event.type !== 'automation')
            spill.add(JSON.stringify([l.id, item.event.source]));
      spillSources.set(r.clip, spill);
    }
    const end = ticks(r.end);
    for (let base = r.start - (r.offset ?? 0), cycle = 0; base < r.end; base += r.period, cycle++) {
      ++serial;
      // Independent source state per cycle matches the worklet routing. Two
      // alternating banks suffice: a validated phrase can spill by at most one cycle.
      for (const [layerIndex, layer] of layers.entries()) {
        const states = new Map<string, SourceState>();
        const rules = rulesForLayer(layer);
        const offset = Math.max(0, r.start - base);
        const incoming =
          offset > 0
            ? [
                ...chaseLayer(layer, offset, songCycle(base, r.period)).map((event) => ({
                  beat: offset,
                  event,
                })),
                ...layer.events.filter((row) => row.beat >= offset - 1e-7),
              ]
            : layer.events;
        for (const item of incoming) {
          const beat=item.beat;
          if (base + beat >= r.end - 1e-7) break;
          const event=variedEvent(item.event,rules?.get(item),songCycle(base,r.period));
          if(!event)continue;
          const t = Math.max(ticks(r.start), Math.min(end - 1, ticks(base + beat)));
          if (event.type === 'automation') {
            append(global, t, event);
            continue;
          }
          let state = states.get(event.source);
          if (!state) {
            const group = JSON.stringify([layer.id, event.source]);
            const key = group + (spill.has(group) ? ':' + (cycle % 2) : '');
            let part = parts.get(key);
            if (!part) {
              if (parts.size >= MELODIC_CHANNELS.length * 128)
                throw Error('Arrangement exceeds 128 independent MIDI ports.');
              part = {
                events: [],
                expression: [],
                lanes: [[]],
                layer: layerIndex + 1,
                source: event.source,
              };
              parts.set(key, part);
            }
            state = { part, held: new Map(), expression: new Map(), last: t };
            states.set(event.source, state);
          }
          state.last = t;
          if (event.type === 'noteOn') {
            const id = serial + '/' + event.id;
            state.held.set(event.id, { id, note: event.note });
            append(state.part.events, t, { ...event, id });
          } else if (event.type === 'noteOff') {
            const on = state.held.get(event.id);
            if (!on) throw Error('Arrangement contains an unmatched key release.');
            append(state.part.events, t, { ...event, id: on.id, note: on.note });
            state.held.delete(event.id);
          } else if (event.type === 'noteExpression') {
            append(state.part.events,t,{...event,id:serial+'/'+event.id});
          } else {
            append(state.part.events, t, event);
            const key = event.type + '/' + (event.type==='zoneExpression' ? event.dimension : event.note ?? '');
            if (event.value !== (event.type==='zoneExpression' && event.dimension==='slide' ? 64/127 : 0)) state.expression.set(key, event);
            else state.expression.delete(key);
          }
        }
        for (const [source, state] of states) {
          // A scene change cuts outstanding keys and the pedal exactly at its downbeat.
          const release = state.held.size || state.expression.has('sustain/') ? end : state.last;
          for (const { id, note } of state.held.values())
            append(state.part.events, end, { type: 'noteOff', id, note, source });
          for (const e of state.expression.values())
            append(state.part.events, release, { ...e, value: e.type==='zoneExpression' && e.dimension==='slide' ? 64/127 : 0 });
        }
      }
    }
  }
  return { parts: [...parts.values()], global };
}

export function encodeArrangementMidi(
  input: StudioState,
  bpm: number,
  onWarning?: (message: string) => void,
): Uint8Array<ArrayBuffer> {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300)
    throw Error('Set a tempo between 30 and 300 BPM.');
  const state = parseStudio(input),
    visits = visitsOf(state);
  if (!arrangementEndBeat(state))
    throw Error('Add a scene or region to the arrangement before exporting MIDI.');
  // Preserve every original source tick, while giving captured stop times
  // normal workstation precision even when the imported file had a coarse grid.
  const sourceDivision = state.conductor?.sourcePpq ?? PPQ;
  const division =
    hasTempoRamp(state.conductor?.tempo ?? []) ||
    state.arrangement.some((step) => step.beats !== undefined) ||
    state.tracks.some((t) => t.regions?.length)
      ? sourceDivision * Math.max(1, Math.ceil(PPQ / sourceDivision))
      : sourceDivision;
  const ticks = (beat: number) => Math.round(beat * division);
  const tempos = studioTempoMap(state, bpm),
    meters = studioMeterMap(state);
  const end = ticks(arrangementEndBeat(state)),
    solo = state.tracks.some((t) => t.solo),
    budget = { count: 0 };
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let melodic = 0,
    drumPorts = 0,
    largestPort = 0,
    fileSize = 14,
    hasPerformance = false,
    hasSamples = false;
  function finish(track: Track) {
    const chunk = track.finish(end);
    fileSize += chunk.length;
    if (fileSize > FILE_LIMIT) throw Error('Arrangement MIDI exceeds the 16 MiB file limit.');
    chunks.push(chunk);
  }
  for (const strip of state.tracks) {
    if (strip.mute || (solo && !strip.solo) || strip.gain === 0) continue;
    const runs = runsOf(state, strip, visits);
    if (!runs.length) continue;
    if (strip.kind === 'sample') {
      const marker = new Track();
      marker.meta(0, 3, text(strip.name + ' — audio cues'));
      for (const r of runs)
        if (r.clip.kind === 'sample') {
          const assetId = r.clip.assetId;
          const name = state.assets.find((a) => a.id === assetId)!.name;
          for (let at = r.start - (r.offset ?? 0); at < r.end; at += r.period) {
            cost(budget);
            marker.meta(ticks(Math.max(r.start, at)), 7, text('Audio only: ' + name));
            hasSamples = true;
          }
        }
      finish(marker);
      continue;
    }
    if (strip.kind === 'drums') {
      const notes: { t: number; note: number; on: boolean; velocity: number }[] = [];
      const previous = new Map<number, { t: number }>();
      for (const r of runs)
        if (r.clip.kind === 'drums') {
          const until = ticks(r.end),
            last = ticks(r.end) === end;
          const hits = drumHits(r.clip);
          for (let cycle = r.start - (r.offset ?? 0); cycle < r.end; cycle += r.period)
            for (const hit of hits) {
              const beat = cycle + hit.beat;
              if (beat < r.start - 1e-7) continue;
              if (beat >= r.end) break;
              const t = ticks(beat),
                note = hit.note,
                prior = previous.get(note);
              // Unspecified one-shot lengths get a short GM release. Preserve
              // gate lengths supplied by the original performance.
              if (prior) prior.t = Math.min(prior.t, t);
              const natural =
                hit.duration !== undefined
                  ? Math.max(t + 1, ticks(beat + hit.duration))
                  : t +
                    Math.max(
                      1,
                      ticks(
                        studioSecondsToBeat(
                          state,
                          studioBeatToSeconds(state, beat, bpm) + drumDuration(note),
                          bpm,
                        ),
                      ) - t,
                    );
              const off = {
                t: !r.captured && (hit.duration !== undefined || last) ? natural : Math.min(natural, until),
                note,
                on: false,
                velocity: 0,
              };
              cost(budget, 2);
              notes.push({ t, note, on: true, velocity: hit.velocity }, off);
              if (hit.duration === undefined) previous.set(note, off);
              else previous.delete(note);
            }
        }
      if (!notes.length) continue;
      const track = new Track(),
        port = drumPorts++;
      largestPort = Math.max(largestPort, port);
      trackName(track, strip.name, port);
      mix(track, 9, strip);
      // Stable order retains a zero-length retrigger's on/off pair and
      // puts the earlier hit's release before a new strike at the same tick.
      notes.sort((a, b) => a.t - b.t);
      for (const n of notes) track.event(n.t, [n.on ? 0x99 : 0x89, n.note, n.velocity]);
      finish(track);
      hasPerformance = true;
      continue;
    }
    const { parts, global } = synthParts(runs, budget, ticks);
    if(!parts.length && !global.length && runs.some(r=>r.clip.kind==='synth'&&phraseHasVariableNotes(r.clip.phrase))){
      const rest=new Track();
      rest.meta(0,3,text(strip.name+' — silent variation pass'));
      finish(rest);hasPerformance=true;
      continue;
    }
    if (!parts.length && global.length)
      parts.push({ source: 'automation', layer: 1, events: [], lanes: [[]], expression: [] });
    const ccNames = [
      ...new Set(
        global.map((i) => (i.event as Extract<PerformanceEvent, { type: 'automation' }>).target),
      ),
    ];
    for (const [partIndex, part] of parts.entries()) {
      // Patch automation applies to the whole instrument, including all
      // independently expressive overdubs and overlapping-unison channels.
      if (partIndex > 0) cost(budget, global.length);
      for (const event of global) part.events.push({ ...event });
      part.events.sort((a, b) => a.tick - b.tick || a.order - b.order);
      if (usesMpe(part.events)) {
        const port = Math.max(drumPorts, Math.ceil(melodic / MELODIC_CHANNELS.length));
        const tracks = mpeTracks(part.events, port, strip.name+' / '+partName(part.source),strip.patch.bendRange,(track,channel)=>{
          track.meta(0,4,text(strip.patch.name));
          if(strip.midiProgram) {
            const {program,bankMsb,bankLsb}=strip.midiProgram;
            if(bankMsb!==undefined)track.event(0,[0xb0|channel,0,bankMsb]);
            if(bankLsb!==undefined)track.event(0,[0xb0|channel,32,bankLsb]);
            track.event(0,[0xc0|channel,program]);
          }
          mix(track,channel,strip);
          track.event(0,[0xb0|channel,7,Math.round(strip.patch.volume*127)]);
        });
        for(const track of tracks)finish(track);
        drumPorts=port+tracks.length;
        melodic=drumPorts*MELODIC_CHANNELS.length;
        largestPort=Math.max(largestPort,drumPorts-1);
        hasPerformance=true;
        continue;
      }
      const hasBend = part.events.some((i) => i.event.type === 'bend');
      splitUnisons(part);
      cost(budget, part.expression.length * (part.lanes.length - 1));
      for (const [index, lane] of part.lanes.entries()) {
        // The Studio Room Kit is a playable multisample, with percussion
        // pitches authored against the General MIDI channel-10 key map.
        const recordedKit = strip.patch.recordedBank === 'studio-room-kit';
        const port = recordedKit ? drumPorts++ : Math.floor(melodic / MELODIC_CHANNELS.length);
        if (port > 127) throw Error('Arrangement exceeds 128 independent MIDI output ports.');
        const channel = recordedKit ? 9 : MELODIC_CHANNELS[melodic++ % MELODIC_CHANNELS.length];
        largestPort = Math.max(largestPort, port);
        const track = new Track();
        trackName(
          track,
          strip.name +
            ' / L' +
            part.layer +
            ' / ' +
            partName(part.source) +
            (index ? ' / unison ' + (index + 1) : ''),
          port,
        );
        track.meta(0, 4, text(strip.patch.name));
        if (strip.midiProgram) {
          const { program, bankMsb, bankLsb } = strip.midiProgram;
          if (bankMsb !== undefined) track.event(0, [0xb0 | channel, 0, bankMsb]);
          if (bankLsb !== undefined) track.event(0, [0xb0 | channel, 32, bankLsb]);
          track.event(0, [0xc0 | channel, program]);
        }
        if (ccNames.length)
          track.meta(0, 1, text(ccNames.map((k) => 'CC' + EXPORT_CC[k] + '=' + k).join(', ')));
        mix(track, channel, strip);
        track.event(0, [0xb0 | channel, 7, Math.round(strip.patch.volume * 127)]);
        if (hasBend) setBendRange(track, channel, strip.patch.bendRange);
        writeLane(track, channel, lane, part.expression);
        finish(track);
        hasPerformance = true;
      }
    }
  }
  if (!hasPerformance)
    throw Error(
      hasSamples
        ? 'This arrangement contains only audio samples. Export a WAV mix or stems.'
        : 'No audible MIDI performance in this arrangement. Check clips, levels, mute and solo.',
    );
  const conductor = new Track();
  conductor.meta(0, 3, text('CHROMAFORGE arrangement'));
  const warnings: string[] = [];
  if (largestPort)
    warnings.push(
      'Uses ' +
        (largestPort + 1) +
        ' MIDI ports. Preserve the port assignments in your DAW to keep expression and drum tracks separate.',
    );
  if (hasSamples)
    warnings.push('Audio samples are named cue markers. Use WAV stems for their audio.');
  const afterEnd = state.locators?.filter((locator) => ticks(locator.beat) > end).length;
  if (afterEnd)
    warnings.push(
      afterEnd + ' song locator(s) follow the last arranged beat. They remain in the project.',
    );
  for (const warning of warnings) conductor.meta(0, 1, text(warning));
  const markers: { tick: number; type: number; data: number[] }[] = [];
  for (const { tick, micros: us } of midiTempoEvents(tempos, division, end)) {
    markers.push({
      tick,
      type: 0x51,
      data: [us >>> 16, (us >>> 8) & 255, us & 255],
    });
  }
  for (const m of meters)
    markers.push({
      tick: ticks(m.beat),
      type: 0x58,
      data: [
        m.numerator,
        Math.log2(m.denominator),
        m.clocksPerClick ?? 24,
        m.thirtySecondsPerQuarter ?? 8,
      ],
    });
  for (const v of visits)
    markers.push({
      tick: ticks(v.start),
      type: 6,
      data: text(v.scene.name + (v.repeats > 1 ? ' (' + v.repeat + '/' + v.repeats + ')' : '')),
    });
  for (const locator of state.locators ?? []) {
    const tick = ticks(locator.beat);
    markers.push(
      { tick, type: 1, data: text(LOCATOR_MIDI_TAG) },
      { tick, type: 6, data: text(locator.name) },
    );
  }
  markers.sort((a, b) => a.tick - b.tick);
  for (const m of markers) if (m.tick <= end) conductor.meta(m.tick, m.type, m.data);
  conductor.meta(end, 6, text('Arrangement end'));
  const result = finishMidi([conductor.finish(end), ...chunks], division);
  if (result.byteLength > FILE_LIMIT)
    throw Error('Arrangement MIDI exceeds the 16 MiB file limit.');
  if (warnings.length) onWarning?.(warnings.join(' '));
  return result;
}
