import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function verifyPackagedGuitar(entries, prefix) {
  const bankPath = 'multisamples/steel-session/';
  const bankDir = prefix + '/dist/' + bankPath;
  const manifest = entries[bankDir + 'source-map.json'];
  const sourceMap = JSON.parse(Buffer.from(manifest).toString('utf8'));
  const catalog = JSON.parse(Buffer.from(entries[prefix + '/src/model/recordedCatalog.json']).toString('utf8'));
  const bank = catalog.find(item => item.id === 'steel-session');
  const mappedFiles = new Set(bank.zones.flatMap(zone => zone.files));
  assert.equal(sourceMap.license, 'CC0-1.0');
  assert.equal(mappedFiles.size, 48);
  assert.equal(sourceMap.takes.length, 48);
  assert.deepEqual(new Set(sourceMap.takes.map(take => bankPath + take.file)), mappedFiles);
  let bytes = 0;
  for (const take of sourceMap.takes) {
    const recording = entries[bankDir + take.file];
    assert(recording, 'Missing packaged guitar take: ' + take.file);
    assert.equal(sha256(recording), take.shippedSha256, 'Packaged guitar take differs: ' + take.file);
    bytes += recording.length;
  }
  return { name: bank.name, recordings: mappedFiles.size, bytes, sourceMapSha256: sha256(manifest), license: sourceMap.license };
}
