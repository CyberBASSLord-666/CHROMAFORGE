/** Slots follow the visible piano from low C through the C three octaves up.
 * Bind physical key codes so a layout or modifier change cannot lose a keyup. */
export interface ComputerKeymap {
  notes: (string | null)[];
  pads: (string | null)[];
  sustain: string | null;
  labels?: Record<string, string>;
}
const legacyNotes = [
  'KeyA',
  'KeyW',
  'KeyS',
  'KeyE',
  'KeyD',
  'KeyF',
  'KeyT',
  'KeyG',
  'KeyY',
  'KeyH',
  'KeyU',
  'KeyJ',
  'KeyK',
  'KeyO',
  'KeyL',
  'KeyP',
  'Semicolon',
  'Quote',
];
export const DEFAULT_KEYMAP: ComputerKeymap = {
  notes: [...legacyNotes, ...Array<string | null>(37 - legacyNotes.length).fill(null)],
  pads: Array.from({ length: 8 }, (_, i) => 'Digit' + (i + 1)),
  sustain: 'Backquote',
};
const symbols: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: 'Intl \\',
  IntlRo: 'ろ',
  IntlYen: '¥',
  NumpadDecimal: 'Num .',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num ×',
  NumpadDivide: 'Num /',
};
export function isPlayingKey(code: unknown): code is string {
  return (
    typeof code === 'string' &&
    (/^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9])$/.test(code) || Object.hasOwn(symbols, code))
  );
}
export function keycap(code: string | null | undefined, map: ComputerKeymap) {
  if (!code) return '';
  return (
    map.labels?.[code] ||
    symbols[code] ||
    code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ')
  );
}
export function parseComputerKeymap(v: unknown): ComputerKeymap {
  const raw = v as Partial<ComputerKeymap> | null;
  if (
    !raw ||
    !Array.isArray(raw.notes) ||
    raw.notes.length !== 37 ||
    !Array.isArray(raw.pads) ||
    raw.pads.length !== 8
  )
    throw Error('Expected 37 note keys and eight chord-pad keys.');
  const codes = new Set<string>();
  function check(code: unknown): string | null {
    if (code === null) return null;
    if (!isPlayingKey(code)) throw Error('Unsupported computer playing key.');
    if (codes.has(code)) throw Error('A physical key can play only one note, pad or pedal.');
    codes.add(code);
    return code;
  }
  const map: ComputerKeymap = {
    notes: Array.from(raw.notes, check),
    pads: Array.from(raw.pads, check),
    sustain: check(raw.sustain),
  };
  if (raw.labels !== undefined) {
    if (!raw.labels || typeof raw.labels !== 'object' || Array.isArray(raw.labels))
      throw Error('Invalid keycap labels.');
    const labels: Record<string, string> = {};
    for (const [code, label] of Object.entries(raw.labels)) {
      if (
        !codes.has(code) ||
        typeof label !== 'string' ||
        !label.trim() ||
        label.length > 12 ||
        /[\u0000-\u001f\u007f]/.test(label)
      )
        throw Error('Invalid keycap label.');
      labels[code] = label;
    }
    if (Object.keys(labels).length) map.labels = labels;
  }
  return map;
}
export type KeySlot = { kind: 'notes' | 'pads'; index: number } | { kind: 'sustain' };
export function slotCode(map: ComputerKeymap, slot: KeySlot) {
  return slot.kind === 'sustain' ? map.sustain : map[slot.kind][slot.index];
}
function write(map: ComputerKeymap, slot: KeySlot, code: string | null) {
  if (slot.kind === 'sustain') map.sustain = code;
  else map[slot.kind][slot.index] = code;
}
export function bindingFor(map: ComputerKeymap, code: string): KeySlot | undefined {
  if (map.sustain === code) return { kind: 'sustain' };
  const note = map.notes.indexOf(code);
  if (note >= 0) return { kind: 'notes', index: note };
  const pad = map.pads.indexOf(code);
  if (pad >= 0) return { kind: 'pads', index: pad };
}
export function assignComputerKey(
  map: ComputerKeymap,
  slot: KeySlot,
  code: string | null,
  legend?: string,
): ComputerKeymap {
  if (
    slot.kind !== 'sustain' &&
    (!Number.isInteger(slot.index) || slot.index < 0 || slot.index >= map[slot.kind].length)
  )
    throw Error('Unknown playing control.');
  if (code !== null && !isPlayingKey(code))
    throw Error('Use a letter, digit, punctuation or numeric keypad key.');
  const next: ComputerKeymap = { notes: [...map.notes], pads: [...map.pads], sustain: map.sustain };
  const labels = { ...map.labels },
    old = slotCode(map, slot);
  if (old) delete labels[old];
  const displaced = code ? bindingFor(next, code) : undefined;
  if (displaced) write(next, displaced, null);
  write(next, slot, code);
  if (
    code &&
    legend &&
    Array.from(legend).length === 1 &&
    legend.trim() &&
    !code.startsWith('Numpad')
  )
    labels[code] = legend.toLocaleUpperCase();
  if (Object.keys(labels).length) next.labels = labels;
  return next;
}
