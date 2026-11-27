import { defaultArpSettings, parseArpSettings, type ArpSettings } from '../arp/settings';
import { emptyTimeline, parseTimeline, type TimelineState } from '../timeline/model';
import { emptyStudio, parseStudio, type StudioState } from '../studio/model';
import { parsePhrase } from '../loop/phrase';
import type { Phrase } from '../loop/phrase';
import { parseMidiSettings } from '../midi/settings';
import type { MidiSettings } from '../midi/settings';
import {
  defaultControllerSettings,
  parseControllerSettings,
  type KeyboardSettings,
} from './controller';
import { parsePatch } from './presets';
import { record, textField } from './types';
import type { Patch } from './types';

export interface Project {
  format: 'chromaforge.project';
  version: 4 | 5;
  timeline: TimelineState;
  studio: StudioState;
  arp: ArpSettings;
  name: string;
  patch: Patch;
  phrase: Phrase;
  midi: MidiSettings;
  controller: KeyboardSettings;
}
export const PRESETS_KEY = 'chromaforge.presets.v1';
export const MAX_PROJECT_BYTES = 16 * 1024 * 1024;
function json(input: unknown): unknown {
  if (typeof input !== 'string') return input;
  // UTF-8 may require more than one byte per JavaScript string code unit.
  if (
    input.length > MAX_PROJECT_BYTES ||
    (input.length > MAX_PROJECT_BYTES / 3 && new Blob([input]).size > MAX_PROJECT_BYTES)
  ) {
    throw new Error('Project exceeds the 16 MiB import limit');
  }
  try {
    return JSON.parse(input);
  } catch {
    throw new Error('The file contains invalid JSON');
  }
}
export function parseProject(input: unknown): Project {
  const p = record(json(input));
  if (p.format !== 'chromaforge.project') throw new Error('Choose a CHROMAFORGE project file');
  if (p.version !== 1 && p.version !== 2 && p.version !== 3 && p.version !== 4 && p.version !== 5)
    throw new Error('Unsupported CHROMAFORGE project version');
  const phrase = parsePhrase(p.phrase);
  const studio = p.version >= 3 ? parseStudio(p.studio) : emptyStudio();
  // Older instruments can open ordinary Studio sessions but cannot interpret timed hits or GM programs.
  const extended =
    studio.scenes.length > 8 ||
    studio.tracks.some(
      (track) =>
        !!track.midiProgram ||
        Object.values(track.clips).some((clip) => clip.kind === 'drums' && clip.hits !== undefined),
    );
  return {
    format: 'chromaforge.project',
    version: extended ? 5 : 4,
    timeline: p.version >= 4 ? parseTimeline(p.timeline) : emptyTimeline(phrase.bpm),
    arp: p.version >= 3 ? parseArpSettings(p.arp) : defaultArpSettings(),
    studio,
    name: textField(p.name, 'project name'),
    patch: parsePatch(p.patch),
    phrase,
    midi: parseMidiSettings(p.midi),
    controller:
      p.version === 1 ? defaultControllerSettings() : parseControllerSettings(p.controller),
  };
}
export function makeProject(
  name: string,
  patch: Patch,
  phrase: Phrase,
  midi: MidiSettings,
  controller: KeyboardSettings = defaultControllerSettings(),
  studio: StudioState = emptyStudio(),
  arp: ArpSettings = defaultArpSettings(),
  timeline: TimelineState = emptyTimeline(phrase.bpm),
): Project {
  return parseProject({
    format: 'chromaforge.project',
    version: 4,
    timeline,
    studio,
    arp,
    name,
    patch,
    phrase,
    midi,
    controller,
  });
}
export function exportProject(p: Project): string {
  const result = JSON.stringify(parseProject(p));
  if (new Blob([result]).size > MAX_PROJECT_BYTES)
    throw new Error('Project exceeds the 16 MiB export limit');
  return result;
}
function parseShelf(input: unknown): Patch[] {
  const shelf = record(input);
  if (shelf.version !== 1 || !Array.isArray(shelf.patches) || shelf.patches.length > 256)
    throw new Error('Invalid user preset collection');
  const patches = shelf.patches.map(parsePatch);
  if (
    new Set(patches.map((p) => p.id)).size !== patches.length ||
    patches.some((p) => !p.id.startsWith('user-'))
  )
    throw new Error('Invalid user preset IDs');
  return patches;
}
export function loadUserPresets(storage: Pick<Storage, 'getItem'> = localStorage): Patch[] {
  const raw = storage.getItem(PRESETS_KEY);
  return raw === null ? [] : parseShelf(json(raw));
}
export function saveUserPresets(
  patches: Patch[],
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  storage.setItem(
    PRESETS_KEY,
    JSON.stringify({ version: 1, patches: parseShelf({ version: 1, patches }) }),
  );
}
