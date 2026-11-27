import assert from 'node:assert/strict';
import test from 'node:test';
import { makeProject, parseProject, FACTORY_PRESETS } from '../src/model/index.ts';
import { emptyPhrase } from '../src/loop/phrase.ts';
import { defaultMidiSettings } from '../src/midi/settings.ts';
import { emptyStudio, newTrack } from '../src/studio/model.ts';
import {
  defaultRouting,
  directRoute,
  parseRouting,
  parseRoute,
  crossfadeGain,
} from '../src/studio/routing.ts';
import { renderWindow } from '../src/studio/renderRange.ts';

test('studio mixer round-trips v7 assignments, rejects missing groups, and preserves equal power', () => {
  const studio = emptyStudio();
  const group = { id: 'g', name: 'Percussion', gain: 0.6, mute: false };
  studio.routing = { ...defaultRouting, groups: [group], crossfader: 0.32 };
  studio.tracks = [
    {
      ...newTrack('drums', 'Percussion', FACTORY_PRESETS[0]),
      route: { ...directRoute, group: 'g', echo: 0.45, room: 0.2, side: 'B' },
    },
  ];
  const p = makeProject(
    'Mixer',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  const restored = parseProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.version, 7);
  assert.deepEqual(restored.studio.routing, studio.routing);
  assert.deepEqual(restored.studio.tracks[0].route, studio.tracks[0].route);
  assert.throws(
    () => parseRoute({ ...directRoute, group: 'missing' }, studio.routing),
    /missing mixer/,
  );
  assert.throws(() => parseRouting({ ...defaultRouting, groups: [group, group] }), /unique/);
  const a = crossfadeGain({ ...directRoute, side: 'A' }, studio.routing),
    b = crossfadeGain({ ...directRoute, side: 'B' }, studio.routing);
  assert.ok(Math.abs(a * a + b * b - 1) < 1e-12);
});
test('export locators obey the conductor and include linked audio beyond the last arrangement beat', () => {
  const studio = {
    ...emptyStudio(),
    conductor: {
      tempo: [
        { beat: 0, bpm: 120 },
        { beat: 2, bpm: 60 },
      ],
      meter: [],
    },
  };
  assert.deepEqual(renderWindow(studio, 120, 8, { start: 1, end: 4 }), {
    startSeconds: 0.5,
    endSeconds: 3,
  });
  assert.deepEqual(renderWindow(studio, 120, 8, { start: 8, end: 9 }), {
    startSeconds: 7,
    endSeconds: 8,
  });
  for (const range of [
    { start: -1, end: 3 },
    { start: 2, end: 2 },
    { start: 2, end: 11 },
    { start: NaN, end: 3 },
  ])
    assert.throws(() => renderWindow(studio, 120, 8, range));
});
