import { transactRevision } from '../ui/Sessions';
import { parsePatch } from '../model/presets';
import type { Patch } from '../model/types';
import { newId, record } from '../model/types';
import {
  MAX_PROJECT_BYTES,
  PRESETS_KEY,
  loadUserPresets,
  parseShelf,
  packShelf,
} from '../model/project';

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
  const raw = new Blob([JSON.stringify({ format, ...packShelf(list) })], {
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
  if (data.format !== format) throw Error('Choose a CHROMAFORGE preset bank.');
  return parseShelf(data);
}
function soundKey(p: Patch) {
  return JSON.stringify({ ...p, userInstrument: undefined, name: '', id: '' });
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

function shelfRevision() {
  const index = localStorage.getItem(PRESETS_KEY);
  if (!index || index.length > 250) return null;
  const info = JSON.parse(index);
  return info?.backend === 'sample-shelf-v1' && typeof info.revision === 'string'
    ? info.revision
    : null;
}
export const hasLargeUserShelf = () => !!shelfRevision();
const revisionKey = (id: string) => 'preset-shelf/' + id;

export async function readUserShelf(): Promise<Patch[]> {
  const revision = shelfRevision();
  if (!revision) return loadUserPresets();
  const read = await transactRevision('readonly', (store) => store.get(revisionKey(revision)));
  if (revision !== shelfRevision()) return readUserShelf();
  if (typeof read !== 'string')
    throw Error('The saved preset library is unavailable. Restore its bank backup.');
  return parseShelf(JSON.parse(read));
}
export async function writeUserShelf(transform: (current: Patch[]) => Patch[]): Promise<Patch[]> {
  const write = async () => {
    const patches = parseShelf({ version: 1, patches: transform(await readUserShelf()) });
    const json = JSON.stringify(packShelf(patches));
    const bytes = new Blob([json]).size;
    if (bytes > MAX_PROJECT_BYTES)
      throw Error(
        'The preset bank exceeds 16 MiB. Export a separate instrument or reduce the recordings.',
      );
    const old = shelfRevision();
    let revision: string | undefined;
    try {
      if (bytes < 512 * 1024) localStorage.setItem(PRESETS_KEY, json);
      else {
        revision = newId();
        await transactRevision('readwrite', (store) => store.add(json, revisionKey(revision!)));
        localStorage.setItem(PRESETS_KEY, JSON.stringify({ backend: 'sample-shelf-v1', revision }));
      }
    } catch (error) {
      if (revision)
        void transactRevision('readwrite', (store) => store.delete(revisionKey(revision!))).catch(
          () => {},
        );
      throw error;
    }
    if (old)
      void transactRevision('readwrite', (store) => store.delete(revisionKey(old))).catch(() => {});
    return patches;
  };
  return navigator.locks ? navigator.locks.request('chromaforge.user-presets', write) : write();
}
