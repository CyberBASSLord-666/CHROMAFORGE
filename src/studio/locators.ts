import { bounded, record, textField } from '../model/types';
import type { StudioState } from './model';
import { REGION_END_LIMIT } from './linearRegions';

export interface SongLocator {
  id: string;
  name: string;
  beat: number;
}
export const LOCATOR_LIMIT = 512;
export const LOCATOR_MIDI_TAG = 'CHROMAFORGE named locator';

export function parseLocators(raw: unknown): SongLocator[] {
  if (!Array.isArray(raw) || raw.length > LOCATOR_LIMIT)
    throw Error('A song can hold up to 512 locators.');
  const ids = new Set<string>();
  return raw
    .map((value) => {
      const row = record(value);
      const id = textField(row.id, 'locator ID', 96);
      if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id))
        throw Error('Invalid or duplicate locator ID.');
      ids.add(id);
      const name = textField(row.name, 'locator name', 80).trim();
      const beat = bounded(row.beat, 0, REGION_END_LIMIT, 'locator beat');
      return { id, name, beat };
    })
    .sort((a, b) => a.beat - b.beat);
}
export function setLocator(studio: StudioState, entry: SongLocator): StudioState {
  const current = studio.locators ?? [];
  const list = current.filter((l) => l.id !== entry.id);
  return { ...studio, locators: parseLocators([...list, entry]) };
}
export function removeLocator(studio: StudioState, id: string): StudioState {
  return { ...studio, locators: studio.locators?.filter((l) => l.id !== id) };
}
