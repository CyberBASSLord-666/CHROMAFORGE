import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNotes } from '../src/editor/sequence';
import type { Groove } from '../src/loop/groove';
import { emptyPhrase, parsePhrase, type Layer, type TimedEvent } from '../src/loop/phrase';
import { rulesForLayer, variedEvent } from '../src/loop/noteVariation';
import { emptyStudio, emptySteps, newTrack, parseStudio, type StudioState, type StudioClip } from '../src/studio/model';
import { assignClipGroove, commitClipGroove, defaultClipGroove, parseClipGroove, phraseUsesGrooveIdentity,
  setSharedGrooveControls, soundedClip, studioUsesPersistentGrooves, withStudioGrooves } from '../src/studio/clipGroove';
import { FACTORY_PRESETS } from '../src/model/presets';
import { ArrangementHistory } from '../src/studio/arrangementHistory';
import { emptyTimeline } from '../src/timeline/model';
import { freezeSourceKey } from '../src/studio/freeze';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readMidi } from '../src/composer/midiImport';
import { StudioPlayback } from '../src/studio/playback';
import { InstrumentDSP } from '../src/audio/instrument.js';
import type { SynthEngine } from '../src/audio';
import type { PerformanceEvent } from '../src/model/types';

const pocket: Groove = { id: 'pocket', name: 'Pocket', division: 2, beats: 2,
  steps: [null, { offset: .25, velocity: .9 }, null, { offset: -.15, velocity: .5 }] };
function melodic(variable = false): Extract<StudioClip, { kind: 'synth' }> {
  const events: TimedEvent[] = [
    { beat: .5, ...(variable ? { variation: { chance: 63, velocity: 24 } } : {}), event: { type: 'noteOn', source: 'keys', id: 'reused', note: 60, velocity: .7 } },
    { beat: .65, event: { type: 'noteExpression', source: 'keys', id: 'reused', note: 60, dimension: 'pressure', value: .75 } },
    { beat: .9, event: { type: 'noteOff', source: 'keys', id: 'reused', note: 60 } },
    { beat: 1, event: { type: 'automation', source: 'keys', target: 'cutoff', value: .4 } },
    { beat: 1.5, ...(variable ? { variation: { chance: 63, velocity: 24 } } : {}), event: { type: 'noteOn', source: 'keys', id: 'reused', note: 62, velocity: .65 } },
    { beat: 1.7, event: { type: 'noteExpression', source: 'keys', id: 'reused', note: 62, dimension: 'slide', value: .2 } },
    { beat: 1.9, event: { type: 'noteOff', source: 'keys', id: 'reused', note: 62 } },
  ];
  return { kind: 'synth', phrase: parsePhrase({ ...emptyPhrase(), bars: 1,
    layers: [{ id: 'part', events, ...(variable ? { variation: { seed: 782, pass: 3, evolve: true } } : {}) }] }) };
}
function song(variable = false) {
  const studio = emptyStudio();
  studio.scenes = [{ id: 'a', name: 'A', bars: 1 }, { id: 'b', name: 'B', bars: 1 }];
  studio.tracks = [{ ...newTrack('synth', 'Lead', FACTORY_PRESETS[0]), id: 'lead', clips: { a: melodic(variable), b: melodic(variable) } }];
  studio.arrangement = [{ id: 'one', sceneId: 'a', repeats: 3 }];
  return studio;
}
function attacks(layer: Layer, pass: number) {
  const rules = rulesForLayer(layer);
  return layer.events.filter(item => item.event.type === 'noteOn').map(item => {
    const result = variedEvent(item.event, rules?.get(item), pass);
    return [item.event.type === 'noteOn' && item.event.note, result?.type === 'noteOn' ? result.velocity : null];
  });
}

test('persistent assignment validates stable references, round trips, and keeps legacy Studio unchanged', () => {
  const before = song(), plain = structuredClone(before);
  const next = assignClipGroove(before, [pocket], 'lead', 'a', pocket.id);
  assert.deepEqual(before, plain);
  assert.deepEqual(next.grooves, [pocket]);
  assert.equal(next.grooves![0], pocket);
  assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(next))), next);
  assert.deepEqual(parseStudio(before), before);
  assert.equal(studioUsesPersistentGrooves(before), false);
  assert.equal(studioUsesPersistentGrooves(next), true);
  assert.throws(() => parseStudio({ ...next, grooves: [] }), /missing project groove/);
  assert.throws(() => parseStudio({ ...next, grooveAmount: 1.31 }), /groove amount/);
  for (const raw of [ { id: '' }, { id: 'bad space' }, { id: 'pocket', timing: -1 },
    { id: 'pocket', quantize: 1.01 }, { id: 'pocket', velocity: NaN }, { id: 'pocket', enabled: 1 } ])
    assert.throws(() => parseClipGroove(raw));
  const cleaned = withStudioGrooves(next, [{ ...pocket, id: 'other' }]);
  assert.equal(cleaned.tracks[0].clips.a.groove, undefined);
  assert.equal(cleaned.tracks[0].clips.b, before.tracks[0].clips.b);
  assert.doesNotThrow(() => parseStudio(cleaned));
  const shared = assignClipGroove(next, next.grooves!, 'lead', 'b', pocket.id);
  shared.tracks[0].clips.b = { ...shared.tracks[0].clips.b,
    groove: { id: pocket.id, ...defaultClipGroove, timing: .2 } };
  assert.throws(() => parseStudio(shared), /must share/);
});

test('timing and accents derive new notes with paired expression and gates; bypass and zero leave the source untouched', () => {
  let studio = assignClipGroove(song(), [pocket], 'lead', 'a', pocket.id);
  studio = setSharedGrooveControls(studio, pocket.id, { velocity: 1 });
  const clip = studio.tracks[0].clips.a as ReturnType<typeof melodic>, before = structuredClone(clip);
  const applied = soundedClip(clip, studio.grooves) as typeof clip;
  assert.deepEqual(clip, before);
  const original = collectNotes(clip.phrase.layers[0]), moved = collectNotes(applied.phrase.layers[0]);
  assert.deepEqual(moved.map(note => note.start), [.625, 1.425]);
  assert.deepEqual(moved.map(note => note.velocity), [.9, .5]);
  moved.forEach((note, index) => {
    assert.ok(Math.abs(note.length - original[index].length) < 1e-12);
    assert.ok(Math.abs(note.expression[0].offset - original[index].expression[0].offset) < 1e-12);
  });
  assert.deepEqual(applied.phrase.layers[0].events.filter(item => item.event.type === 'automation'),
    clip.phrase.layers[0].events.filter(item => item.event.type === 'automation'));
  assert.equal(soundedClip(clip, studio.grooves), applied, 'immutable inputs share one resolved result');
  assert.equal(soundedClip(clip, studio.grooves, 0), clip);
  const bypassed = { ...clip, groove: { ...clip.groove!, enabled: false } };
  assert.equal(soundedClip(bypassed, studio.grooves), bypassed);
  assert.deepEqual(soundedClip(structuredClone(clip), structuredClone(studio.grooves)), applied);
});

test('commit keeps legacy probability and velocity decisions when retiming reused gesture IDs, including new layer seeds', () => {
  const original = song(true), studio = assignClipGroove(original, [pocket], 'lead', 'a', pocket.id);
  const source = original.tracks[0].clips.a as ReturnType<typeof melodic>;
  const applied = soundedClip(studio.tracks[0].clips.a, studio.grooves) as typeof source;
  const committed = commitClipGroove(studio, 'lead', 'a'), clip = committed.tracks[0].clips.a as typeof source;
  assert.equal(clip.groove, undefined);
  assert.equal(soundedClip(clip, committed.grooves), clip, 'committed notes never receive the groove twice');
  assert.deepEqual(clip.phrase, applied.phrase);
  assert.ok(phraseUsesGrooveIdentity(clip.phrase));
  for (let pass = 0; pass < 24; pass++) {
    assert.deepEqual(attacks(applied.phrase.layers[0], pass), attacks(source.phrase.layers[0], pass));
    assert.deepEqual(attacks(clip.phrase.layers[0], pass), attacks(source.phrase.layers[0], pass));
  }
  for (const seed of [0, 18, 4294967295]) {
    const reseed = (layer: Layer) => ({ ...layer, variation: { ...layer.variation!, seed } });
    assert.deepEqual(attacks(reseed(clip.phrase.layers[0]), 19), attacks(reseed(source.phrase.layers[0]), 19));
  }
  assert.deepEqual(encodeArrangementMidi(studio, 120), encodeArrangementMidi(parseStudio(committed), 120));
});

test('pedal-held expression fits the destination gate without moving shared sustain edges', () => {
  const phrase = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [{ id: 'pedal', events: [
    { beat: .5, event: { type: 'noteOn', source: 'keys', id: 'held', note: 60, velocity: .7 } },
    { beat: .8, event: { type: 'sustain', source: 'keys', value: 1 } },
    { beat: .9, event: { type: 'noteOff', source: 'keys', id: 'held', note: 60 } },
    { beat: .93, event: { type: 'noteExpression', source: 'keys', id: 'held', note: 60, dimension: 'pitch', value: 2 } },
    { beat: .95, event: { type: 'sustain', source: 'keys', value: 0 } },
  ] }] });
  const clip: StudioClip = { kind: 'synth', phrase, groove: { id: pocket.id, ...defaultClipGroove } };
  const result = soundedClip(clip, [pocket]) as ReturnType<typeof melodic>;
  assert.doesNotThrow(() => parsePhrase(result.phrase));
  const note = collectNotes(result.phrase.layers[0])[0];
  assert.equal(note.start, .625);
  assert.ok(Math.abs(note.length - .4) < 1e-12);
  assert.ok(note.expression[0].offset < note.length, 'the pedal has lifted at the new key release');
  assert.deepEqual(result.phrase.layers[0].events.filter(item => item.event.type === 'sustain'),
    phrase.layers[0].events.filter(item => item.event.type === 'sustain'));
});

test('shared controls, definition edits, deletion and commit each restore with one Studio Undo', () => {
  let studio = assignClipGroove(song(), [pocket], 'lead', 'a', pocket.id);
  studio = assignClipGroove(studio, studio.grooves!, 'lead', 'b', pocket.id);
  const history = new ArrangementHistory(studio, emptyTimeline(120));
  const shared = setSharedGrooveControls(studio, pocket.id, { timing: .45, velocity: .2, quantize: .5 });
  history.setStudio(shared);
  assert.deepEqual(shared.tracks[0].clips.a.groove, shared.tracks[0].clips.b.groove);
  assert.equal(history.getSnapshot().past.length, 1);
  history.move('studio', 'undo', 120);
  assert.equal(history.getSnapshot().studio, studio);
  for (const edit of [
    withStudioGrooves(studio, [{ ...pocket, randomTiming: { amount: 70, seed: 23 } }]),
    withStudioGrooves(studio, []), commitClipGroove(studio, 'lead', 'a'),
  ]) {
    history.setStudio(edit);
    history.move('studio', 'undo', 120);
    assert.equal(history.getSnapshot().studio, studio);
    assert.deepEqual(history.getSnapshot().studio.grooves, [pocket]);
    assert.ok(history.getSnapshot().studio.tracks[0].clips.a.groove);
  }
});

test('random timing is seeded, global scaling is continuous and changed definitions invalidate only relevant freeze sources', () => {
  const random = { ...pocket, randomTiming: { amount: 75, seed: 433 } };
  const studio = assignClipGroove(song(), [random], 'lead', 'a', pocket.id), clip = studio.tracks[0].clips.a;
  const starts = (value: StudioClip) => collectNotes((value as ReturnType<typeof melodic>).phrase.layers[0]).map(note => note.start);
  const before = starts(clip), full = starts(soundedClip(clip, studio.grooves, 1)), half = starts(soundedClip(clip, studio.grooves, .5));
  half.forEach((start, index) => assert.ok(Math.abs(start - before[index] - (full[index] - before[index]) / 2) < 1e-12));
  const changed = withStudioGrooves(studio, [{ ...random, randomTiming: { amount: 75, seed: 434 } }]);
  assert.notDeepEqual(starts(soundedClip(clip, changed.grooves)), full);
  const key = freezeSourceKey(studio, studio.tracks[0], 120);
  assert.notEqual(freezeSourceKey(changed, changed.tracks[0], 120), key);
  assert.notEqual(freezeSourceKey({ ...studio, grooveAmount: .5 }, studio.tracks[0], 120), key);
  const unrelated = withStudioGrooves(studio, [...studio.grooves!, { ...pocket, id: 'unused' }]);
  assert.equal(freezeSourceKey(unrelated, unrelated.tracks[0], 120), key);
  const legacy = song();
  assert.equal(freezeSourceKey(legacy, legacy.tracks[0], 120),
    freezeSourceKey({ ...legacy, grooves: [pocket], grooveAmount: .3 }, legacy.tracks[0], 120));
});

test('drum steps and timed hits share the assignment, commit and MIDI path and preserve valid positive velocities', () => {
  const studio = song(), steps = emptySteps();
  steps[0][2] = true; steps[2][6] = true;
  studio.tracks = [{ ...newTrack('drums', 'Kit', FACTORY_PRESETS[0]), id: 'kit', clips: { a: { kind: 'drums', steps } } }];
  let assigned = assignClipGroove(studio, [pocket], 'kit', 'a', pocket.id);
  assigned = setSharedGrooveControls(assigned, pocket.id, { velocity: 1 });
  const applied = soundedClip(assigned.tracks[0].clips.a, assigned.grooves);
  assert.equal(applied.kind, 'drums');
  if (applied.kind !== 'drums') throw Error('Missing drums');
  assert.deepEqual(applied.hits?.map(hit => [hit.beat, hit.velocity]), [[.625, 114], [1.425, 64]]);
  const committed = commitClipGroove(assigned, 'kit', 'a');
  assert.doesNotThrow(() => parseStudio(committed));
  assert.deepEqual(encodeArrangementMidi(assigned, 120), encodeArrangementMidi(committed, 120));
  assert.equal(studio.tracks[0].clips.a.kind === 'drums' && studio.tracks[0].clips.a.steps, steps);
  const silentTemplate = withStudioGrooves(assigned, [{ ...pocket, steps: pocket.steps.map(step => step && { ...step, velocity: 0 }) }]);
  assert.doesNotThrow(() => parseStudio(commitClipGroove(silentTemplate, 'kit', 'a')));
});

async function renderScheduled(studio: StudioState, manualClock: boolean, session = false) {
  let now = 0, frame = 0;
  const dsp = new InstrumentDSP(48000), pcm: number[] = [], events: { event: PerformanceEvent; beat: number }[] = [];
  const origin = manualClock ? 0 : .04;
  const send = (event: object, at: number) => dsp.enqueue(event, Math.round((at - origin) * 48000));
  const stem = { peak: () => 0, setTempo() {}, forget() {}, dispose() {}, mix() {},
    setPatch(patch: object, at = origin) { send({ type: 'patch', values: patch, instant: true }, at); },
    event(event: PerformanceEvent, at: number) { events.push({ event, beat: (at - origin) * 2 }); send(event, at); },
    cut(at: number) { send({ type: 'cutTrack' }, at); },
  };
  const engine = { state: 'running', get now() { return now; }, async start() {}, onPanic() { return () => {}; }, createMixStem() { return stem; } };
  const player = new StudioPlayback(engine as unknown as SynthEngine, manualClock);
  player.setSession(studio); player.setTempo(120);
  try {
    if (session) await player.launchScene('a');
    else await player.playArrangement();
    while (now < origin + 6.25) {
      now = Math.min(origin + 6.25, now + .018);
      const end = Math.max(0, Math.round((now - origin) * 48000)), left = new Float32Array(end - frame), right = new Float32Array(left.length);
      dsp.render(left, right, frame); frame = end; pcm.push(...left);
      player['tick']();
    }
    return { events, pcm };
  } finally { player.dispose(); }
}

test('Session/Arrangement scheduler, manual offline clock, committed source and exported MIDI agree on grooved notes', async () => {
  const studio = assignClipGroove(song(), [pocket], 'lead', 'a', pocket.id);
  const committed = commitClipGroove(studio, 'lead', 'a');
  const live = await renderScheduled(studio, false), baked = await renderScheduled(committed, false), offline = await renderScheduled(studio, true), session = await renderScheduled(studio, false, true);
  assert.deepEqual(live.pcm, baked.pcm);
  assert.deepEqual(live.pcm, offline.pcm);
  assert.deepEqual(live.pcm.slice(0, 48000 * 6), session.pcm.slice(0, 48000 * 6));
  assert.ok(live.pcm.reduce((sum, value) => sum + value * value, 0) > 1, 'PCM comparison must contain audible material');
  const onsets = live.events.filter(item => item.event.type === 'noteOn').map(item => Math.round(item.beat * 960) / 960);
  const midi = readMidi(encodeArrangementMidi(studio, 120));
  const midiOnsets = midi.parts.flatMap(part => part.messages).filter(message => message.kind === 9 && message.b).map(message => message.beat).sort((a, b) => a - b);
  assert.deepEqual(onsets, midiOnsets);
});
