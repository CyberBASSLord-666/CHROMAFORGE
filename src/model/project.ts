import { isEffectTarget, legacyMixTarget } from '../studio/mixTargets';
import { hasExtendedNativeSettings } from '../native/print';
import { nativeProgramBytes, NATIVE_PROJECT_PROGRAM_BYTES } from '../native/program';
import { liveDevicePlan } from '../devices/live';
import { parseMidiDevices, type MidiDeviceProgram } from '../devices/program';
import { needsExtendedSampler, usesStereoSampler, parseUserInstrument, userInstrumentId, type UserInstrument } from './userInstrument';
import { phraseUsesVariation } from '../loop/noteVariation';
import { parseGrooves, type Groove } from '../loop/groove';
import { phraseUsesGrooveIdentity, studioUsesPersistentGrooves } from '../studio/clipGroove';
import { defaultArpSettings, parseArpSettings, type ArpSettings } from '../arp/settings';
import { emptyTimeline, parseTimeline, type TimelineState } from '../timeline/model';
import { emptyStudio, parseStudio, TRACK_LIMIT, type StudioState } from '../studio/model';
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
import { patchUsesFm4 } from './fm4';
import { FM_DEFAULTS, record, textField, type ControlTarget } from './types';
import type { Patch } from './types';

export interface Project {
  format: 'chromaforge.project';
  version: 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;
  grooves?: Groove[];
  midiDevices?: MidiDeviceProgram[];
  liveMidiDevice?: string;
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
// Share one copy of each bank across tracks. Only validated PCM uses the additional allowance.
export const MAX_SAMPLED_PROJECT_BYTES = 64 * 1024 * 1024;
function checkDocumentSize(input: unknown, bytes: number) {
  if (bytes <= MAX_PROJECT_BYTES) return;
  if (bytes > MAX_SAMPLED_PROJECT_BYTES) throw Error('Sampled project exceeds 64 MiB.');
  let pcmChars = 0;
  const banks = (input as { sampleInstruments?: unknown } | null)?.sampleInstruments;
  if (Array.isArray(banks) && banks.length <= TRACK_LIMIT + 1)
    for (const b of banks) {
      if (!Array.isArray(b?.samples) || b.samples.length > 32) continue;
      for (const sample of b.samples)
        if (typeof sample?.pcm === 'string') pcmChars += sample.pcm.length;
    }
  if (bytes - pcmChars > MAX_PROJECT_BYTES)
    throw Error('Project exceeds the 16 MiB metadata limit.');
}
function json(input: unknown, project = false): unknown {
  if (typeof input !== 'string') return input;
  const limit = project ? MAX_SAMPLED_PROJECT_BYTES : MAX_PROJECT_BYTES;
  if (input.length > limit)
    throw Error(project ? 'Sampled project exceeds 64 MiB.' : 'Preset bank exceeds 16 MiB.');
  // One UTF-16 code unit takes at most three UTF-8 bytes. Avoid rescanning small documents.
  const bytes = input.length > MAX_PROJECT_BYTES / 3 ? new Blob([input]).size : input.length;
  if (bytes > limit)
    throw Error(project ? 'Sampled project exceeds 64 MiB.' : 'Preset bank exceeds 16 MiB.');
  let value;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error('The file contains invalid JSON');
  }
  if (project) checkDocumentSize(value, bytes);
  return value;
}
/** Project documents and preset libraries both share immutable banks by their content ID. */
export function readSamplePool(input: unknown, maximum: number) {
  if (!Array.isArray(input) || !input.length || input.length > maximum)
    throw Error('Invalid sample instrument pool.');
  const banks = new Map<string, UserInstrument>();
  for (const definition of input) {
    const bank = parseUserInstrument(definition);
    const id = userInstrumentId(bank);
    if (banks.has(id)) throw Error('Duplicate project sample instrument.');
    banks.set(id, bank);
  }
  const used = new Set<string>();
  return {
    restore(input: unknown) {
      const sound = record(input),
        id = sound.recordedBank;
      if (typeof id !== 'string' || !banks.has(id)) return sound;
      if (sound.userInstrument !== undefined)
        throw Error('Duplicate sample instrument definition.');
      used.add(id);
      return { ...sound, userInstrument: banks.get(id) };
    },
    finish() {
      if (used.size !== banks.size) throw Error('Unreferenced sample instrument.');
    },
  };
}
export function samplePoolWriter() {
  const banks = new Map<string, UserInstrument>();
  function reference(patch: Patch) {
    if (!patch.userInstrument) return patch;
    const { userInstrument, ...sound } = patch;
    banks.set(patch.recordedBank!, userInstrument);
    return sound;
  }
  return { banks, reference };
}
export function parseProject(input: unknown, documentBytes?: number): Project {
  if (documentBytes !== undefined) checkDocumentSize(input, documentBytes);
  const p = record(json(input, true));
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
    p.version !== 10 &&
    p.version !== 11 &&
    p.version !== 12 &&
    p.version !== 13 &&
    p.version !== 14 &&
    p.version !== 15 &&
    p.version !== 16 &&
    p.version !== 17 &&
    p.version !== 18
  )
    throw new Error('Unsupported CHROMAFORGE project version');
  let rawPatch = p.patch,
    rawStudio = p.studio;
  if (p.sampleInstruments !== undefined) {
    if (p.version < 11) throw Error('Invalid project sample instrument pool.');
    const pool = readSamplePool(p.sampleInstruments, TRACK_LIMIT + 1);
    rawPatch = pool.restore(rawPatch);
    const song = record(rawStudio);
    if (!Array.isArray(song.tracks) || song.tracks.length > TRACK_LIMIT)
      throw Error('Invalid Studio tracks.');
    rawStudio = {
      ...song,
      tracks: song.tracks.map((input) => {
        const track = record(input);
        return { ...track, patch: pool.restore(track.patch) };
      }),
    };
    pool.finish();
  }
  const phrase = parsePhrase(p.phrase);
  const timeline = p.version >= 4 ? parseTimeline(p.timeline) : emptyTimeline(phrase.bpm);
  const studio = p.version >= 3 ? parseStudio(rawStudio) : emptyStudio();
  const nativePrograms = [
    ...studio.tracks.flatMap(track => [track.nativeMonitor?.effect.program, track.frozen?.nativeInsert?.plugin.program]),
    ...timeline.tracks.flatMap(track => track.takes.map(take => take.nativePrint?.program)),
  ];
  const nativeBytes = nativePrograms.reduce((sum, program) => sum + (program ? nativeProgramBytes(program) : 0), 0);
  if (nativeBytes > NATIVE_PROJECT_PROGRAM_BYTES)
    throw Error('Embedded native programs exceed this project’s 8 MiB budget. Remove unused printed takes or omit their embedded programs before saving.');
  // Older instruments can open ordinary Studio sessions but cannot interpret timed hits or GM programs.
  const extended =
    studio.scenes.length > 8 ||
    studio.tracks.some(
      (track) =>
        !!track.midiProgram ||
        Object.values(track.clips).some((clip) => clip.kind === 'drums' && clip.hits !== undefined),
    );
  const patch = parsePatch(rawPatch);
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
  const externalGrooves = parseGrooves(p.grooves);
  if (studio.grooves !== undefined && p.grooves !== undefined) {
    const byId = new Map(externalGrooves.map(groove => [groove.id, JSON.stringify(groove)]));
    if (byId.size !== studio.grooves.length || studio.grooves.some(groove => byId.get(groove.id) !== JSON.stringify(groove)))
      throw Error('This project contains conflicting groove pools. Keep the same groove definitions in Studio and the project pool.');
  }
  const grooves = studio.grooves ?? externalGrooves;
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
  const midiDevices = p.midiDevices === undefined ? [] : parseMidiDevices(p.midiDevices);
  let liveMidiDevice: string | undefined;
  if (p.liveMidiDevice !== undefined) {
    const active = midiDevices.find(device => device.id === p.liveMidiDevice);
    if (!active) throw Error('The active MIDI device is missing from this project.');
    liveDevicePlan(active);
    liveMidiDevice = active.id;
  }
  const hasExpression = (part: Phrase) => part.layers.some((layer) =>
    layer.events.some(({ event }) => event.type === 'noteExpression' || event.type === 'zoneExpression'),
  );
  // Launch behavior, serial effects and raw-cache channel layout change the
  // performance, so older apps must reject documents containing these fields.
  const needsV18 = patchUsesFm4(patch) || usesStereoSampler(patch.userInstrument) ||
    studio.tracks.some(track => patchUsesFm4(track.patch) || usesStereoSampler(track.patch.userInstrument) ||
      track.drumRack?.some(pad => pad.devices !== undefined)) ||
    studioUsesPersistentGrooves(studio) || phraseUsesGrooveIdentity(phrase) ||
    studio.scenes.some(scene => scene.follow !== undefined) ||
    studio.routing?.echoDevices !== undefined || studio.routing?.roomDevices !== undefined ||
    studio.routing?.groups.some(group => group.devices !== undefined) ||
    studio.automation?.some(lane => isEffectTarget(lane.target)) ||
    studio.tracks.some(track =>
      track.devices?.effects?.some(effect => !['filter', 'motion', 'saturation'].includes(effect.kind)) ||
      hasExtendedNativeSettings(track.nativeMonitor?.effect) ||
      hasExtendedNativeSettings(track.frozen?.nativeInsert?.plugin) ||
      Object.values(track.clips).some(clip => clip.launch?.mode === 'repeat' ||
        clip.launch?.follow?.action === 'jump' || clip.launch?.follow?.alternative === 'jump')) ||
    timeline.tracks.some(track => track.devices !== undefined ||
      track.takes.some(take => hasExtendedNativeSettings(take.nativePrint)));
  const needsV17 = studio.tracks.some(track =>
    track.devices?.effects?.length ||
    track.frozen?.sourceChannels !== undefined ||
    Object.values(track.clips).some(clip => clip.launch !== undefined));
  const needsV16 = needsExtendedSampler(patch.userInstrument) ||
    studio.tracks.some(track => needsExtendedSampler(track.patch.userInstrument) || track.devices?.parametric?.length ||
      Object.values(track.clips).some(clip => clip.kind === 'sample' && clip.granular !== undefined) ||
      track.drumRack?.some(pad => pad.pan !== undefined || pad.filter !== undefined)) ||
    midiDevices.some(device => device.nodes.some(node =>
      node.kind === 'scale' || node.kind === 'random' || node.kind === 'chord')) ||
    timeline.tracks.some(track => track.sections.some(section => section.panEnvelope?.length)) ||
    studio.automation?.some(lane => !legacyMixTarget(lane.target) || lane.points.some(p => p.curve === 'exponential'));
  const needsV15 = studio.tracks.some(t => t.nativeMonitor !== undefined);
  const needsV14 = studio.conductor?.tempo.some(p => p.rampTo !== undefined) ||
    timeline.tempo.some(p => p.rampTo !== undefined) ||
    timeline.tracks.some(t => t.takes.some(take => take.warp.some(p => p.tempoRatio !== undefined))) ||
    studio.tracks.some(t => t.frozen && 'nativeInsert' in t.frozen);
  const needsV13 =
    grooves.some((groove) => groove.randomTiming !== undefined) ||
    studio.conductor?.endBeat === 0 ||
    studio.tracks.some((track) => track.regions?.some((region) => region.priorCycle)) ||
    timeline.tracks.some((track) => track.sections.some((section) => section.volumeEnvelope?.length)) ||
    studio.automation?.some((lane) => lane.points.some((point) => point.incomingValue !== undefined));
  const needsV12 = midiDevices.length > 0 || !!timeline.punch || studio.tracks.length > 8 || studio.assets.length > 24 || timeline.tracks.length > 16 ||
    midi.profiles.some((profile) => profile.mpe !== undefined) || hasExpression(phrase) ||
    studio.tracks.some((t) => t.drumRack?.length || t.midiOut?.mpe || Object.values(t.clips).some((clip) => clip.kind === 'synth' && hasExpression(clip.phrase)));
  const needsV11 =
    !!timeline.picture ||
    !!patch.userInstrument ||
    !!studio.locators?.length ||
    studio.tracks.some(
      (track) => !!track.patch.userInstrument || !!track.frozen || track.regions !== undefined,
    ) ||
    timeline.tracks.some((track) => track.takes.some((take) => take.nativePrint));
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
    ...(midiDevices.length ? { midiDevices } : {}),
    ...(liveMidiDevice ? { liveMidiDevice } : {}),
    version: needsV18 ? 18 : needsV17 ? 17 : needsV16 ? 16 : needsV15 ? 15 : needsV14 ? 14 : needsV13 ? 13 : needsV12 ? 12 : needsV11
      ? 11
      : needsV10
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
  midiDevices?: MidiDeviceProgram[],
  liveMidiDevice?: string,
): Project {
  return parseProject({
    format: 'chromaforge.project',
    version: 4,
    grooves,
    midiDevices,
    liveMidiDevice,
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
// The recording payload is immutable. Keep its wire representation across macro
// edits so autosave does not re-encode several megabytes on the playing thread.
const bankWire = new WeakMap<UserInstrument, { json: string; bytes: number; pcmChars: number }>();
function sampleBankWire(source: UserInstrument) {
  const bank = parseUserInstrument(source);
  const known = bankWire.get(bank);
  if (known) return known;
  const json = JSON.stringify(bank);
  const wire = {
    json,
    bytes: new Blob([json]).size,
    pcmChars: bank.samples.reduce((n, s) => n + s.pcm.length, 0),
  };
  bankWire.set(bank, wire);
  return wire;
}
/** Serialize a normalized project once per distinct sample bank, including autosave snapshots. */
export function serializeProject(p: Project): string {
  if (!p.patch.userInstrument && !p.studio.tracks.some((t) => t.patch.userInstrument))
    return JSON.stringify(p);
  const { banks, reference } = samplePoolWriter();
  const patch = reference(p.patch);
  const tracks = p.studio.tracks.map((t) => ({ ...t, patch: reference(t.patch) }));
  const document = JSON.stringify({ ...p, patch, studio: { ...p.studio, tracks } });
  const head = ',"sampleInstruments":[';
  const entries = [...banks.values()].map(sampleBankWire);
  const payload = entries.reduce((n, bank) => n + bank.bytes, 0);
  const pcm = entries.reduce((n, bank) => n + bank.pcmChars, 0);
  // Drop the document's closing brace, insert a field, and append the two closers.
  const total = new Blob([document]).size + head.length + entries.length + payload;
  if (total > MAX_SAMPLED_PROJECT_BYTES) throw Error('Sampled project exceeds 64 MiB.');
  if (total - pcm > MAX_PROJECT_BYTES) throw Error('Project exceeds the 16 MiB metadata limit.');
  return document.slice(0, -1) + head + entries.map((e) => e.json).join(',') + ']}';
}
export function exportProject(p: Project): string {
  const normalized = parseProject(p);
  const result = serializeProject(normalized);
  if (
    !normalized.patch.userInstrument &&
    !normalized.studio.tracks.some((t) => t.patch.userInstrument) &&
    result.length > MAX_PROJECT_BYTES / 3
  )
    checkDocumentSize(normalized, new Blob([result]).size);
  return result;
}
export function parseShelf(input: unknown): Patch[] {
  const shelf = record(input);
  if (
    !Array.isArray(shelf.patches) ||
    shelf.patches.length > 256 ||
    (shelf.version !== 1 && shelf.version !== 2 && shelf.version !== 3 && shelf.version !== 4)
  )
    throw Error('Invalid user preset collection');
  const pool = shelf.version !== 1 ? readSamplePool(shelf.sampleInstruments, 256) : undefined;
  const patches = shelf.patches.map((item) => parsePatch(pool ? pool.restore(item) : item));
  pool?.finish();
  if (
    new Set(patches.map((p) => p.id)).size !== patches.length ||
    patches.some((p) => !p.id.startsWith('user-'))
  )
    throw new Error('Invalid user preset IDs');
  return patches;
}
export function packShelf(patches: Patch[]) {
  const validated = parseShelf({ version: 1, patches });
  if (!validated.some((p) => p.userInstrument)) return { version: 1, patches: validated };
  const { banks, reference } = samplePoolWriter();
  const entries = validated.map(reference);
  const sampleInstruments = [...banks.values()];
  const pcmChars = sampleInstruments.reduce(
    (n, bank) => n + bank.samples.reduce((sum, sample) => sum + sample.pcm.length, 0),
    0,
  );
  if (pcmChars > MAX_PROJECT_BYTES) throw Error('Preset banks must fit within 16 MiB.');
  return { version: sampleInstruments.some(usesStereoSampler) ? 4 : sampleInstruments.some(needsExtendedSampler) ? 3 : 2, patches: entries, sampleInstruments };
}
export function loadUserPresets(storage: Pick<Storage, 'getItem'> = localStorage): Patch[] {
  const raw = storage.getItem(PRESETS_KEY);
  return raw === null ? [] : parseShelf(json(raw));
}
export function saveUserPresets(
  patches: Patch[],
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  storage.setItem(PRESETS_KEY, JSON.stringify(packShelf(patches)));
}
