import { phraseUsesVariation } from '../loop/noteVariation';
import { parseGrooves, type Groove } from '../loop/groove';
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
import { FM_DEFAULTS, record, textField, type ControlTarget } from './types';
import type { Patch } from './types';

export interface Project {
  format: 'chromaforge.project';
  version: 4 | 5 | 6 | 7 | 8 | 9 | 10;
  grooves?: Groove[];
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
  if (
    p.version !== 1 &&
    p.version !== 2 &&
    p.version !== 3 &&
    p.version !== 4 &&
    p.version !== 5 &&
    p.version !== 6 &&
    p.version !== 7 &&
    p.version !== 8 &&
    p.version !== 9 &&
    p.version !== 10
  )
    throw new Error('Unsupported CHROMAFORGE project version');
  const phrase = parsePhrase(p.phrase);
  const timeline = p.version >= 4 ? parseTimeline(p.timeline) : emptyTimeline(phrase.bpm);
  const studio = p.version >= 3 ? parseStudio(p.studio) : emptyStudio();
  // Older instruments can open ordinary Studio sessions but cannot interpret timed hits or GM programs.
  const extended =
    studio.scenes.length > 8 ||
    studio.tracks.some(
      (track) =>
        !!track.midiProgram ||
        Object.values(track.clips).some((clip) => clip.kind === 'drums' && clip.hits !== undefined),
    );
  const patch = parsePatch(p.patch);
  const midi = parseMidiSettings(p.midi);
  const controller =
    p.version === 1 ? defaultControllerSettings() : parseControllerSettings(p.controller);
  const isFmControl = (target: ControlTarget) => target === 'fmRatio' || target === 'fmIndex';
  const extendedPatch = (sound: Patch) =>
    !!sound.tuning ||
    sound.osc1 === 'fm' ||
    sound.osc2 === 'fm' ||
    sound.fmRatio !== FM_DEFAULTS.fmRatio ||
    sound.fmIndex !== FM_DEFAULTS.fmIndex ||
    sound.fmDecay !== FM_DEFAULTS.fmDecay ||
    isFmControl(sound.visual.xTarget) ||
    isFmControl(sound.visual.yTarget) ||
    Object.values(sound.mappings).some((mapping) => isFmControl(mapping.target));
  const fmAutomation = (part: Phrase) =>
    part.layers.some((layer) =>
      layer.events.some(({ event }) => event.type === 'automation' && isFmControl(event.target)),
    );
  const needsV6 =
    !!studio.conductor ||
    timeline.tracks.some((track) => track.studioPrint) ||
    extendedPatch(patch) ||
    fmAutomation(phrase) ||
    controller.faders.some(isFmControl) ||
    midi.profiles.some((profile) =>
      profile.bindings.some((binding) => isFmControl(binding.target)),
    ) ||
    studio.tracks.some(
      (track) =>
        track.devices ||
        extendedPatch(track.patch) ||
        Object.values(track.clips).some(
          (clip) => clip.kind === 'synth' && (clip.continuity || fmAutomation(clip.phrase)),
        ),
    );
  const grooves = parseGrooves(p.grooves);
  const usesTable = (sound: Patch) =>
    sound.visual.pitchReference !== undefined ||
    !!sound.tuning?.keyboardMap ||
    sound.osc1 === 'wavetable' ||
    sound.osc2 === 'wavetable' ||
    sound.trimDb !== undefined ||
    sound.waveTable !== undefined ||
    sound.waveFrames !== undefined ||
    sound.wavePosition !== undefined ||
    sound.lfoTarget === 'wavePosition' ||
    sound.visual.xTarget === 'wavePosition' ||
    sound.visual.yTarget === 'wavePosition' ||
    Object.values(sound.mappings).some((mapping) => mapping.target === 'wavePosition');
  const tableAutomation = (part: Phrase) =>
    part.layers.some((layer) =>
      layer.events.some(
        ({ event }) => event.type === 'automation' && event.target === 'wavePosition',
      ),
    );
  const needsV7 =
    grooves.length > 0 ||
    studio.routing !== undefined ||
    !!patch.visual.stageView ||
    usesTable(patch) ||
    tableAutomation(phrase) ||
    controller.keymap !== undefined ||
    controller.faders.includes('wavePosition') ||
    midi.profiles.some((profile) =>
      profile.bindings.some((binding) => binding.target === 'wavePosition'),
    ) ||
    studio.arrangement.some((step) => step.beats !== undefined || step.launch !== undefined) ||
    studio.tracks.some(
      (track) =>
        track.route ||
        track.patch.visual.stageView ||
        usesTable(track.patch) ||
        Object.values(track.clips).some(
          (clip) =>
            (clip.kind === 'sample' && !!clip.slices) ||
            (clip.kind === 'synth' && tableAutomation(clip.phrase)),
        ),
    );
  const stringTarget = (target: string) =>
    ['stringPosition', 'stringDamping', 'stringDecay', 'stringSympathy'].includes(target);
  const stringPatch = (sound: Patch) =>
    sound.osc1 === 'string' ||
    sound.osc2 === 'string' ||
    sound.stringExciter !== undefined ||
    sound.stringPosition !== undefined ||
    sound.stringDamping !== undefined ||
    sound.stringDecay !== undefined ||
    sound.stringSympathy !== undefined ||
    stringTarget(sound.visual.xTarget) ||
    stringTarget(sound.visual.yTarget) ||
    stringTarget(sound.lfoTarget) ||
    Object.values(sound.mappings).some((m) => stringTarget(m.target));
  const extendedPhrase = (p: Phrase) =>
    phraseUsesVariation(p) ||
    p.layers.some((layer) =>
      layer.events.some(({ event }) => event.type === 'automation' && stringTarget(event.target)),
    );
  const needsV10 =
    !!patch.recordedBank || studio.tracks.some((track) => !!track.patch.recordedBank);
  // Older apps must reject a balance law they would otherwise play differently.
  const needsV9 = timeline.tracks.some((track) => track.panLaw === 'constant-power-balance');
  const needsV8 =
    !!timeline.compGroups?.length ||
    !!studio.automation?.length ||
    !!studio.routing?.groups.some((g) => g.duck) ||
    stringPatch(patch) ||
    extendedPhrase(phrase) ||
    controller.faders.some(stringTarget) ||
    midi.profiles.some((pr) => pr.bindings.some((b) => stringTarget(b.target))) ||
    studio.tracks.some(
      (t) =>
        !!t.midiOut ||
        stringPatch(t.patch) ||
        Object.values(t.clips).some((c) => c.kind === 'synth' && extendedPhrase(c.phrase)),
    );
  return {
    format: 'chromaforge.project',
    ...(grooves.length ? { grooves } : {}),
    version: needsV10
      ? 10
      : needsV9
        ? 9
        : needsV8
          ? 8
          : needsV7
            ? 7
            : needsV6
              ? 6
              : extended
                ? 5
                : 4,
    timeline,
    arp: p.version >= 3 ? parseArpSettings(p.arp) : defaultArpSettings(),
    studio,
    name: textField(p.name, 'project name'),
    patch,
    phrase,
    midi,
    controller,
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
  grooves?: Groove[],
): Project {
  return parseProject({
    format: 'chromaforge.project',
    version: 4,
    grooves,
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
