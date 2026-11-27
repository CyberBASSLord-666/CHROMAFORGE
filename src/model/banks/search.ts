import { FACTORY_PRESETS, getPresetInfo, type PresetInfo } from '../presets';
import type { Patch } from '../types';

export interface LibraryEntry {
  patch: Patch;
  info?: PresetInfo;
  text: string;
  role: string;
  pack: string;
}
const folded = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
export function libraryEntry(patch: Patch): LibraryEntry {
  const info = getPresetInfo(patch.id);
  const role = info?.role ?? patch.category,
    pack = info?.pack ?? 'User';
  return {
    patch,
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
        info?.description,
        info?.articulation,
      ].join(' '),
    ),
  };
}
export const FACTORY_ENTRIES = FACTORY_PRESETS.map(libraryEntry);
export function searchLibrary(entries: LibraryEntry[], query: string, pack: string, role: string) {
  const tokens = folded(query.trim()).split(/\s+/).filter(Boolean);
  return entries.filter(
    (e) =>
      (!role || e.role === role) &&
      (!pack || e.pack === pack) &&
      tokens.every((t) => e.text.includes(t)),
  );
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
