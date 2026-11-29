import assert from 'node:assert/strict';
import test from 'node:test';
import { reorderTracks } from '../src/ui/trackOrder';
import { ASSET_LIMIT, demoStudio, parseStudio, emptyStudio } from '../src/studio/model';
import { defaultRouting } from '../src/studio/routing';
import {
  addTimelineTake,
  emptyTimeline,
  newTimelineTrack,
  parseTimeline,
} from '../src/timeline/model';
import { linkTracks, pairTakes } from '../src/timeline/linkedComp';

test('relative block moves preserve identity and order and ignore missing destinations and no-ops', () => {
  const tracks = Array.from('abcdef', (id) => ({ id }));
  const ids = new Set(['f', 'b', 'd']);
  const names = (result: typeof tracks) => result.map((t) => t.id).join('');
  assert.equal(names(reorderTracks(tracks, ids, 'first')), 'bdface');
  assert.equal(names(reorderTracks(tracks, ids, 'last')), 'acebdf');
  assert.equal(names(reorderTracks(tracks, ids, 'before', 'c')), 'abdfce');
  assert.equal(names(reorderTracks(tracks, ids, 'after', 'c')), 'acbdfe');
  for (const id of ['f', 'unknown']) assert.equal(reorderTracks(tracks, ids, 'after', id), tracks);
  assert.equal(reorderTracks(tracks, new Set(['a', 'b']), 'first'), tracks);
  assert.equal(names(tracks), 'abcdef');
  for (const track of reorderTracks(tracks, ids, 'last'))
    assert.equal(
      track,
      tracks.find((t) => t.id === track.id),
    );
});

test('Studio moves preserve hardware routing, group sends, automation and clips by stable ID', () => {
  const studio = demoStudio();
  const synth = studio.tracks.find((t) => t.kind === 'synth')!;
  synth.midiOut = { portId: 'external', portName: 'DIN interface', channel: 14 };
  synth.route = { group: 'band', echo: 0.3, room: 0.1 };
  studio.routing = {
    ...defaultRouting,
    groups: [{ id: 'band', name: 'Band', gain: 0.8, mute: false }],
  };
  studio.automation = [
    { target: 'gain', trackId: synth.id, points: [{ beat: 0, value: 0.6, curve: 'hold' }] },
  ];
  const before = parseStudio(studio);
  const after = parseStudio({
    ...before,
    tracks: reorderTracks(before.tracks, new Set([synth.id]), 'last'),
  });
  assert.deepEqual(
    after.tracks.at(-1),
    before.tracks.find((t) => t.id === synth.id),
  );
  assert.deepEqual(after.automation, before.automation);
  assert.deepEqual(after.routing, before.routing);
  assert.deepEqual(after.arrangement, before.arrangement);
});

test('at 64 Timeline tracks linked passes and paired take references survive both an order change and parsing', () => {
  let state = emptyTimeline();
  state.tracks = Array.from({ length: 64 }, (_, i) => newTimelineTrack('Mic ' + (i + 1)));
  const selected = [state.tracks[5], state.tracks[63]].map((t) => t.id);
  const asset = {
    id: 'a'.repeat(64),
    name: 'Room.wav',
    sampleRate: 16000,
    frames: 16000,
    channels: 1,
    bytes: 32044,
    duration: 1,
  };
  for (const id of selected) state = addTimelineTake(state, id, asset, 0);
  state = linkTracks(state, selected, 'Microphones');
  state = pairTakes(
    state,
    state.compGroups![0],
    'Pass one',
    selected.map((trackId) => ({
      trackId,
      takeId: state.tracks.find((t) => t.id === trackId)!.takes[0].id,
    })),
  );
  const changed = parseTimeline({
    ...state,
    tracks: reorderTracks(state.tracks, new Set(selected), 'first'),
  });
  assert.deepEqual(
    changed.tracks.slice(0, 2).map((t) => t.id),
    selected,
  );
  assert.deepEqual(changed.compGroups, state.compGroups);
  for (const member of changed.compGroups![0].passes[0].takes)
    assert.ok(
      changed.tracks
        .find((t) => t.id === member.trackId)!
        .takes.some((k) => k.id === member.takeId),
    );
  const all = { ...state, compGroups: undefined };
  assert.equal(
    linkTracks(
      all,
      all.tracks.map((t) => t.id),
      'Orchestra',
    ).compGroups![0].trackIds.length,
    64,
  );
  let pairs = all as typeof state;
  for (let i = 0; i < 64; i += 2)
    pairs = linkTracks(pairs, [pairs.tracks[i].id, pairs.tracks[i + 1].id], 'Pair ' + i);
  assert.equal(pairs.compGroups!.length, 32);
});

test('the sample pool accepts 128 short sources without relaxing its per-file and aggregate byte budgets', () => {
  const studio = emptyStudio();
  studio.assets = Array.from({ length: ASSET_LIMIT }, (_, i) => ({
    id: 'source-' + i,
    name: 'Sample ' + i,
    data: 'AA==',
    mime: 'audio/wav',
  }));
  assert.equal(parseStudio(studio).assets.length, 128);
  assert.throws(
    () =>
      parseStudio({ ...studio, assets: [...studio.assets, { ...studio.assets[0], id: 'extra' }] }),
    /sample pool/,
  );
  assert.throws(() =>
    parseStudio({
      ...studio,
      assets: studio.assets.map((a) => ({ ...a, data: 'A'.repeat(35000) })),
    }),
  );
});
