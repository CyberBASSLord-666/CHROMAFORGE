import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SynthEngine } from '../src/audio';
import { emptyPhrase } from '../src/loop/phrase';
import { FACTORY_PRESETS } from '../src/model';
import { applyUserInstrument } from '../src/model/userInstrument';
import { arrangementEndBeat, studioBeatToSeconds } from '../src/studio/conductor';
import { parseStudio, newTrack } from '../src/studio/model';
import { StudioPlayback, type RenderOptions } from '../src/studio/playback';
import { createSketch } from '../src/focus/sketch';
import { phraseRenderSession, renderPhraseWav } from '../src/focus/handoff';

function sketch() {
  const phrase = emptyPhrase();
  phrase.bars = 1; phrase.bpm = 96;
  phrase.layers = [{ id: 'expression', events: [
    { beat: 0.25, event: { type: 'noteOn', source: 'zone', id: 'held', note: 65, velocity: 0.77 } },
    { beat: 0.5, event: { type: 'noteExpression', source: 'zone', id: 'held', note: 65, dimension: 'pitch', value: 2.5 } },
    { beat: 0.75, event: { type: 'sustain', source: 'zone', value: 1 } },
    { beat: 1, event: { type: 'noteOff', source: 'zone', id: 'held', note: 65 } },
    { beat: 1.25, event: { type: 'noteExpression', source: 'zone', id: 'held', note: 65, dimension: 'pressure', value: 0.4 } },
    { beat: 1.5, event: { type: 'automation', source: 'zone', target: 'cutoff', value: 0.3 } },
    { beat: 2.75, event: { type: 'sustain', source: 'zone', value: 0 } },
  ] }];
  return createSketch({ name: 'Expressive phrase', patch: FACTORY_PRESETS[0], phrase });
}
function engine() {
  const listeners = new Set<() => void>();
  let registered = 0, removed = 0;
  const value = {
    now: 0, state: 'suspended',
    async start() { throw Error('The offline adapter must not start the live engine.'); },
    onPanic(listener: () => void) {
      registered++; listeners.add(listener);
      return () => { removed++; listeners.delete(listener); };
    },
  } as unknown as SynthEngine;
  return { value, listeners, counts: () => ({ registered, removed }) };
}

test('the handoff plan contains one complete phrase at its own tempo with unity centered output', () => {
  const source = sketch(), before = JSON.stringify(source);
  const plan = phraseRenderSession(source);
  assert.deepEqual(parseStudio(plan), plan);
  assert.equal(plan.tracks.length, 1);
  assert.equal(plan.scenes.length, 1);
  assert.equal(plan.arrangement.length, 1);
  assert.equal(plan.arrangement[0].repeats, 1);
  assert.equal(plan.masterGain, 1);
  assert.equal(plan.tracks[0].gain, 1);
  assert.equal(plan.tracks[0].pan, 0);
  assert.equal(plan.tracks[0].mute, false);
  assert.equal(plan.tracks[0].solo, false);
  const clip = plan.tracks[0].clips[plan.scenes[0].id];
  assert.equal(clip.kind, 'synth');
  if (clip.kind !== 'synth') throw Error('Expected the complete instrument phrase');
  assert.deepEqual(clip.phrase, source.phrase);
  assert.deepEqual(plan.tracks[0].patch, source.patch);
  assert.equal(arrangementEndBeat(plan), 4);
  assert.equal(studioBeatToSeconds(plan, 4, 180), 2.5);
  assert.equal(JSON.stringify(source), before);
  assert.equal(plan.routing, undefined);
  assert.deepEqual(plan.assets, []);
});

test('the handoff retains stereo custom sample PCM, zone loops and note expression', () => {
  const source = sketch();
  source.patch = applyUserInstrument(source.patch, {
    name: 'Stereo source',
    samples: [{ id: 'sample', name: 'Sample', rate: 48000, frames: 4, channels: 2,
      pcm: Buffer.from([0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8]).toString('base64') }],
    zones: [{ root: 65, lowKey: 0, highKey: 127, lowVelocity: 1, highVelocity: 127,
      sampleIds: ['sample'], loop: true, loopMode: 'continuous' }],
  });
  const a = phraseRenderSession(source), b = phraseRenderSession(source);
  assert.deepEqual(a.tracks[0].patch.userInstrument, source.patch.userInstrument);
  assert.deepEqual(a, b, 'repeat renders must use stable source identities');
  assert.equal(a.tracks[0].patch.userInstrument?.samples[0].channels, 2);
  assert.equal(a.tracks[0].patch.userInstrument?.zones[0].loopMode, 'continuous');
});

test('handoff refuses malformed phrases and complete legacy sessions before touching the engine', async () => {
  const source = sketch(), rig = engine();
  const legacy = { ...source, studio: { ...source.studio, tracks: [newTrack('synth', 'Keep this track', source.patch)] } };
  await assert.rejects(renderPhraseWav(rig.value, legacy), /legacy workspace/);
  const malformed = { ...source, phrase: { ...source.phrase, bpm: 0 } };
  assert.throws(() => phraseRenderSession(malformed), /loop settings/);
  assert.deepEqual(rig.counts(), { registered: 0, removed: 0 });
});

test('WAV handoff delegates 24-bit master output and the four-second tail, forwards progress and disposes', async t => {
  const source = sketch(), rig = engine(), progress: number[] = [];
  const controller = new AbortController(), wav = new Blob(['delegated fixture'], { type: 'audio/wav' });
  t.mock.method(StudioPlayback.prototype, 'renderArrangement', async function (this: StudioPlayback, options: RenderOptions = {}) {
    assert.equal(options.masterPrecision, 'pcm24');
    assert.equal(options.tailSeconds, 4);
    assert.equal(options.trackId, undefined, 'master output must not switch to a float stem');
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(this['session'], phraseRenderSession(source));
    assert.equal(this['tempo'], 96);
    options.onProgress?.(0.25); options.onProgress?.(1);
    return wav;
  });
  const result = await renderPhraseWav(rig.value, source, { signal: controller.signal, onProgress: n => progress.push(n) });
  assert.equal(result, wav);
  assert.deepEqual(progress, [0.25, 1]);
  assert.equal(rig.listeners.size, 0);
  assert.deepEqual(rig.counts(), { registered: 1, removed: 1 });
});

test('a rejected render and a failed renderer setup each release their panic subscription', async t => {
  const first = engine();
  const render = t.mock.method(StudioPlayback.prototype, 'renderArrangement', async () => { throw Error('Offline setup refused'); });
  await assert.rejects(renderPhraseWav(first.value, sketch()), /Offline setup refused/);
  assert.deepEqual(first.counts(), { registered: 1, removed: 1 });
  assert.equal(first.listeners.size, 0);
  render.mock.restore();
  const second = engine();
  t.mock.method(StudioPlayback.prototype, 'setSession', () => { throw Error('Invalid render plan'); });
  await assert.rejects(renderPhraseWav(second.value, sketch()), /Invalid render plan/);
  assert.deepEqual(second.counts(), { registered: 1, removed: 1 });
  assert.equal(second.listeners.size, 0);
});

test('pre-cancelled exports allocate no renderer and in-flight cancellation is passed through with cleanup', async t => {
  const first = engine(), cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(renderPhraseWav(first.value, sketch(), { signal: cancelled.signal }), { name: 'AbortError' });
  assert.deepEqual(first.counts(), { registered: 0, removed: 0 });
  const second = engine(), controller = new AbortController();
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  t.mock.method(StudioPlayback.prototype, 'renderArrangement', (options: RenderOptions = {}) => new Promise<Blob>((_, reject) => {
    options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
    ready();
  }));
  const running = renderPhraseWav(second.value, sketch(), { signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(running, { name: 'AbortError' });
  assert.deepEqual(second.counts(), { registered: 1, removed: 1 });
  assert.equal(second.listeners.size, 0);
});

test('a cancellation arriving as the renderer finishes cannot deliver a stale download', async t => {
  const rig = engine(), controller = new AbortController();
  t.mock.method(StudioPlayback.prototype, 'renderArrangement', async () => {
    controller.abort();
    return new Blob(['not a completed handoff']);
  });
  await assert.rejects(renderPhraseWav(rig.value, sketch(), { signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(rig.counts(), { registered: 1, removed: 1 });
});
