import { bounded, record, textField } from './types';

export interface KeyboardMap {
  name: string;
  firstKey: number;
  lastKey: number;
  middleKey: number;
  formalOctave: number;
  /** Null is Scala's x. No entries means a linear mapping from the middle key. */
  degree: (number | null)[];
}
export interface ScaleTuning {
  keyboardMap?: KeyboardMap;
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
  const keyboardMap =
    raw.keyboardMap === undefined ? undefined : parseKeyMap(raw.keyboardMap, referenceNote);
  return {
    ...(keyboardMap ? { keyboardMap } : {}),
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
    ...(reference.keyboardMap ? { keyboardMap: reference.keyboardMap } : {}),
    referenceNote: reference.referenceNote,
    referenceHz: reference.referenceHz,
  });
}

function whole(n: unknown, low: number, high: number, name: string) {
  const value = bounded(n, low, high, name);
  if (!Number.isInteger(value)) throw Error('Expected an integer ' + name + '.');
  return value;
}
function parseKeyMap(input: unknown, ref: number): KeyboardMap {
  const r = record(input);
  const firstKey = whole(r.firstKey, 0, 127, 'first mapped MIDI key'),
    lastKey = whole(r.lastKey, 0, 127, 'last mapped MIDI key');
  if (firstKey > lastKey) throw Error('The last mapped key must follow the first.');
  const middleKey = whole(r.middleKey, 0, 127, 'middle MIDI key');
  if (!Array.isArray(r.degree) || r.degree.length > 256)
    throw Error('Choose a mapping with 0–256 entries.');
  const degree = r.degree.map((n) =>
    n === null ? null : whole(n, -2147483648, 2147483647, 'mapped scale degree'),
  );
  if (
    degree.length &&
    degree[(((ref - middleKey) % degree.length) + degree.length) % degree.length] === null
  )
    throw Error('The reference MIDI note must map to a scale degree.');
  return {
    name: textField(r.name, 'keyboard map name'),
    firstKey,
    lastKey,
    middleKey,
    formalOctave: whole(r.formalOctave, -2147483648, 2147483647, 'formal octave degree'),
    degree,
  };
}
/** Scala's seven numeric header rows precede the degree sequence. Unwritten
 * trailing entries mean unmapped keys; a map of size zero uses consecutive degrees. */
export function readKeyboardMap(
  bytes: ArrayBuffer,
  filename: string,
  scale: ScaleTuning,
): ScaleTuning {
  if (bytes.byteLength > MAX_SCALE_BYTES) throw Error('Choose a Scala file up to 64 KiB.');
  const lines = new TextDecoder()
    .decode(bytes)
    .split(/\r?\n|\r/)
    .map((line) => line.split('!', 1)[0].trim())
    .filter(Boolean);
  if (lines.length < 7) throw Error('A Scala keyboard map needs seven header rows.');
  function integer(s: string) {
    if (!/^[+-]?\d+$/.test(s)) throw Error('Invalid integer in keyboard map.');
    return Number(s);
  }
  const size = whole(integer(lines[0]), 0, 256, 'keyboard mapping size');
  if (lines.length > 7 + size)
    throw Error('The mapping contains more entries than its declared size.');
  if (!/^[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(lines[5]))
    throw Error('Invalid reference frequency.');
  const degree = Array.from({ length: size }, (_, i) =>
    !lines[7 + i] || /^x$/i.test(lines[7 + i]) ? null : integer(lines[7 + i]),
  );
  return parseTuning({
    ...scale,
    referenceNote: integer(lines[4]),
    referenceHz: Number(lines[5]),
    keyboardMap: {
      name:
        filename
          .replace(/\.kbm$/i, '')
          .trim()
          .slice(0, 96) || 'Imported keyboard map',
      firstKey: integer(lines[1]),
      lastKey: integer(lines[2]),
      middleKey: integer(lines[3]),
      formalOctave: integer(lines[6]),
      degree,
    },
  });
}
