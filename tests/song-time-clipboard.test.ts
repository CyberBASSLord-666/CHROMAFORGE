import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model/presets';
import { emptyPhrase } from '../src/loop/phrase';
import { arrangementEndBeat } from '../src/studio/conductor';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import {
  copyStudioSongTime,
  editStudioSongTime,
  pasteStudioSongTime,
} from '../src/studio/songTime';
import { mixValueAt } from '../src/studio/mixAutomation';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { tempoClock } from '../src/studio/tempoClock';
import { readFile } from './read-midi';

function song() {
  const s = emptyStudio(),
    scene = s.scenes[0],
    lead = newTrack('synth', 'Acid keys', FACTORY_PRESETS[0]);
  scene.bars = 1;
  const key = { id: 'finger', source: 'keys', note: 65 };
  lead.clips[scene.id] = {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bars: 1,
      layers: [
        {
          id: 'played',
          events: [
            { beat: 0.25, event: { type: 'noteOn', ...key, velocity: 0.7 } },
            { beat: 3.5, event: { type: 'noteOff', ...key } },
          ],
        },
      ],
    },
  };
  s.tracks = [lead];
  s.arrangement = [{ id: 'chorus', sceneId: scene.id, repeats: 3 }];
  s.locators = [
    { id: 'voice', beat: 1, name: 'Vocal entrance' },
    { id: 'break', beat: 3, name: 'Break' },
  ];
  s.automation = [
    {
      target: 'pan',
      trackId: lead.id,
      points: [
        { beat: 0, value: -0.8, curve: 'linear' },
        { beat: 4, value: 0.7, curve: 'hold' },
        { beat: 8, value: -0.2, curve: 'linear' },
        { beat: 12, value: 0.5, curve: 'hold' },
      ],
    },
  ];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 100 },
      { beat: 2, bpm: 120 },
      { beat: 6, bpm: 80 },
    ],
    meter: [
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 2, numerator: 7, denominator: 8 },
    ],
  };
  return s;
}
function almost(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' versus ' + expected);
}

test('copied clips survive source edits, repeated arbitrary pastes, deletion, and portable project reload', () => {
  const s = song(),
    scene = s.scenes[0].id,
    track = s.tracks[0];
  const first = copyStudioSongTime(s, 1, 3, 108);
  // Deliberately mutate the live objects. The captured clip, automation and cues must be snapshots.
  const clip = track.clips[scene];
  assert.ok(clip.kind === 'synth');
  for (const ev of clip.phrase.layers[0].events) if ('note' in ev.event) ev.event.note = 72;
  s.automation![0].points[1].value = -0.4;
  s.locators![0].name = 'Changed';
  const second = copyStudioSongTime(s, 1, 3, 108);
  const cut = editStudioSongTime(s, 'delete', 1, 3);
  const result = pasteStudioSongTime(cut, first, 5.5, 108);
  const again = pasteStudioSongTime(result, first, 0, 108);
  const alternate = pasteStudioSongTime(result, second, 0, 108);
  const score = readFile(encodeArrangementMidi(parseStudio(again), 108));
  const keys = score.tracks.flat().filter((e) => e.status >> 4 === 9 && e.bytes[1] > 0);
  assert.ok(keys.some((e) => e.tick === 0 && e.bytes[0] === 65));
  assert.ok(keys.some((e) => e.tick / score.ppq === 7.5 && e.bytes[0] === 65));
  assert.ok(keys.some((e) => e.tick / score.ppq === 2.25 && e.bytes[0] === 72));
  const other = readFile(encodeArrangementMidi(alternate, 108));
  assert.ok(
    other.tracks.flat().some((e) => e.tick === 0 && e.status >> 4 === 9 && e.bytes[0] === 72),
  );
  assert.equal(again.scenes.length, 2, 'both pastes can reuse the restored sound');
  assert.equal(new Set(again.locators!.map((p) => p.id)).size, again.locators!.length);
  assert.deepEqual(
    again.locators!.filter((l) => l.name === 'Vocal entrance').map((l) => l.beat),
    [0, 7.5],
  );
  assert.ok(result.locators!.every((l) => l.name !== 'Changed'));
  assert.equal(arrangementEndBeat(again), 14);
  assert.deepEqual(parseStudio(again).tracks[0].regions, again.tracks[0].regions);
  for (const delta of [0, 0.25, 1.9]) {
    almost(
      mixValueAt(result.automation![0].points, 5.5 + delta, 0),
      -0.8 + (1.5 * (1 + delta)) / 4,
    );
    almost(mixValueAt(again.automation![0].points, delta, 0), -0.8 + (1.5 * (1 + delta)) / 4);
  }
  for (const beat of [0, 0.5, 4, 5.49, 5.5, 6.2, 8.1]) {
    const shiftedBeat = beat < 5.5 ? beat : beat + 2;
    almost(
      mixValueAt(result.automation![0].points, shiftedBeat, 0),
      mixValueAt(cut.automation![0].points, beat, 0),
    );
  }
  assert.deepEqual(
    result.conductor!.tempo.filter((p) => p.beat >= 5.5).map((p) => [p.beat, p.bpm]),
    [
      [5.5, 100],
      [6.5, 120],
      [7.5, 80],
    ],
  );
  assert.equal(result.conductor!.meter.find((p) => p.beat === 5.5)?.numerator, 4);
});

test('asset ID reuse recovers the actual copied sample and preserves destination audio and section lengths', () => {
  const s = emptyStudio(),
    scene = s.scenes[0],
    track = newTrack('sample', 'Break', FACTORY_PRESETS[0]);
  const sample = { id: 'same', mime: 'audio/wav', data: 'AQID', name: 'Original hit' };
  s.assets = [sample];
  s.tracks = [track];
  track.clips[scene.id] = { kind: 'sample', assetId: sample.id, reverse: true, gain: 1.4 };
  s.arrangement = [{ id: 'verse', sceneId: scene.id, repeats: 1 }];
  const copied = copyStudioSongTime(s, 0.5, 2.25, 120);
  sample.data = 'BAUG';
  scene.bars = 1;
  const result = pasteStudioSongTime(s, copied, 2, 140);
  const copiedRegion = result.tracks[0].regions!.find((r) => r.startBeat === 2)!;
  assert.equal(copiedRegion.offsetBeats, 0.5);
  assert.equal(copiedRegion.lengthBeats, 1.75);
  assert.equal(result.scenes.find((sc) => sc.id === copiedRegion.sceneId)!.bars, 2);
  const audio = result.tracks[0].clips[copiedRegion.sceneId];
  assert.ok(audio.kind === 'sample');
  assert.notEqual(audio.assetId, sample.id);
  assert.equal(result.assets.find((a) => a.id === audio.assetId)!.data, 'AQID');
  assert.equal(result.assets.find((a) => a.id === sample.id)!.data, 'BAUG');
  assert.deepEqual(
    result.conductor!.tempo.map((p) => [p.beat, p.bpm]),
    [
      [0, 140],
      [2, 120],
      [3.75, 140],
    ],
  );
  assert.equal(result.assets.length, 2);
  assert.deepEqual(parseStudio(result).assets, result.assets);
  const twice = pasteStudioSongTime(result, copied, 0, 140);
  assert.equal(twice.assets.length, 2);
  assert.equal(twice.scenes.length, 2);
  assert.equal(s.assets.length, 1);
});

test('failure to restore an edited source, missing parent track, out-of-bounds range, or mixer capacity leaves both states untouched', () => {
  const s = song();
  const c = copyStudioSongTime(s, 1, 3, 110),
    snapshot = JSON.stringify(c);
  s.scenes.push(
    ...Array.from({ length: 31 }, (_, i) => ({
      id: 'scene-' + (i + 2),
      name: 'Occupied ' + i,
      bars: 1 as const,
    })),
  );
  s.scenes[0].name = 'Source has changed';
  const before = JSON.stringify(s);
  assert.throws(() => pasteStudioSongTime(s, c, 1, 110), /Free one Session scene/);
  assert.throws(() => pasteStudioSongTime({ ...s, tracks: [] }, c, 1, 110), /Acid keys/);
  assert.throws(() => pasteStudioSongTime(s, c, 32767, 110), /32,768/);
  assert.throws(() => copyStudioSongTime(s, NaN, 4, 110), /positive/);
  assert.equal(JSON.stringify(s), before);
  assert.equal(JSON.stringify(c), snapshot);
  const crowded = song();
  crowded.automation![0].points = Array.from({ length: 512 }, (_, i) => ({
    beat: i / 64,
    curve: 'hold',
    value: 0.5,
  }));
  const packed = copyStudioSongTime(crowded, 1, 3, 110);
  const packedBefore = JSON.stringify(crowded);
  assert.throws(() => pasteStudioSongTime(crowded, packed, 4, 110), /512 points/);
  assert.equal(JSON.stringify(crowded), packedBefore);
});

test('pasting after a shorter Studio score retains silence, including the out-of-score part of a global selection', () => {
  const s = song();
  s.conductor!.endBeat = 2;
  const c = copyStudioSongTime(s, 1, 5, 120);
  const next = pasteStudioSongTime(s, c, 6, 120);
  assert.equal(arrangementEndBeat(next), 10);
  assert.deepEqual(
    next.tracks[0].regions!.map((r) => [r.startBeat, r.lengthBeats, r.offsetBeats ?? 0]),
    [
      [0, 2, 0],
      [6, 1, 1],
    ],
  );
  const cleared = editStudioSongTime(s, 'delete', 0, 2);
  const restored = pasteStudioSongTime(cleared, c, 0, 120);
  assert.equal(arrangementEndBeat(restored), 4);
  assert.deepEqual(
    restored.tracks[0].regions!.map((r) => [r.startBeat, r.lengthBeats, r.offsetBeats]),
    [[0, 1, 1]],
  );
});

test('pasted and edited tempo ramps reproduce original BPM and integrated audio durations across off-grid boundaries', () => {
  const a = song();
  a.conductor!.tempo = [
    { beat: 0, bpm: 80, rampTo: 160 },
    { beat: 4, bpm: 120, rampTo: 60 },
    { beat: 8, bpm: 95 },
  ];
  const old = tempoClock(a.conductor!.tempo);
  const copied = copyStudioSongTime(a, 1.25, 5.5, 110),
    at = 6.125,
    length = 4.25;
  const pasted = pasteStudioSongTime(a, copied, at, 110);
  const now = tempoClock(pasted.conductor!.tempo);
  for (const delta of [0, 0.42, 2, 2.74999, 2.75, 3.7, 4.24999]) {
    almost(now.bpmAt(at + delta), old.bpmAt(1.25 + delta));
    almost(
      now.secondsAt(at + delta) - now.secondsAt(at),
      old.secondsAt(1.25 + delta) - old.secondsAt(1.25),
    );
  }
  for (const beat of [at, 7, 8, 10]) almost(now.bpmAt(beat + length), old.bpmAt(beat));
  const inserted = tempoClock(editStudioSongTime(a, 'insert', 1.25, 2.5).conductor!.tempo);
  almost(inserted.bpmAt(2), old.bpmAt(1.25));
  almost(inserted.bpmAt(5.25), 120);
  const removed = tempoClock(editStudioSongTime(a, 'delete', 1.25, 5.5).conductor!.tempo);
  almost(removed.bpmAt(1.25, 'left'), old.bpmAt(1.25, 'left'));
  almost(removed.bpmAt(1.25), old.bpmAt(5.5));
});
