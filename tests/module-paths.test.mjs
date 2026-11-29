import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('the build guard rejects the original Studio Windows collision and accepts the renamed panel', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'chromaforge-module-paths-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // These are distinct full filenames even on a case-insensitive filesystem.
  writeFileSync(join(folder, 'ConsolidateRange.tsx'), '');
  writeFileSync(join(folder, 'consolidateRange.ts'), '');
  const checker = fileURLToPath(new URL('../scripts/check-module-paths.mjs', import.meta.url));
  const check = () => spawnSync(process.execPath, [checker, folder], { encoding: 'utf8' });
  const before = check();
  assert.equal(before.status, 1);
  assert.match(before.stderr, /ConsolidateRange\.tsx/);
  assert.match(before.stderr, /consolidateRange\.ts\b/);
  renameSync(join(folder, 'ConsolidateRange.tsx'), join(folder, 'ConsolidateRangePanel.tsx'));
  const after = check();
  assert.equal(after.status, 0, after.stderr);
});
