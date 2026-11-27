import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultMidiSettings } from '../src/midi/settings';
import { makeProject, parseProject } from '../src/model/project';
import { emptyPhrase } from '../src/loop/phrase';
import { borrowedDaylight } from '../src/studio/borrowedDaylight';
import { nativeDemos } from '../src/studio/nativeDemos';
import { arrangementEndBeat } from '../src/studio/conductor';

test('the editable native score restores all three recorded guitar performances, routing and automation', () => {
  const song = borrowedDaylight();
  const session = makeProject(
    'Borrowed Daylight',
    song.tracks[0].patch,
    { ...emptyPhrase(), bpm: 140 },
    defaultMidiSettings(),
    undefined,
    song,
  );
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(session))).studio, song);
  assert.equal(arrangementEndBeat(song), 160);
  assert.equal(song.scenes.length, 7);
  assert.equal(song.routing?.groups.find((g) => g.id === 'bed')?.duck?.key, 'pulse');
  const guitars = song.tracks.filter((t) => t.patch.recordedBank === 'steel-session');
  assert.equal(guitars.length, 3);
  const [theme, fifths, upper] = guitars;
  assert.ok(fifths.pan < theme.pan && theme.pan < upper.pan);
  assert.equal(Object.keys(theme.clips).length, 7);
  assert.equal(upper.clips.verse, undefined);
  const playing = Object.values(theme.clips).flatMap((c) =>
    c.kind === 'synth'
      ? c.phrase.layers.flatMap((l) =>
          l.events.map((e) => e.event).filter((e) => e.type === 'noteOn'),
        )
      : [],
  );
  assert.ok(playing.every((n) => n.note >= 40 && n.note <= 84));
  assert.ok(playing.some((n) => n.velocity <= 48 / 127));
  assert.ok(playing.some((n) => n.velocity > 48 / 127 && n.velocity <= 96 / 127));
  assert.ok(playing.some((n) => n.velocity > 96 / 127));
  assert.equal(
    nativeDemos.find((demo) => demo.build === borrowedDaylight)?.trackCount,
    song.tracks.length,
  );
});
