import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { makeProject, parseProject } from '../src/model/project';
import { arrangementEndBeat } from '../src/studio/conductor';
import { nativeDemos } from '../src/studio/nativeDemos';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readFile } from './read-midi';

for (const [id, sections, beats] of [
  ['last-train-through-lehi', 12, 288],
  ['the-long-way-back', 10, 224],
] as const) {
  test(
    id + ' restores its complete editable score and exports its scored percussion on MIDI channel 10',
    async () => {
      const demo = nativeDemos.find((demo) => demo.id === id)!;
      const song = await demo.build();
      const project = makeProject(
        demo.title,
        song.tracks[0].patch,
        { ...emptyPhrase(), bpm: demo.bpm },
        defaultMidiSettings(),
        undefined,
        song,
      );
      const restored = parseProject(JSON.parse(JSON.stringify(project))).studio;
      assert.deepEqual(restored, song);
      assert.equal(song.tracks.length, demo.trackCount);
      assert.equal(song.scenes.length, sections);
      assert.equal(arrangementEndBeat(song), beats);
      assert.equal((60 * beats) / demo.bpm, demo.seconds);
      assert.equal(song.locators?.length, sections);
      const banks = new Set(song.tracks.map((t) => t.patch.recordedBank));
      for (const bank of ['room-upright', 'pocket-bass', 'studio-room-kit']) assert.ok(banks.has(bank));
      const kit = song.tracks.find((t) => t.patch.recordedBank === 'studio-room-kit')!;
      const drumOnsets = Object.values(kit.clips).flatMap((clip) =>
        clip.kind === 'synth'
          ? clip.phrase.layers.flatMap((layer) => layer.events.filter((e) => e.event.type === 'noteOn'))
          : [],
      );
      assert.ok(drumOnsets.length > 400);
      const { tracks } = readFile(encodeArrangementMidi(restored, demo.bpm));
      const notes = tracks.flat().filter((m) => m.status === 0x99 && m.bytes[1] > 0);
      assert.equal(notes.length, drumOnsets.length);
      assert.ok(notes.some((m) => m.bytes[0] === 49));
      assert.ok(notes.some((m) => m.bytes[0] === 38 && m.bytes[1] < 70));
      const programs = tracks.flat().filter((m) => m.status >= 0xc0 && m.status < 0xd0);
      assert.ok(programs.some((m) => m.bytes[0] === 32));
      assert.ok(programs.some((m) => m.bytes[0] === 0));
    },
  );
}
