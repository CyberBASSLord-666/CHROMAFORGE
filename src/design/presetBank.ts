import { parsePatch } from '../model/presets';
import type { Patch } from '../model/types';
import { newId, record } from '../model/types';
import { MAX_PROJECT_BYTES, loadUserPresets, saveUserPresets } from '../model/project';

const format = 'chromaforge.preset-bank';
const maximum = 256;
function patches(input: unknown): Patch[] {
  if (!Array.isArray(input) || input.length > maximum)
    throw Error('A bank can contain up to 256 user presets.');
  const result = input.map(parsePatch);
  if (
    result.some((p) => !p.id.startsWith('user-')) ||
    new Set(result.map((p) => p.id)).size !== result.length
  )
    throw Error('The bank contains invalid or repeated user preset IDs.');
  return result;
}
export function encodeBank(list: Patch[]): Blob {
  const raw = new Blob([JSON.stringify({ format, version: 1, patches: patches(list) })], {
    type: 'application/json',
  });
  if (raw.size > MAX_PROJECT_BYTES) throw Error('Preset banks must fit within 16 MiB.');
  return raw;
}
export async function readBank(file: Blob): Promise<Patch[]> {
  if (file.size > MAX_PROJECT_BYTES) throw Error('Preset banks must fit within 16 MiB.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw Error('The bank file contains unreadable JSON.');
  }
  const data = record(parsed);
  if (data.format !== format || data.version !== 1)
    throw Error('Choose a CHROMAFORGE version 1 preset bank.');
  return patches(data.patches);
}
function soundKey(p: Patch) {
  return JSON.stringify({ ...p, name: '', id: '' });
}
function importedName(name: string, index: number) {
  const suffix = ' (import ' + index + ')';
  return name.slice(0, 96 - suffix.length) + suffix;
}
/** Preserve the current shelf and every distinct incoming sound. Re-importing a conflict is idempotent. */
export function mergeBank(saved: Patch[], incoming: Patch[]) {
  const next = patches(saved);
  const names = new Map<string, Set<string>>();
  function indexName(name: string, key: string) {
    const tones = names.get(name) ?? new Set<string>();
    tones.add(key);
    names.set(name, tones);
  }
  next.forEach((p) => indexName(p.name, soundKey(p)));
  const ids = new Set(next.map((p) => p.id));
  let duplicates = 0;
  for (const candidate of patches(incoming)) {
    const tone = soundKey(candidate);
    let name = candidate.name,
      index = 1;
    while (names.has(name) && !names.get(name)!.has(tone))
      name = importedName(candidate.name, ++index);
    if (names.get(name)?.has(tone)) {
      duplicates++;
      continue;
    }
    if (next.length >= maximum)
      throw Error('This import would exceed the 256 user-preset limit. Your shelf was kept.');
    let id = candidate.id;
    while (ids.has(id)) id = 'user-' + newId();
    indexName(name, tone);
    ids.add(id);
    next.push({ ...candidate, id, name });
  }
  return { patches: next, added: next.length - saved.length, duplicates };
}

export async function writeUserShelf(transform: (current: Patch[]) => Patch[]): Promise<Patch[]> {
  const write = () => {
    const next = transform(loadUserPresets());
    saveUserPresets(next);
    return next;
  };
  return navigator.locks ? navigator.locks.request('chromaforge.user-presets', write) : write();
}
