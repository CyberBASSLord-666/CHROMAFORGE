import { bounded, record, textField } from './types';

export interface ScaleTuning {
  name: string;
  /** Steps above the implicit unison in keyboard order. The final step is the repeat interval. */
  cents: number[];
  referenceNote: number;
  referenceHz: number;
}
const MAX_DEGREES = 256;
export const MAX_SCALE_BYTES = 64 * 1024;
const MAX_CENTS = 9600;
export function equalTemperament(): ScaleTuning {
  return {
    name: '12-tone equal temperament',
    cents: Array.from({ length: 12 }, (_, i) => 100 * (i + 1)),
    referenceNote: 69,
    referenceHz: 440,
  };
}
export function parseTuning(input: unknown): ScaleTuning {
  const raw = record(input);
  if (!Array.isArray(raw.cents) || !raw.cents.length || raw.cents.length > MAX_DEGREES)
    throw Error('A tuning needs 1–256 scale degrees, including the repeat interval.');
  const referenceNote = bounded(raw.referenceNote, 0, 127, 'reference MIDI note');
  if (!Number.isInteger(referenceNote)) throw Error('Choose a whole-number reference MIDI note.');
  return {
    name: textField(raw.name, 'scale name'),
    cents: raw.cents.map((n) =>
      bounded(n, -MAX_CENTS, MAX_CENTS, 'degree in cents (−9,600 to +9,600)'),
    ),
    referenceNote,
    referenceHz: bounded(raw.referenceHz, 1, 20000, 'reference frequency (1–20,000 Hz)'),
  };
}
function degree(line: string, index: number): number {
  const cents = /^([+-]?(?:\d+\.\d*|\.\d+))(?=\s|$)/u.exec(line);
  if (cents) return Number(cents[1]);
  const ratio = /^\+?(\d+)(?:\s*\/\s*\+?(\d+))?(?=\s|$)(?!\s*\/)/u.exec(line);
  if (ratio) {
    const a = Number(ratio[1]),
      b = Number(ratio[2] ?? 1);
    if (a > 0 && b > 0 && a <= 2147483647 && b <= 2147483647) return 1200 * Math.log2(a / b);
  }
  throw Error(
    'Invalid degree ' +
      (index + 1) +
      '. Use cents with a decimal point or a positive integer ratio.',
  );
}
export function readScala(
  bytes: ArrayBuffer,
  filename: string,
  reference: ScaleTuning,
): ScaleTuning {
  if (bytes.byteLength > MAX_SCALE_BYTES) throw Error('Choose a Scala file up to 64 KiB.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('iso-8859-1').decode(bytes);
  }
  const rows = text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('!'));
  const desc = rows.shift();
  const data = rows.filter(Boolean);
  if (!/^\+?\d+$/.test(data[0] ?? ''))
    throw Error('The second Scala line must specify the number of degrees.');
  const count = Number(data.shift());
  if (!Number.isInteger(count) || count < 1 || count > MAX_DEGREES)
    throw Error('Choose a scale with 1–256 degrees, including its repeat interval.');
  if (data.length !== count)
    throw Error('Expected ' + count + ' scale degrees and found ' + data.length + '.');
  return parseTuning({
    name: (desc || filename.replace(/\.scl$/i, '') || 'Imported scale').slice(0, 96),
    cents: data.map(degree),
    referenceNote: reference.referenceNote,
    referenceHz: reference.referenceHz,
  });
}
