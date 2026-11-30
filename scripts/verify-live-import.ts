/** Qualify pinned, user-supplied source files without redistributing their notes or audio. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import fixtures from '../docs/live-import-fixtures.json' with { type: 'json' };
import { previewLiveSong } from '../src/composer/liveSongImport';
import { buildStudioSong } from '../src/composer/songImport';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';

if (process.argv.length < 3)
  throw Error('Pass at least one source file listed in docs/live-import-fixtures.json.');
const hash = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');
for (const file of process.argv.slice(2)) {
  const bytes = await readFile(file);
  const fixture = Object.values(fixtures).find((f) => f.sourceSha256 === hash(bytes));
  assert.ok(fixture, 'Unrecognized fixture SHA-256');
  const preview = await previewLiveSong(new Uint8Array(bytes), fixture.path.endsWith('.alc'));
  assert.equal(preview.parts.length, fixture.trackCount);
  assert.equal(preview.conductor.endBeat, fixture.endBeat);
  const rows: string[] = [];
  for (const [index, p] of preview.parts.entries()) {
    const gates = new Map<string, number[]>();
    for (const { beat, event } of preview.sources.get(p.id)!.mpeEvents!) {
      if (event.type === 'noteOn')
        gates.set(event.id, [
          Math.round(beat * 1e6),
          0,
          event.note,
          Math.round(event.velocity * 127e6),
        ]);
      else if (event.type === 'noteOff') gates.get(event.id)![1] = Math.round(beat * 1e6);
    }
    const notes = [...gates.values()].sort(
      (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3],
    );
    for (const note of notes) rows.push([index, ...note].join(','));
  }
  assert.equal(rows.length, fixture.notes);
  assert.equal(hash(rows.join('\n') + '\n'), fixture.noteDigest);
  const { studio } = buildStudioSong(preview, preview.parts, preview.tempo, 'source');
  const project = makeProject(
    'Qualification',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).studio, studio);
  console.log(
    JSON.stringify({
      source: fixture.path,
      creator: preview.liveSource,
      tracks: studio.tracks.length,
      notes: rows.length,
      tempo: preview.sourceTempo,
      endBeat: studio.conductor?.endBeat,
      locators: studio.locators?.length ?? 0,
      sha256: fixture.sourceSha256,
      noteDigest: fixture.noteDigest,
    }),
  );
}
