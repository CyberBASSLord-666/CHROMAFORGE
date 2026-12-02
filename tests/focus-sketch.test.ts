import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import 'fake-indexeddb/auto';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings, DEFAULT_MPE } from '../src/midi/settings';
import { defaultControllerSettings } from '../src/model/controller';
import { FACTORY_PRESETS, parseProject } from '../src/model';
import { applyUserInstrument } from '../src/model/userInstrument';
import { emptyStudio, newTrack } from '../src/studio/model';
import { newTimelineTrack } from '../src/timeline/model';
import { transactRevision } from '../src/ui/Sessions';
import {
  clearFocusedDraft, createSketch, hasLegacyContent, listSketches, loadFocusedDraft,
  loadLastSketch, loadSketch, parseSketch, readSketchFile, rememberSketch,
  saveFocusedDraft, saveSketch, sketchFile,
} from '../src/focus/sketch';

class MemoryStorage {
  values = new Map<string, string>();
  failKey?: string;
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (key === this.failKey) throw new DOMException('Storage full', 'QuotaExceededError');
    this.values.set(key, String(value));
  }
  removeItem(key: string) { this.values.delete(key); }
  clear() { this.values.clear(); }
}
let local: MemoryStorage, tab: MemoryStorage;
const previous = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  for (const key of ['localStorage', 'sessionStorage']) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  local = new MemoryStorage(); tab = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: tab });
});
afterEach(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
function sketch(name = 'Glass phrase') {
  const phrase = emptyPhrase();
  phrase.bpm = 103;
  phrase.layers = [{ id: 'performed', events: [
    { beat: 0.125, event: { type: 'noteOn', source: 'mpe', id: 'one', note: 63, velocity: 0.73 } },
    { beat: 0.625, event: { type: 'noteExpression', source: 'mpe', id: 'one', note: 63, dimension: 'pitch', value: 2.125 } },
    { beat: 1.125, event: { type: 'noteOff', source: 'mpe', id: 'one', note: 63 } },
  ] }];
  return createSketch({ name, patch: FACTORY_PRESETS[0], phrase,
    controller: { ...defaultControllerSettings(), octave: -1, velocity: 89, layout: 'pads', padScale: 'minor' },
    midi: { ...defaultMidiSettings(), selectedId: 'bench', profiles: [
      { id: 'bench', name: 'Expression keyboard', bindings: [], mpe: { ...DEFAULT_MPE, mode: 'lower' } },
    ] }, arp: { order: 'played', division: '1/8', octaves: 2, gate: 0.45 } });
}
function largeSketch(name = 'Recorded glass') {
  const frames = 400000, bytes = Buffer.alloc(frames * 4);
  bytes.writeInt16LE(12345, 0); bytes.writeInt16LE(-23456, 2);
  bytes.writeInt16LE(-11345, bytes.length - 4); bytes.writeInt16LE(21456, bytes.length - 2);
  const project = sketch(name);
  return parseSketch({ ...project, patch: applyUserInstrument(project.patch, {
    name: 'Stereo glass', samples: [{ id: 'stereo', name: 'Left and right', rate: 48000, frames, channels: 2, pcm: bytes.toString('base64') }],
    zones: [{ root: 60, lowKey: 0, highKey: 127, lowVelocity: 1, highVelocity: 127, sampleIds: ['stereo'], loop: true }],
  }) });
}
const saveKey = (id: string) => 'chromaforge.focus.sketch.v1.' + id;
const draftKey = (id: string) => 'chromaforge.focus.draft.v1.' + id;

test('portable sketches remain ordinary validated projects with exact phrase expression and controller configuration', async () => {
  const source = sketch();
  assert.equal(hasLegacyContent(source), false);
  const file = new File([sketchFile(source)], 'glass.chromaforge.json');
  const restored = await readSketchFile(file);
  assert.deepEqual(restored, source);
  assert.deepEqual(parseProject(await file.text()), source);
  assert.equal(JSON.parse(await file.text()).format, 'chromaforge.project');
  assert.equal(restored.timeline.tempo[0].bpm, 103);
  assert.equal(restored.controller.octave, -1);
  assert.equal(restored.phrase.layers[0].events[1].event.type, 'noteExpression');
});

test('full legacy work is rejected, including empty tracks and non-audio arrangement settings', async () => {
  const source = sketch();
  const cases = [
    { ...source, studio: { ...source.studio, tracks: [newTrack('synth', 'Keep me', source.patch)] } },
    { ...source, timeline: { ...source.timeline, tracks: [newTimelineTrack('Keep my takes')] } },
    { ...source, studio: { ...emptyStudio(), masterGain: 0.5 } },
    { ...source, timeline: { ...source.timeline, punch: { startBeat: 1, endBeat: 3 } } },
    { ...source, studio: { ...source.studio, scenes: [{ id: 'custom', name: 'My empty scene', bars: 4 }] } },
    { ...source, timeline: { ...source.timeline, lengthBeats: 128 } },
  ];
  for (const input of cases) {
    const validated = parseProject(input);
    assert.equal(hasLegacyContent(validated), true);
    assert.throws(() => parseSketch(validated), /legacy workspace/);
    await assert.rejects(readSketchFile(new File([JSON.stringify(validated)], 'song.json')), /legacy workspace/);
    await assert.rejects(saveSketch(validated, 'legacy'), /legacy workspace/);
  }
  assert.equal(local.length, 0);
});

test('malformed, oversized and portable Timeline imports have no storage side effects', async () => {
  await assert.rejects(readSketchFile(new File(['{ broken'], 'broken.json')), /readable sketch/);
  await assert.rejects(readSketchFile(new File([JSON.stringify({ ...sketch(), phrase: { ...emptyPhrase(), bpm: 0 } })], 'bad.json')), /loop settings/);
  await assert.rejects(readSketchFile(new File([JSON.stringify({ format: 'chromaforge.portable-json', version: 1, archive: 'AAAA' })], 'audio.json')), /legacy workspace/);
  await assert.rejects(readSketchFile(new File(['PK'], 'song.zip')), /legacy workspace/);
  await assert.rejects(readSketchFile({ name: 'large.json', size: 64 * 1024 * 1024 + 1,
    text: () => { throw Error('The oversized body must not be read'); } } as unknown as File), /64 MiB/);
  assert.equal(local.length, 0);
});

test('named saves, copies, focused selection and drafts never alter legacy storage or selection', async () => {
  const legacy = [
    ['chromaforge.session.v1.old', '{"project":"legacy sentinel"}'],
    ['chromaforge.last-session', 'old'],
    ['chromaforge.draft.v1.old', 'legacy unsaved work'],
    ['chromaforge.presets.v1', 'legacy user presets'],
  ] as const;
  for (const [key, value] of legacy) local.setItem(key, value);
  tab.setItem('chromaforge.draft-session.v1', 'old');
  const a = await saveSketch(sketch(), 'one');
  const b = await saveSketch(sketch('Second sound'));
  assert.notEqual(a.id, b.id);
  assert.equal(listSketches().length, 2);
  assert.equal((await loadLastSketch())?.id, b.id);
  assert.deepEqual((await loadSketch(a.id)).project, a.project);
  const draft = await saveFocusedDraft(sketch('Unsaved gesture'), a.id);
  assert.equal((await loadFocusedDraft())?.project.name, 'Unsaved gesture');
  await clearFocusedDraft(draft);
  assert.equal(await loadFocusedDraft(), null);
  rememberSketch(null);
  assert.equal(await loadLastSketch(), null);
  for (const [key, value] of legacy) assert.equal(local.getItem(key), value);
  assert.equal(tab.getItem('chromaforge.draft-session.v1'), 'old');
});

test('stereo custom instrument payloads use disjoint immutable revisions and survive portable handoff', async () => {
  const source = largeSketch();
  const stored = await saveSketch(source, 'stereo');
  const metadata = JSON.parse(local.getItem(saveKey(stored.id))!);
  assert.equal(metadata.payload.inline, undefined);
  const payload = await transactRevision('readonly', store => store.get(JSON.stringify(['focus-sketch-v1', 'save', stored.id, metadata.payload.revision])));
  assert.equal(typeof payload, 'string');
  const restored = (await loadSketch(stored.id)).project;
  assert.deepEqual(restored, source);
  const portable = await readSketchFile(new File([sketchFile(restored)], 'recorded.chromaforge.json'));
  assert.deepEqual(portable.patch.userInstrument, source.patch.userInstrument);
  assert.equal(portable.patch.userInstrument?.samples[0].channels, 2);
  assert.equal(portable.patch.userInstrument?.samples[0].pcm, source.patch.userInstrument?.samples[0].pcm);
});

test('a failed local index switch keeps the prior named revision and selection readable', async () => {
  await saveSketch(sketch('Saved version'), 'safe');
  const before = local.getItem(saveKey('safe'));
  local.failKey = saveKey('safe');
  await assert.rejects(saveSketch(largeSketch('Unsaved version'), 'safe'), /Storage full/);
  assert.equal(local.getItem(saveKey('safe')), before);
  assert.equal((await loadLastSketch())?.project.name, 'Saved version');
  local.failKey = undefined;
  assert.equal((await saveSketch(sketch('Recovered write'), 'safe')).project.name, 'Recovered write');
});

test('a stale asynchronous save retains its payload without stealing the newer focused selection', async () => {
  await saveSketch(sketch('Current sketch'), 'current');
  let generation = 1, checks = 0;
  const pending = saveSketch(largeSketch('Earlier workspace'), 'earlier', () => {
    checks++;
    assert.ok(local.getItem(saveKey('earlier')), 'selection is checked only after durable commit');
    return generation === 1;
  });
  assert.equal(checks, 0);
  generation++;
  rememberSketch('current');
  const saved = await pending;
  assert.equal(checks, 1);
  assert.equal(saved.id, 'earlier');
  assert.equal(saved.project.name, 'Earlier workspace');
  assert.equal((await loadSketch('earlier')).project.name, 'Earlier workspace');
  assert.equal((await loadLastSketch())?.id, 'current');
});

test('unavailable large-payload storage never replaces an existing small sketch', async () => {
  await saveSketch(sketch('Small safe copy'), 'safe');
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
  try { await assert.rejects(saveSketch(largeSketch(), 'safe'), /storage is unavailable/); }
  finally {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
  assert.equal((await loadSketch('safe')).project.name, 'Small safe copy');
});

test('missing newest payload recovers the previous complete named revision', async () => {
  await saveSketch(sketch('Earlier sound'), 'recover');
  await saveSketch(largeSketch('Newer sound'), 'recover');
  const metadata = JSON.parse(local.getItem(saveKey('recover'))!);
  await transactRevision('readwrite', store => store.delete(JSON.stringify(['focus-sketch-v1', 'save', 'recover', metadata.payload.revision])));
  const recovered = await loadSketch('recover');
  assert.equal(recovered.project.name, 'Earlier sound');
  assert.match(recovered.recoveryMessage!, /previous saved revision/);
});

test('a corrupt last entry does not hide independent saved sketches', async () => {
  await saveSketch(sketch('Readable'), 'readable');
  await saveSketch(sketch('Damaged'), 'damaged');
  local.setItem(saveKey('damaged'), '{ broken');
  const recovered = await loadLastSketch();
  assert.equal(recovered?.id, 'readable');
  assert.match(recovered!.recoveryMessage!, /previous sketch was unavailable/);
  assert.equal(listSketches().length, 1);
});

test('corrupt timestamp metadata cannot reach the shelf date formatter', async () => {
  await saveSketch(sketch(), 'bad-date');
  const metadata = JSON.parse(local.getItem(saveKey('bad-date'))!);
  local.setItem(saveKey('bad-date'), JSON.stringify({ ...metadata, time: 1e30 }));
  assert.deepEqual(listSketches(), []);
  await assert.rejects(loadSketch('bad-date'), /no longer readable/);
});

test('concurrent local writes finish in order and stale recovery tokens cannot erase newer work', async () => {
  const first = saveFocusedDraft(largeSketch('First'), 'one');
  const second = saveFocusedDraft(sketch('Second'), 'two');
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.draftId, b.draftId);
  assert.equal((await loadFocusedDraft())?.project.name, 'Second');
  await assert.rejects(clearFocusedDraft(a), /newer sketch draft/);
  assert.equal((await loadFocusedDraft())?.id, 'two');
  await clearFocusedDraft(b);
  assert.equal(await loadFocusedDraft(), null);
});

test('draft fallback restores its own named-sketch association, not the damaged newer association', async () => {
  const old = await saveFocusedDraft(sketch('Old named sound'), 'old-name');
  await saveFocusedDraft(largeSketch('New named sound'), 'new-name');
  const metadata = JSON.parse(local.getItem(draftKey(old.draftId))!);
  await transactRevision('readwrite', store => store.delete(JSON.stringify(['focus-sketch-v1', 'draft', old.draftId, metadata.payload.revision])));
  const recovered = await loadFocusedDraft();
  assert.equal(recovered?.project.name, 'Old named sound');
  assert.equal(recovered?.id, 'old-name');
  assert.match(recovered!.recoveryMessage!, /previous saved revision/);
  await clearFocusedDraft(recovered!);
  assert.equal(await loadFocusedDraft(), null);
});

test('independent tab draft identifiers retain both copies and a fresh tab can recover a draft', async () => {
  const first = await saveFocusedDraft(sketch('First tab'), null);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: new MemoryStorage() });
  const second = await saveFocusedDraft(sketch('Second tab'), null);
  assert.notEqual(first.draftId, second.draftId);
  assert.ok(local.getItem(draftKey(first.draftId)));
  assert.ok(local.getItem(draftKey(second.draftId)));
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: new MemoryStorage() });
  assert.ok(await loadFocusedDraft());
  await clearFocusedDraft(second);
  assert.equal((await loadFocusedDraft())?.project.name, 'First tab');
});

test('an unreadable current draft is reported and retained instead of being treated as no work', async () => {
  const draft = await saveFocusedDraft(sketch(), null);
  const key = draftKey(draft.draftId);
  local.setItem(key, '{ damaged');
  await assert.rejects(loadFocusedDraft(), /draft is unreadable/);
  assert.equal(local.getItem(key), '{ damaged');
});
