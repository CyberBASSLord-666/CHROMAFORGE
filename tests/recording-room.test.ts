import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { importSfz } from '../src/design/sfz';
import { FACTORY_PRESETS } from '../src/model';
import { recordedBankInfo } from '../src/model/recorded';
import { recordedAudition } from '../src/model/recordedPatch';
import { SAMPLE_PACKS } from '../src/model/samplePacks';
import { matchedUserZone } from '../src/model/sampleZone';
import { readRecordedBank } from '../src/audio/recorded';

const publicFile = (relative: string) => readFile(new URL('../public/' + relative, import.meta.url));

for (const pack of SAMPLE_PACKS) {
  test(pack.name + ' SFZ restores the factory zones, playable audition and source WAVs', async () => {
    const patch = FACTORY_PRESETS.find((p) => p.recordedBank === pack.id)!;
    const bank = recordedBankInfo(pack.id)!;
    assert.equal(patch.name, bank.name);
    const archive = unzipSync(await publicFile(pack.file));
    assert.match(new TextDecoder().decode(archive['LICENSE.txt']), /CC0 1.0 Universal/);
    const asFile = (path: string) => new File([new Uint8Array(archive[path])], basename(path));
    const maps = Object.keys(archive).filter((f) => f.endsWith('.sfz'));
    assert.deepEqual(maps, [pack.name + '.sfz']);
    const paths = Object.keys(archive).filter((f) => f.endsWith('.wav'));
    const custom = await importSfz(asFile(maps[0]), paths.map(asFile));
    const factory = await readRecordedBank(bank, publicFile);
    assert.equal(custom.name, bank.name);
    assert.equal(custom.samples.length, paths.length);
    assert.equal(custom.zones.length, factory.zones.length);
    const sourceMap = JSON.parse(new TextDecoder().decode(archive['source-map.json'] ?? archive['sources.json']));
    assert.equal(sourceMap.takes.length, paths.length);
    const ids = new Map(custom.samples.map((s) => [s.id, s.name]));
    for (const zone of bank.zones) {
      const imported = matchedUserZone(custom, zone.root, zone.lowVelocity)!;
      assert.deepEqual(
        [imported.root, imported.lowKey, imported.highKey, imported.lowVelocity, imported.highVelocity],
        [zone.root, zone.lowKey, zone.highKey, zone.lowVelocity, zone.highVelocity],
      );
      assert.deepEqual(imported.sampleIds.map((id) => ids.get(id)), zone.files.map((path) => basename(path)));
      for (const path of zone.files) {
        const name = basename(path);
        const wav = await publicFile(path);
        assert.deepEqual(wav, Buffer.from(archive['samples/' + name]));
        const take = sourceMap.takes.find((t: { file: string }) => t.file === name);
        assert.equal(createHash('sha256').update(wav).digest('hex'), take.shippedSha256 ?? take.sha256);
      }
    }
    const audition = recordedAudition(patch)!;
    assert.ok(new Set(audition.notes.map((n) => n.note)).size >= 3);
    for (const note of audition.notes) {
      assert.ok(matchedUserZone(custom, note.note, Math.round(note.velocity * 127)));
      assert.ok(note.start + note.length <= 8);
    }
    if (pack.id === 'studio-room-kit') assert.equal(matchedUserZone(custom, 60, 100), undefined);
  });
}
