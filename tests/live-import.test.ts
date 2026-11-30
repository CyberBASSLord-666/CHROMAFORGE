import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { previewLiveSong } from '../src/composer/liveSongImport';
import { buildStudioSong } from '../src/composer/songImport';
import { makeProject, FACTORY_PRESETS, parseProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { liveFixture } from './live-import-fixture';
const gzip = (s: string) => new Uint8Array(gzipSync(s));
const read = (s: string, slot = false) => previewLiveSong(gzip(s), slot);

test('a native Live arrangement keeps source beats, loop-offset timing, gate duration, velocities, labels and conductor', async () => {
  const preview = await read(liveFixture());
  assert.equal(preview.liveSource, 'Ableton Live 12.2');
  assert.equal(preview.tempo, 96);
  assert.equal(preview.conductor.endBeat, 8);
  assert.equal(preview.parts[0].name, 'Glass & Paper');
  assert.deepEqual(preview.conductor.meter, [{ beat: 0, numerator: 3, denominator: 4 }]);
  assert.deepEqual(
    preview.locators?.map(({ beat, name }) => [beat, name]),
    [[3, 'Entry']],
  );
  const events = [...preview.sources.values()][0].mpeEvents!;
  const attacks = events.flatMap(({ beat, event }) =>
    event.type === 'noteOn' ? [[beat, event.note, Math.round(event.velocity * 127)]] : [],
  );
  assert.deepEqual(attacks, [
    [3, 60, 102],
    [3.5, 67, 85],
    [4, 60, 72],
    [5, 60, 102],
    [5.5, 67, 85],
    [6, 60, 72],
    [7, 60, 102],
    [7.5, 67, 85],
  ]);
  assert.deepEqual(
    events.filter((x) => x.event.type === 'noteOff').map((x) => x.beat),
    [3.75, 4, 4.5, 5.75, 6, 6.5, 7.75, 8],
  );
  const studio = buildStudioSong(
    preview,
    preview.parts.map((p) => ({ ...p, patchId: FACTORY_PRESETS[2].id })),
    96,
  ).studio;
  assert.equal(studio.tracks[0].patch.id, FACTORY_PRESETS[2].id);
  const restored = parseProject(
    JSON.parse(
      JSON.stringify(
        makeProject(
          'Imported',
          FACTORY_PRESETS[0],
          emptyPhrase(),
          defaultMidiSettings(),
          undefined,
          studio,
        ),
      ),
    ),
  );
  assert.deepEqual(restored.studio, studio);
});

test('a saved MIDI clip rotates one loop to beat zero, and audio/Session-only documents get actionable feedback', async () => {
  const preview = await read(liveFixture(true), true);
  assert.equal(preview.parts[0].name, 'Paper Waltz');
  assert.equal(preview.parts[0].noteCount, 3);
  assert.equal(preview.conductor.endBeat, 2);
  await assert.rejects(read(liveFixture(true)), /Session clips/);
  await assert.rejects(
    read(
      liveFixture(true).replaceAll('MidiTrack', 'AudioTrack').replaceAll('MidiClip', 'AudioClip'),
      true,
    ),
    /source WAV/,
  );
  await assert.rejects(
    read(
      liveFixture().replace(
        '<MainSequencer>',
        '<Mixer><Speaker><Manual Value="false"/></Speaker></Mixer><MainSequencer>',
      ),
    ),
    /no enabled MIDI notes/,
  );
});

test('no loop uses the trim, key gates keep distinct IDs, and hidden takes or disabled clips cannot leak into the arrangement', async () => {
  const lane =
    '<KeyTrack><MidiKey Value="64"/><Notes><MidiNoteEvent Time="1" Duration="2" Velocity="90"/><MidiNoteEvent Time="1.25" Duration=".2" Velocity="55"/></Notes></KeyTrack>';
  const xml = liveFixture(false, {
    notes: lane,
    loop: '<LoopStart Value="1"/><LoopEnd Value="4"/><LoopOn Value="false"/><OutMarker Value="2.5"/>',
  });
  const preview = await read(xml);
  const e = [...preview.sources.values()][0].mpeEvents!;
  assert.deepEqual(
    e.map((x) => x.beat),
    [3, 3.25, 3.45, 4.5],
  );
  assert.equal('id' in e[0].event && e[0].event.id, 'id' in e[3].event && e[3].event.id);
  const groove = xml.slice(
    xml.indexOf('<MidiClip'),
    xml.indexOf('</MidiClip>') + '</MidiClip>'.length,
  );
  await assert.rejects(
    read(
      xml
        .replace('<Notes><KeyTracks>', '<Disabled Value="true"/><Notes><KeyTracks>')
        .replace('</LiveSet>', '<GroovePool><Clip>' + groove + '</Clip></GroovePool></LiveSet>'),
    ),
    /no enabled MIDI notes/,
  );
});

test('XML, decompression, version and expanded-note limits reject unplayable documents', async () => {
  await assert.rejects(read(liveFixture(false, { version: '9.7' })), /Live 11 and 12/);
  await assert.rejects(
    read(liveFixture().replace('<Ableton MajorVersion', '<!DOCTYPE Ableton><Ableton MajorVersion')),
    /document type/,
  );
  await assert.rejects(read(liveFixture().replace('</LiveSet>', '</Other>')), /Could not read/);
  await assert.rejects(previewLiveSong(new Uint8Array([31, 139, 0]), false), /Could not read/);
  await assert.rejects(
    read(liveFixture().replace('<LoopEnd Value="3"/>', '<LoopEnd Value="1.00002"/>')),
    /too many times/,
  );
  await assert.rejects(read('<Ableton>' + '<N>'.repeat(100) + '</Ableton>'), /structure limit/);
  await assert.rejects(
    read('<Ableton><!--' + 'z'.repeat(24 * 1024 * 1024) + '--></Ableton>'),
    /24 MiB/,
  );
});

test('automated tempo prompts for the project tempo and preserves arrangement beats', async () => {
  const tempo =
    '<AutomationEnvelopes><Envelopes><AutomationEnvelope><EnvelopeTarget><PointeeId Value="99"/></EnvelopeTarget><Automation><Events><FloatEvent Time="0" Value="96"/><FloatEvent Time="4" Value="110"/></Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes>';
  const p = await read(liveFixture(false, { tempo }));
  assert.match(p.sourceTempoError!, /automates tempo/);
  assert.deepEqual(p.conductor.tempo, []);
  const output = buildStudioSong(p, p.parts, 128, 'project');
  assert.equal(output.studio.conductor?.endBeat, 8);
});

test('duplicate-time tempo values retain an instantaneous Live tempo step', async () => {
  const tempo =
    '<AutomationEnvelopes><Envelopes><AutomationEnvelope><EnvelopeTarget><PointeeId Value="99"/></EnvelopeTarget><Automation><Events><FloatEvent Time="-63072000" Value="96"/><FloatEvent Time="4" Value="96"/><FloatEvent Time="4" Value="110"/></Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes>';
  const preview = await read(liveFixture(false, { tempo }));
  assert.equal(preview.sourceTempoError, undefined);
  assert.deepEqual(preview.conductor.tempo, [
    { beat: 0, bpm: 96 },
    { beat: 4, bpm: 110 },
  ]);
});

test('ambiguous arrangement positions and active overlapping clips are rejected before Studio changes', async () => {
  const xml = liveFixture(),
    start = xml.indexOf('<MidiClip'),
    end = xml.indexOf('</MidiClip>') + '</MidiClip>'.length;
  await assert.rejects(
    read(xml.replace('<MidiClip Time="3">', '<MidiClip Time="5">')),
    /conflicting arrangement positions/,
  );
  await assert.rejects(
    read(xml.slice(0, end) + xml.slice(start, end) + xml.slice(end)),
    /Two enabled clips overlap/,
  );
  const p = await read(xml.replace('Value="Entry"', 'Value="' + 'A'.repeat(100) + '"'));
  assert.equal(p.locators![0].name.length, 80);
  assert.doesNotThrow(() => buildStudioSong(p, p.parts, p.tempo));
});
