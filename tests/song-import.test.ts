import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMidiSong, buildStudioSong } from '../src/composer/songImport';
import { Track, PPQ, finishMidi, ascii, conductorTrack } from '../src/loop/smf';
import { noteSpans } from '../src/loop/phrase';
import { FACTORY_PRESETS } from '../src/model/presets';
import { parseStudio, TRACK_LIMIT, type StudioTrack } from '../src/studio/model';
const tick = (beat: number) => Math.round(beat * PPQ);
function msg(t: Track, beat: number, ...bytes: number[]) {
  t.event(tick(beat), bytes);
}
function notes(t: StudioTrack, id: string) {
  const c = t.clips[id];
  assert.equal(c.kind, 'synth');
  return noteSpans(c.phrase.layers[0].events);
}
function whole(track: Track, end: number) {
  const file = finishMidi([track.finish(tick(end))]);
  file[9] = 0;
  return previewMidiSong(file);
}
test('type 0 splits channels, keeps program and bank active at the first note, attaches a real GM patch and imports exact drum velocity and timing', () => {
  const f = new Track();
  msg(f, 0, 0xb0, 0, 3);
  msg(f, 0, 0xb0, 32, 11);
  msg(f, 0, 0xc0, 33);
  msg(f, 0, 0xb0, 0, 12); // pending; program 33 remains in bank 3/11
  msg(f, 0, 0x90, 40, 97);
  msg(f, 0, 0xc0, 33);
  msg(f, 0, 0xc0, 82);
  msg(f, 0.125, 0x99, 36, 115);
  msg(f, 0.25, 0x99, 44, 41);
  msg(f, 0.375, 0x89, 36, 0);
  msg(f, 0.5, 0x89, 44, 0);
  msg(f, 2, 0x80, 40, 0);
  msg(f, 33.5, 0x99, 89, 66);
  msg(f, 34, 0x89, 89, 0);
  const p = whole(f, 36);
  assert.deepEqual(p.sceneBars, [8, 1]);
  assert.equal(p.tempo, 120);
  assert.deepEqual(
    p.parts.map((t) => [t.channel, t.kind, t.program]),
    [
      [1, 'synth', 33],
      [10, 'drums', 0],
    ],
  );
  assert.equal(p.parts[0].programChanges, 1);
  assert.equal(p.parts[0].family, 'Bass');
  assert.equal(p.parts[0].patchId, 'factory-octave-cabinet-original');
  assert.equal(p.parts[1].unmappedDrums, 1);
  const { studio, warnings } = buildStudioSong(p, p.parts, 173);
  assert.deepEqual(parseStudio(studio), studio);
  assert.deepEqual(studio.tracks[0].midiProgram, { program: 33, bankMsb: 3, bankLsb: 11 });
  assert.equal(notes(studio.tracks[0], studio.scenes[0].id)[0].end, 2);
  const kit = studio.tracks[1];
  assert.deepEqual(kit.clips[studio.scenes[0].id], {
    kind: 'drums',
    beats: 32,
    hits: [
      { beat: 0.125, note: 36, velocity: 115, duration: 0.25 },
      { beat: 0.25, note: 44, velocity: 41, duration: 0.25 },
    ],
  });
  assert.deepEqual(kit.clips[studio.scenes[1].id], {
    kind: 'drums',
    beats: 4,
    hits: [{ beat: 1.5, note: 89, velocity: 66, duration: 0.5 }],
  });
  assert.ok(warnings.some((s) => s.includes('fallback')));
  const chosen = buildStudioSong(
    p,
    [{ ...p.parts[1], kind: 'synth', patchId: 'factory-silver-choir' }],
    120,
  );
  assert.equal(chosen.studio.tracks.length, 1);
  assert.equal(chosen.studio.tracks[0].patch.id, 'factory-silver-choir');
});
test('controller setup on a separate part is port- and channel-aware; later drum faders are diagnosed without changing hit velocities', () => {
  const setup = new Track(),
    wrongPort = new Track(),
    kit = new Track(),
    lead = new Track();
  setup.meta(0, 0x21, [1]);
  wrongPort.meta(0, 0x21, [2]);
  kit.meta(0, 0x21, [1]);
  lead.meta(0, 0x21, [1]);
  msg(setup, 0, 0xb9, 7, 0);
  msg(setup, 0, 0xb9, 11, 99);
  msg(setup, 0, 0xb0, 0, 8);
  msg(setup, 0, 0xc0, 24);
  msg(setup, 0, 0xb0, 101, 0);
  msg(setup, 0, 0xb0, 100, 0);
  msg(setup, 0, 0xb0, 6, 12);
  msg(setup, 0, 0xb0, 38, 50);
  msg(wrongPort, 0, 0xb0, 6, 2);
  msg(wrongPort, 0, 0xc0, 88);
  msg(kit, 0, 0x99, 36, 110);
  msg(kit, 0.25, 0x89, 36, 0);
  msg(kit, 0.5, 0xb9, 7, 127);
  msg(lead, 0, 0xb0, 10, 99);
  msg(lead, 0, 0x90, 64, 120);
  msg(lead, 0.25, 0xe0, 127, 127);
  msg(lead, 0.3, 0xb0, 1, 40);
  msg(lead, 0.5, 0xd0, 77);
  msg(lead, 0.6, 0xa0, 64, 62);
  msg(lead, 1, 0xb0, 6, 3);
  msg(lead, 1, 0x80, 64, 64);
  const p = previewMidiSong(
    finishMidi([setup, wrongPort, kit, lead].map((t) => t.finish(tick(4)))),
  );
  const { studio, warnings } = buildStudioSong(p, p.parts, 120);
  assert.equal(studio.tracks[0].gain, 0);
  const k = studio.tracks[0].clips[studio.scenes[0].id];
  assert.equal(k.kind, 'drums');
  assert.equal(k.hits![0].velocity, 110);
  const l = studio.tracks[1];
  assert.deepEqual(l.midiProgram, { program: 24, bankMsb: 8 });
  assert.equal(l.patch.bendRange, 12.5);
  assert.equal(l.pan, 35 / 63);
  const c = l.clips[studio.scenes[0].id];
  assert.equal(c.kind, 'synth');
  const e = c.phrase.layers[0].events.map((v) => v.event);
  assert.ok(e.some((x) => x.type === 'bend' && x.value === 1));
  assert.ok(e.some((x) => x.type === 'mod' && x.value === 40 / 127));
  assert.ok(e.some((x) => x.type === 'pressure' && x.note === undefined && x.value === 77 / 127));
  assert.ok(e.some((x) => x.type === 'pressure' && x.note === 64 && x.value === 62 / 127));
  assert.ok(warnings.some((s) => s.includes('drum level changes')));
  assert.ok(warnings.some((s) => s.includes('later RPN')));
});
test('scene handoff restarts held notes and carries bend/pedal while notes ending exactly on the downbeat do not retrigger', () => {
  const t = new Track();
  msg(t, 0, 0x90, 52, 87);
  msg(t, 1, 0xe0, 0, 96);
  msg(t, 31, 0x90, 64, 41);
  msg(t, 31.5, 0x90, 72, 97);
  msg(t, 32, 0x80, 64, 0);
  msg(t, 32, 0xb0, 64, 127);
  msg(t, 32, 0x80, 72, 0);
  msg(t, 32.5, 0xb0, 64, 0);
  msg(t, 33, 0x80, 52, 0);
  const p = whole(t, 36);
  const { studio, warnings } = buildStudioSong(p, p.parts, 150);
  const track = studio.tracks[0],
    c = track.clips[studio.scenes[1].id];
  assert.equal(c.kind, 'synth');
  assert.deepEqual(
    notes(track, studio.scenes[1].id).map((n) => [n.note, n.beat, n.end]),
    [
      [72, 0, 0],
      [52, 0, 1],
    ],
  );
  assert.equal(c.phrase.bpm, 150);
  assert.equal(c.phrase.layers[0].events[0].event.type, 'bend');
  assert.ok(
    c.phrase.layers[0].events.some(
      (e) => e.beat === 0.5 && e.event.type === 'sustain' && e.event.value === 0,
    ),
  );
  assert.ok(warnings.some((s) => s.includes('2 held note')));
});
test('all playable GM programs have usable factory voices; selection validation is atomic and metadata exposes tempo, meter and song limits', () => {
  const conductor = conductorTrack('Clock', 125);
  conductor.meta(0, 0x58, [3, 2, 24, 8]);
  conductor.meta(tick(1), 0x51, [0x06, 0x1a, 0x80]);
  const tracks = [conductor.finish(tick(4))];
  for (let i = 0; i < 128; i++) {
    const t = new Track();
    t.meta(0, 3, ascii('Original ' + i));
    msg(t, 0, 0xc0, i);
    msg(t, 0, 0x90, 60, 64);
    msg(t, 1, 0x80, 60, 0);
    tracks.push(t.finish(tick(4)));
  }
  const p = previewMidiSong(finishMidi(tracks));
  assert.equal(p.parts.length, 128);
  assert.equal(new Set(p.parts.map((x) => x.family)).size, 16);
  assert.equal(new Set(p.parts.map((x) => x.programName)).size, 128);
  const known = new Set(FACTORY_PRESETS.map((p) => p.id));
  assert.ok(p.parts.every((t) => known.has(t.patchId)));
  assert.equal(p.tempo, 125);
  assert.equal(p.tempoChanges, 1);
  assert.ok(p.nonFourFour);
  assert.throws(() => buildStudioSong(p, p.parts.slice(0, TRACK_LIMIT + 1), 125), /distinct parts/);
  assert.throws(() => buildStudioSong(p, [p.parts[0], p.parts[0]], 125), /distinct/);
  assert.throws(
    () => buildStudioSong(p, [{ ...p.parts[0], patchId: 'no-such-voice' }], 125),
    /factory sound/,
  );
  assert.equal(buildStudioSong(p, p.parts.slice(0, TRACK_LIMIT), 125).studio.tracks.length, TRACK_LIMIT);
  for (const bars of [3, 5, 127, 254, 255, 256]) {
    const t = new Track();
    msg(t, 0, 0x90, 52, 80);
    msg(t, bars * 4, 0x80, 52, 0);
    const s = whole(t, bars * 4);
    assert.ok(s.sceneBars.length <= 32);
    assert.ok(s.sceneBars.reduce((n, b) => n + b, 0) >= bars);
    const st = buildStudioSong(s, s.parts, 100).studio;
    assert.equal(st.arrangement.length, s.sceneBars.length);
  }
  const tooLong = new Track();
  msg(tooLong, 0, 0x90, 50, 64);
  msg(tooLong, 1024, 0x90, 70, 64);
  assert.throws(() => whole(tooLong, 1024), /256 four-beat bars/);
});
test('out-of-range opening pitch sensitivity gets a visible limitation; changing a picked patch preserves its original GM identity', () => {
  const t = new Track();
  msg(t, 0, 0xb0, 101, 0);
  msg(t, 0, 0xb0, 100, 0);
  msg(t, 0, 0xb0, 6, 40);
  msg(t, 0, 0xc0, 70);
  msg(t, 0, 0x90, 64, 96);
  msg(t, 1, 0x80, 64, 0);
  const p = whole(t, 4);
  const { studio, warnings } = buildStudioSong(
    p,
    [{ ...p.parts[0], patchId: FACTORY_PRESETS[4].id }],
    120,
  );
  assert.equal(studio.tracks[0].patch.bendRange, 24);
  assert.equal(studio.tracks[0].midiProgram!.program, 70);
  assert.ok(warnings.some((s) => s.includes('nearest supported bend')));
});

test('channel panic releases held keys, and a controller-only scene including its last boundary event is retained', () => {
  const t = new Track();
  msg(t, 0, 0x90, 60, 99);
  msg(t, 1, 0xb0, 64, 127);
  msg(t, 2, 0x80, 60, 0);
  msg(t, 3, 0x90, 71, 88);
  msg(t, 4, 0xb0, 120, 0);
  msg(t, 5, 0xb0, 64, 0);
  msg(t, 34, 0xb0, 1, 88);
  msg(t, 36, 0xd0, 37);
  const p = whole(t, 36),
    { studio } = buildStudioSong(p, p.parts, 120),
    track = studio.tracks[0];
  assert.deepEqual(
    notes(track, studio.scenes[0].id).map((n) => [n.note, n.end]),
    [
      [60, 2],
      [71, 4],
    ],
  );
  const last = track.clips[studio.scenes[1].id];
  assert.equal(last.kind, 'synth');
  assert.ok(
    last.phrase.layers[0].events.some(
      (e) => e.beat === 2 && e.event.type === 'mod' && e.event.value === 88 / 127,
    ),
  );
  assert.ok(
    last.phrase.layers[0].events.some(
      (e) => e.beat === 4 && e.event.type === 'pressure' && e.event.value === 37 / 127,
    ),
  );
});

test('dense inputs fail the explicit clip budget instead of partially importing tracks or dropping notes', () => {
  const t = new Track();
  msg(t, 0, 0x90, 48, 99);
  for (let i = 0; i < 32000; i++) msg(t, 1, 0xb0, 1, i % 128);
  msg(t, 2, 0x80, 48, 0);
  const p = whole(t, 4);
  assert.throws(() => buildStudioSong(p, p.parts, 120), /32,000/);
});
