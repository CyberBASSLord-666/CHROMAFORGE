import { FACTORY_PRESETS, getPresetInfo, type PresetInfo } from '../presets';
import { recordedBankInfo } from '../recorded';
import type { Patch } from '../types';

export interface LibraryEntry {
  patch: Patch;
  info?: PresetInfo;
  text: string;
  name: string;
  role: string;
  pack: string;
}
const folded = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export function libraryEntry(patch: Patch): LibraryEntry {
  const info = getPresetInfo(patch.id);
  const role = info?.role ?? patch.category,
    pack = info?.pack ?? 'User';
  const bank = recordedBankInfo(patch.recordedBank, patch.userInstrument);
  return {
    patch,
    name: folded(patch.name),
    info,
    role,
    pack,
    text: folded(
      [
        patch.name,
        patch.category,
        role,
        pack,
        info?.tags,
        info?.family,
        info?.description,
        info?.articulation,
        bank &&
          [
            bank.name,
            bank.description,
            'recorded sampled acoustic multisample velocity layers',
          ].join(' '),
      ].join(' '),
    ),
  };
}
export const FACTORY_ENTRIES = FACTORY_PRESETS.map(libraryEntry);
export function searchLibrary(
  entries: LibraryEntry[], query: string, pack: string, role: string,
  collectionNames?: (entry: LibraryEntry) => readonly string[] | undefined,
) {
  const text = folded(query);
  const tokens = text.split(/\s+/).filter(Boolean);
  const exact: LibraryEntry[] = [],
    prefix: LibraryEntry[] = [],
    named: LibraryEntry[] = [],
    tagged: LibraryEntry[] = [];
  for (const entry of entries) {
    if ((role && entry.role !== role) || (pack && entry.pack !== pack)) continue;
    if (!text) {
      tagged.push(entry);
      continue;
    }
    const groups = collectionNames?.(entry);
    const textToSearch = groups?.length ? entry.text + ' ' + folded(groups.join(' ')) : entry.text;
    if (!tokens.every((token) => textToSearch.includes(token))) continue;
    if (entry.name === text) exact.push(entry);
    else if (entry.name.startsWith(text)) prefix.push(entry);
    else if (tokens.every((token) => entry.name.includes(token))) named.push(entry);
    else tagged.push(entry);
  }
  return text ? [...exact, ...prefix, ...named, ...tagged] : tagged;
}

export const FAVORITES_KEY = 'chromaforge.preset-favorites.v1';
export function readFavorites(storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  const raw = storage.getItem(FAVORITES_KEY);
  if (!raw) return new Set();
  const list: unknown = JSON.parse(raw);
  if (
    !Array.isArray(list) ||
    !list.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 96)
  )
    throw Error('Invalid preset favorites');
  return new Set(list);
}
export function writeFavorite(
  id: string,
  selected: boolean,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): Set<string> {
  const latest = readFavorites(storage);
  if (selected) latest.add(id);
  else latest.delete(id);
  storage.setItem(FAVORITES_KEY, JSON.stringify([...latest]));
  return latest;
}
