import { collectNotes, updateNotes, type EditorNote } from '../editor/sequence';
import { parseGrooves, type Groove } from '../loop/groove';
import { DEFAULT_LAYER, hashText, mix32, rulesForLayer } from '../loop/noteVariation';
import { parsePhrase, type Layer, type Phrase } from '../loop/phrase';
import { bool, bounded, record, textField } from '../model/types';
import { drumHits, drumPeriod } from './percussion';
import type { StudioClip, StudioState } from './model';

export interface ClipGroove {
  id: string;
  timing: number;
  velocity: number;
  quantize: number;
  enabled?: boolean;
}
export const defaultClipGroove = { timing: 1, velocity: 0, quantize: 0 } as const;
export function parseClipGroove(raw: unknown): ClipGroove {
  const data = record(raw), id = textField(data.id, 'assigned groove ID', 96);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error('Invalid assigned groove ID.');
  return { id,
    timing: bounded(data.timing ?? 1, 0, 1, 'groove timing'),
    velocity: bounded(data.velocity ?? 0, 0, 1, 'groove velocity'),
    quantize: bounded(data.quantize ?? 0, 0, 1, 'groove quantization'),
    ...(data.enabled === undefined ? {} : { enabled: bool(data.enabled, 'groove enabled') }),
  };
}
export function phraseUsesGrooveIdentity(phrase: Phrase) {
  return phrase.layers.some(layer => layer.events.some(item => item.variation?.identity !== undefined));
}
export function studioUsesPersistentGrooves(studio: StudioState) {
  return studio.grooves !== undefined || studio.grooveAmount !== undefined ||
    studio.tracks.some(track => Object.values(track.clips).some(clip => clip.groove !== undefined ||
      clip.kind === 'synth' && phraseUsesGrooveIdentity(clip.phrase)));
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function groovePosition(start: number, velocity: number, length: number, key: string,
  groove: Groove, assignment: ClipGroove, beats: number, amount: number) {
  const grid = Math.round(start * groove.division);
  const step = groove.steps[grid % groove.steps.length];
  const quantized = start + (grid / groove.division - start) * assignment.quantize;
  const goal = step ? (grid + step.offset) / groove.division : quantized;
  const target = quantized + (goal - quantized) * assignment.timing;
  let next = start + (target - start) * amount;
  if (groove.randomTiming?.amount) {
    const fraction = mix32(hashText(key) ^ mix32(groove.randomTiming.seed)) / 0x100000000;
    next += (fraction - .5) * groove.randomTiming.amount / 100 * amount / groove.division;
  }
  const latest = Math.max(start, Math.min(beats - 1 / 960, 2 * beats - length));
  return { start: clamp(next, 0, latest), velocity: step
    ? clamp(velocity + (step.velocity - velocity) * assignment.velocity * amount, 0, 1) : velocity };
}

/** Retiming uses deterministic pair identities and carries the original random
 * decision independently of those identities. Source controllers stay put;
 * paired releases and expression move with their notes. */
function grooveLayer(layer: Layer, groove: Groove, assignment: ClipGroove, beats: number, amount: number): Layer {
  const notes = collectNotes(layer).filter(note => note.off >= 0);
  const values = new Map(notes.map(note => [note.key,
    { ...note, ...groovePosition(note.start, note.velocity, note.length, note.key, groove, assignment, beats, amount) }]));
  if (notes.every(note => values.get(note.key)!.start === note.start && values.get(note.key)!.velocity === note.velocity)) return layer;
  const rules = rulesForLayer(layer), seed = (layer.variation ?? DEFAULT_LAYER).seed;
  const source = { ...layer, events: layer.events.map(item => {
    const rule = rules?.get(item);
    return item.variation && rule ? { ...item, variation: { ...item.variation, identity: (rule.salt ^ mix32(seed)) >>> 0 } } : item;
  }) };
  const reserved = new Set(layer.events.flatMap(item => 'id' in item.event ? [item.event.id] : []));
  const identity = (note: EditorNote) => {
    const base = 'groove-' + note.on + '-' + hashText(note.key).toString(16);
    let id = base, suffix = 0;
    while (reserved.has(id)) id = base + '-' + (++suffix).toString(36);
    reserved.add(id);
    return id;
  };
  const edited = updateNotes(source, notes, note => values.get(note.key)!, beats, identity);
  return { ...edited, events: [...edited.events].sort((a, b) => a.beat - b.beat) };
}

type CacheEntry = { pool: readonly Groove[]; amount: number; clip: StudioClip };
const resolved = new WeakMap<StudioClip, CacheEntry>();
export function soundedClip(clip: StudioClip, pool: readonly Groove[] = [], amount = 1): StudioClip {
  const assignment = clip.groove;
  if (!assignment || assignment.enabled === false || clip.kind === 'sample' || amount === 0) return clip;
  const cached = resolved.get(clip);
  if (cached?.pool === pool && cached.amount === amount) return cached.clip;
  const groove = pool.find(item => item.id === assignment.id);
  if (!groove) throw Error('The assigned groove is missing from the project pool.');
  let result: StudioClip = clip;
  if (clip.kind === 'synth') {
    const beats = clip.phrase.bars * 4;
    const layers = clip.phrase.layers.map(layer => grooveLayer(layer, groove, assignment, beats, amount));
    if (layers.some((layer, index) => layer !== clip.phrase.layers[index])) {
      const { continuity: _continuity, ...source } = clip;
      result = { ...source, phrase: parsePhrase({ ...clip.phrase, layers }) };
    }
  } else {
    const beats = drumPeriod(clip), original = drumHits(clip);
    const hits = original.map((hit, index) => {
      const values = groovePosition(hit.beat, hit.velocity / 127, hit.duration ?? 0,
        'drum/' + index + '/' + hit.note, groove, assignment, beats, amount);
      return { ...hit, beat: values.start, velocity: Math.max(1, Math.round(values.velocity * 127)) };
    });
    if (hits.some((hit, index) => hit.beat !== original[index].beat || hit.velocity !== original[index].velocity)) {
      const { steps: _steps, ...source } = clip;
      result = { ...source, kind: 'drums', beats, hits: hits.sort((a, b) => a.beat - b.beat) };
    }
  }
  resolved.set(clip, { pool, amount, clip: result });
  return result;
}

export function withStudioGrooves(studio: StudioState, pool: readonly Groove[]): StudioState {
  parseGrooves(pool);
  const grooves = [...pool], ids = new Set(grooves.map(groove => groove.id));
  const tracks = studio.tracks.map(track => {
    let clips = track.clips;
    for (const [sceneId, clip] of Object.entries(clips)) {
      if (!clip.groove || ids.has(clip.groove.id)) continue;
      const { groove: _groove, ...source } = clip;
      clips = { ...clips, [sceneId]: source };
    }
    return clips === track.clips ? track : { ...track, clips };
  });
  return { ...studio, grooves, tracks };
}
export function sharedGrooveControls(studio: StudioState, id: string): Omit<ClipGroove, 'id' | 'enabled'> {
  for (const track of studio.tracks) for (const clip of Object.values(track.clips))
    if (clip.groove?.id === id) {
      const { timing, velocity, quantize } = clip.groove;
      return { timing, velocity, quantize };
    }
  return { ...defaultClipGroove };
}
export function setSharedGrooveControls(studio: StudioState, id: string, controls: Partial<Omit<ClipGroove, 'id' | 'enabled'>>): StudioState {
  return { ...studio, tracks: studio.tracks.map(track => {
    let clips = track.clips;
    for (const [sceneId, clip] of Object.entries(clips)) if (clip.groove?.id === id)
      clips = { ...clips, [sceneId]: { ...clip, groove: parseClipGroove({ ...clip.groove, ...controls }) } };
    return clips === track.clips ? track : { ...track, clips };
  }) };
}
export function assignClipGroove(studio: StudioState, pool: readonly Groove[], trackId: string, sceneId: string, id: string): StudioState {
  if (!pool.some(groove => groove.id === id)) throw Error('Choose a groove from the project pool.');
  const next = withStudioGrooves(studio, pool), track = next.tracks.find(track => track.id === trackId), clip = track?.clips[sceneId];
  if (!track || !clip || clip.kind === 'sample') throw Error('Choose a melodic or drum clip for this groove.');
  const groove = { id, ...sharedGrooveControls(next, id) };
  return { ...next, tracks: next.tracks.map(candidate => candidate.id === trackId
    ? { ...candidate, clips: { ...candidate.clips, [sceneId]: { ...clip, groove } } } : candidate) };
}
export function commitClipGroove(studio: StudioState, trackId: string, sceneId: string): StudioState {
  const track = studio.tracks.find(track => track.id === trackId), clip = track?.clips[sceneId];
  if (!clip?.groove) throw Error('Assign a groove before committing it.');
  const { groove: _groove, ...source } = soundedClip(clip, studio.grooves, studio.grooveAmount);
  return { ...studio, tracks: studio.tracks.map(candidate => candidate.id === trackId
    ? { ...candidate, clips: { ...candidate.clips, [sceneId]: source } } : candidate) };
}
