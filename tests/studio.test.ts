import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_BYTES,
  demoStudio,
  emptySteps,
  emptyStudio,
  moveStep,
  newTrack,
  parseStudio,
  removeScene,
  removeUnusedAssets,
} from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
test('empty studio has one usable scene, starter song round trips with independent parts', () => {
  assert.deepEqual(parseStudio(emptyStudio()), emptyStudio());
  const studio = demoStudio();
  assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(studio))), studio);
  assert.equal(studio.tracks.length, 3);
  assert.equal(studio.scenes.length, 3);
  assert.ok(
    studio.arrangement.every((entry) =>
      studio.scenes.find((s) => s.id === entry.sceneId),
    ),
  );
  assert.notEqual(studio.tracks[0].patch, FACTORY_PRESETS[0]);
});
test('scene removal edits the grid, arrangement and frees only unreferenced samples', () => {
  const studio = demoStudio();
  const [a, b] = studio.scenes;
  studio.assets = [
    { id: 'drum', name: 'Transient', mime: 'audio/wav', data: 'UklGRg==' },
  ];
  const sample = newTrack('sample', 'Hits', FACTORY_PRESETS[0]);
  sample.clips[a.id] = { kind: 'sample', assetId: 'drum' };
  sample.clips[b.id] = { kind: 'sample', assetId: 'drum' };
  studio.tracks.push(sample);
  const next = removeScene(studio, a.id);
  assert.equal(next.assets.length, 1);
  assert.ok(next.tracks.every((t) => !(a.id in t.clips)));
  assert.ok(next.arrangement.every((item) => item.sceneId !== a.id));
  assert.deepEqual(parseStudio(next), next);
  assert.equal(removeScene(next, b.id).assets.length, 0);
  assert.equal(removeUnusedAssets({ ...studio, tracks: [] }).assets.length, 0);
});
test('strict import rejects invalid references, poison keys, resource limits and broken recordings', () => {
  for (const edit of [
    (s: ReturnType<typeof demoStudio>) => {
      s.scenes[0].id = '__proto__';
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.scenes[1].id = s.scenes[0].id;
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.arrangement[0].sceneId = 'missing';
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.arrangement[0].repeats = 1.6;
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.tracks[0].pan = Infinity;
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.tracks[0].clips[s.scenes[0].id] = { kind: 'drums', steps: [[]] };
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.tracks[0].clips[s.scenes[0].id] = { kind: 'sample', assetId: 'absent' };
    },
    (s: ReturnType<typeof demoStudio>) => {
      s.assets = [
        {
          id: 'large',
          name: 'Big',
          mime: 'audio/wav',
          data: Buffer.alloc(ASSET_BYTES + 1).toString('base64'),
        },
      ];
    },
    (s: ReturnType<typeof demoStudio>) => {
      const c = s.tracks[1].clips[s.scenes[0].id];
      if (c.kind === 'synth') c.phrase.layers[0].events.pop();
    },
  ]) {
    const s = demoStudio();
    edit(s);
    assert.throws(() => parseStudio(s));
  }
});
test('reordering preserves step identity and bounds, drum rows are independent', () => {
  const s = demoStudio(),
    n = moveStep(s, 1, -1);
  assert.equal(n.arrangement[0], s.arrangement[1]);
  assert.equal(moveStep(s, 0, -1), s);
  const steps = emptySteps();
  steps[0][2] = true;
  assert.equal(steps[1][2], false);
});

test('sample edits preserve original data and legacy Studio sessions default to unity', () => {
  const s = emptyStudio(),
    asset = {
      id: 'voice',
      name: 'Voice.wav',
      mime: 'audio/wav',
      data: 'UklGRg==',
    };
  const t = newTrack('sample', 'Voice', FACTORY_PRESETS[0]);
  s.tracks = [t];
  s.assets = [asset];
  const clip = {
    kind: 'sample' as const,
    assetId: 'voice',
    trimStart: 0.1,
    trimEnd: 0.8,
    reverse: true,
    gain: 1.25,
    transpose: -12,
  };
  t.clips[s.scenes[0].id] = clip;
  s.masterGain = 1.2;
  assert.deepEqual(parseStudio(s), s);
  const { masterGain: _level, ...older } = s;
  assert.equal(parseStudio(older).masterGain, 1);
  for (const edit of [
    { trimStart: 0.8 },
    { trimEnd: -1 },
    { gain: 2.1 },
    { transpose: 1.5 },
    { reverse: 'true' },
  ]) {
    const broken = structuredClone(s);
    Object.assign(broken.tracks[0].clips[s.scenes[0].id], edit);
    assert.throws(() => parseStudio(broken));
  }
});
