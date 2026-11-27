// Run from the repository root with: node --import tsx scripts/calibrate-bank.ts
// --write updates the bank's per-articulation trims after a deliberate voicing change.
import { writeFileSync } from 'node:fs';
import { FACTORY_PRESETS, ORIGINAL_PRESETS, getPresetInfo } from '../src/model';
import { referenceLevel } from '../tests/preset-levels';

const trims = new Map<string, number[]>();
const levels: number[] = [];
const peaks: number[] = [];
for (const p of FACTORY_PRESETS) {
  const isOriginal = getPresetInfo(p.id)!.pack === 'Originals';
  const { db, peak } = referenceLevel(isOriginal ? p : { ...p, volume: 1 });
  const gain = isOriginal
    ? 1
    : Math.min(1, Number((10 ** ((-24 - db) / 20)).toFixed(4)), Number((0.47 / peak).toFixed(4)));
  if (!isOriginal) {
    const { family } = getPresetInfo(p.id)!;
    const values = trims.get(family) ?? [];
    values.push(gain);
    trims.set(family, values);
  }
  levels.push(db + 20 * Math.log10(gain));
  peaks.push(peak * gain);
}
levels.sort((a, b) => a - b);
peaks.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      programs: levels.length,
      originals: ORIGINAL_PRESETS.length,
      minDb: levels[0],
      p05Db: levels[Math.floor(levels.length * 0.05)],
      medianDb: levels[Math.floor(levels.length * 0.5)],
      p95Db: levels[Math.floor(levels.length * 0.95)],
      maxDb: levels.at(-1),
      maxPeak: peaks.at(-1),
    },
    null,
    2,
  ),
);
if (process.argv.includes('--write')) {
  const rows = [...trims].map(
    ([family, gains]) => '  ' + JSON.stringify(family) + ': ' + JSON.stringify(gains) + ',',
  );
  writeFileSync(
    new URL('../src/model/banks/trims.ts', import.meta.url),
    '// Measured pre-limiter gains for the reference phrase in tests/preset-levels.ts.\nexport const VOLUMES: Record<string, number[]> = {\n' +
      rows.join('\n') +
      '\n};\n',
  );
}
