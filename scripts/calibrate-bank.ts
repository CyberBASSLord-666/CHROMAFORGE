// node --import tsx scripts/calibrate-bank.ts [--write]
// Legacy gains are release data. Re-measure them for the report; calibrate only new voices.
import { writeFileSync } from 'node:fs';
import { FACTORY_PRESETS, LEGACY_PROGRAMS, getPresetInfo } from '../src/model';
import { referenceLevel, registerPeak } from '../tests/preset-levels';

const trims = new Map<string, number[]>();
const levels: number[] = [],
  peaks: number[] = [],
  quiet: string[] = [];
for (const [i, p] of FACTORY_PRESETS.entries()) {
  const legacy = i < LEGACY_PROGRAMS || p.id.startsWith('factory-string-');
  const source = legacy ? p : { ...p, volume: 1, trimDb: 0 };
  const { db, peak } = referenceLevel(source);
  const stressed = legacy ? 0 : registerPeak(source);
  const gain = legacy
    ? 1
    : Math.min(
        6.2,
        Math.floor((1e4 * 0.72) / Math.max(0.00001, stressed)) / 1e4,
        Math.round(1e4 * 10 ** ((-24 - db) / 20)) / 1e4,
        Math.floor((1e4 * 0.47) / peak) / 1e4,
      );
  const finalDb = db + 20 * Math.log10(gain);
  if (!Number.isFinite(finalDb) || finalDb < -32) quiet.push(p.name + ' ' + finalDb.toFixed(1));
  if (!legacy) {
    const { family } = getPresetInfo(p.id)!;
    const values = trims.get(family) ?? [];
    values.push(gain);
    trims.set(family, values);
  }
  levels.push(finalDb);
  peaks.push(peak * gain);
}
levels.sort((a, b) => a - b);
peaks.sort((a, b) => a - b);
console.log(
  JSON.stringify(
    {
      programs: levels.length,
      minDb: levels[0],
      p05Db: levels[Math.floor(levels.length * 0.05)],
      medianDb: levels[Math.floor(levels.length * 0.5)],
      p95Db: levels[Math.floor(levels.length * 0.95)],
      maxDb: levels.at(-1),
      maxPeak: peaks.at(-1),
      quiet,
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
    new URL('../src/model/banks/expansionTrims.ts', import.meta.url),
    '// Reference phrase calibration. Regenerate with scripts/calibrate-bank.ts --write.\nexport const EXPANSION_TRIMS: Record<string, number[]> = {\n' +
      rows.join('\n') +
      '\n};\n',
  );
}
