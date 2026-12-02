import { defaultArpSettings, type ArpSettings } from '../arp/settings';
import type { Phrase } from '../loop/phrase';
import { defaultMidiSettings, type MidiSettings } from '../midi/settings';
import { defaultControllerSettings, type KeyboardSettings } from '../model/controller';
import { exportProject, makeProject, MAX_SAMPLED_PROJECT_BYTES, parseProject, type Project } from '../model/project';
import { newId, type Patch } from '../model/types';
import { emptyStudio } from '../studio/model';
import { emptyTimeline } from '../timeline/model';
import { LARGE_PROJECT_BYTES, transactRevision } from '../ui/Sessions';

/** Sketches use the existing project format. Only their local shelf is separate. */
export type Sketch = Project;
export interface SketchEntry { id: string; name: string; time: number }
export interface OpenedSketch { id: string | null; project: Project; recoveryMessage?: string }
export interface LoadedSketch extends OpenedSketch { id: string }
export interface FocusedDraft extends OpenedSketch {
  draftId: string;
  revision: string;
  time: number;
}
export const LEGACY_SKETCH_GUIDANCE =
  'This file contains work from Studio, Timeline, or the legacy device workspace. Open it in the legacy workspace to keep all of its tracks, audio, and settings.';

export function createSketch(input: {
  name: string;
  patch: Patch;
  phrase: Phrase;
  midi?: MidiSettings;
  controller?: KeyboardSettings;
  arp?: ArpSettings;
}): Project {
  return makeProject(input.name, input.patch, input.phrase,
    input.midi ?? defaultMidiSettings(), input.controller ?? defaultControllerSettings(),
    emptyStudio(), input.arp ?? defaultArpSettings(), emptyTimeline(input.phrase.bpm));
}

/** Reject rather than discard work outside the instrument-and-phrase workspace. */
export function hasLegacyContent(project: Project): boolean {
  const studio = project.studio, timeline = project.timeline;
  const scene = emptyStudio().scenes[0];
  return Boolean(
    studio.tracks.length || studio.assets.length || studio.arrangement.length ||
    studio.masterGain !== 1 || studio.scenes.length !== 1 ||
    studio.scenes[0].id !== scene.id || studio.scenes[0].name !== scene.name ||
    studio.scenes[0].bars !== scene.bars || studio.scenes[0].follow ||
    studio.locators?.length || studio.automation?.length || studio.routing || studio.conductor ||
    studio.grooves?.length || studio.grooveAmount !== undefined ||
    timeline.tracks.length || timeline.assets.length || timeline.picture || timeline.punch ||
    timeline.compGroups?.length || timeline.lengthBeats !== emptyTimeline().lengthBeats ||
    timeline.tempo.length !== 1 || timeline.tempo[0].beat !== 0 ||
    timeline.tempo[0].bpm !== project.phrase.bpm || timeline.tempo[0].rampTo !== undefined ||
    project.grooves?.length || project.midiDevices?.length || project.liveMidiDevice
  );
}

export function parseSketch(input: unknown): Project {
  const project = parseProject(input);
  if (hasLegacyContent(project)) throw Error(LEGACY_SKETCH_GUIDANCE);
  return project;
}

export async function readSketchFile(file: File): Promise<Project> {
  if (/\.(zip|chromaforge)$/i.test(file.name)) throw Error(LEGACY_SKETCH_GUIDANCE);
  if (file.size > MAX_SAMPLED_PROJECT_BYTES)
    throw Error('This sketch exceeds the existing 64 MiB sampled-project file limit.');
  const text = await file.text();
  // Do not invoke the portable-project importer: that importer can write Timeline audio.
  let input: unknown;
  try { input = JSON.parse(text); }
  catch { throw Error('This is not a readable sketch JSON file.'); }
  if (input && typeof input === 'object' && 'format' in input && input.format === 'chromaforge.portable-json')
    throw Error(LEGACY_SKETCH_GUIDANCE);
  const project = parseProject(input, file.size);
  if (hasLegacyContent(project)) throw Error(LEGACY_SKETCH_GUIDANCE);
  return project;
}

export function sketchFile(project: Project): Blob {
  return new Blob([exportProject(parseSketch(project))], { type: 'application/json' });
}

// Never call rememberSession/storeSession or the legacy draft helpers here. The
// shared IDB primitive is safe because its keys include this distinct namespace.
const SAVE_PREFIX = 'chromaforge.focus.sketch.v1.',
  DRAFT_PREFIX = 'chromaforge.focus.draft.v1.',
  LAST = 'chromaforge.focus.last-sketch.v1',
  TAB_DRAFT = 'chromaforge.focus.draft-tab.v1';
type Kind = 'save' | 'draft';
interface Payload { revision: string; inline?: string; sketchId?: string | null }
interface Index {
  version: 1;
  name: string;
  time: number;
  payload: Payload;
  previous?: Payload;
}
const prefix = (kind: Kind) => kind === 'save' ? SAVE_PREFIX : DRAFT_PREFIX;
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(id);
function requireId(id: string) {
  if (!validId(id)) throw Error('Invalid sketch identifier.');
  return id;
}
const recordKey = (kind: Kind, id: string) => prefix(kind) + requireId(id);
const revisionKey = (kind: Kind, id: string, revision: string) => JSON.stringify(['focus-sketch-v1', kind, id, revision]);
const isPayload = (p: unknown): p is Payload => Boolean(p && typeof p === 'object' &&
  'revision' in p && validId(p.revision) && (!('inline' in p) || typeof p.inline === 'string') &&
  (!('sketchId' in p) || p.sketchId === null || validId(p.sketchId)));
function index(raw: string | null): Index | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value?.version === 1 && typeof value.name === 'string' && value.name.trim() && value.name.length <= 96 &&
      Number.isSafeInteger(value.time) && value.time >= 0 && value.time <= 8.64e15 && isPayload(value.payload) &&
      (value.previous === undefined || isPayload(value.previous))
      ? value : null;
  } catch { return null; }
}
function entries(kind: Kind): SketchEntry[] {
  const result: SketchEntry[] = [];
  for (let n = 0; n < localStorage.length; n++) {
    const key = localStorage.key(n);
    if (!key?.startsWith(prefix(kind))) continue;
    const id = key.slice(prefix(kind).length), entry = index(localStorage.getItem(key));
    if (validId(id) && entry) result.push({ id, name: entry.name, time: entry.time });
  }
  return result.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
}
export function listSketches(): SketchEntry[] { return entries('save'); }

const writes = new Map<string, Promise<unknown>>();
/** Order one tab's writes even where Web Locks are unavailable. */
function ordered<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = writes.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(async (): Promise<T> => globalThis.navigator?.locks
    ? await navigator.locks.request(key, task) : await task());
  writes.set(key, next);
  void next.finally(() => { if (writes.get(key) === next) writes.delete(key); }).catch(() => {});
  return next;
}
async function forget(kind: Kind, id: string, payload?: Payload) {
  if (!payload || payload.inline !== undefined) return;
  try { await transactRevision('readwrite', store => store.delete(revisionKey(kind, id, payload.revision))); }
  catch { /* An orphaned immutable revision is safer than invalidating a committed save. */ }
}
async function write(kind: Kind, id: string, project: Project, sketchId?: string | null): Promise<Index> {
  const key = recordKey(kind, id), value = exportProject(project);
  return ordered(key, async () => {
    const revision = newId();
    const payload: Payload = new Blob([value]).size <= LARGE_PROJECT_BYTES
      ? { revision, inline: value } : { revision };
    if (sketchId !== undefined) payload.sketchId = sketchId;
    if (payload.inline === undefined)
      await transactRevision('readwrite', store => store.add(value, revisionKey(kind, id, revision)));
    let obsolete: Index | null = null;
    const next: Index = { version: 1, name: project.name, time: Date.now(), payload };
    try {
      // Re-read after IDB commits: another tab may have saved without Web Locks.
      obsolete = index(localStorage.getItem(key));
      if (obsolete) next.previous = obsolete.payload;
      localStorage.setItem(key, JSON.stringify(next));
    } catch (error) {
      await forget(kind, id, payload);
      throw error;
    }
    await forget(kind, id, obsolete?.previous);
    return next;
  });
}
async function read(kind: Kind, id: string): Promise<{ project: Project; entry: Index; used: Payload; recoveryMessage?: string }> {
  const key = recordKey(kind, id);
  const payload = async (ref: Payload) => {
    const value: unknown = ref.inline ?? await transactRevision('readonly', store => store.get(revisionKey(kind, id, ref.revision)));
    if (typeof value !== 'string') throw Error('Saved sketch data is missing.');
    return parseSketch(value);
  };
  // A concurrent committed save must win over a fallback to an older revision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = localStorage.getItem(key), entry = index(raw);
    if (!entry) throw Error('This sketch is no longer readable on this device.');
    try { return { project: await payload(entry.payload), entry, used: entry.payload }; }
    catch (error) {
      if (localStorage.getItem(key) !== raw) continue;
      if (entry.previous) {
        try { return { project: await payload(entry.previous), entry, used: entry.previous,
          recoveryMessage: 'The newest sketch revision was unreadable. Restored the previous saved revision.' }; }
        catch { /* Preserve the failure of the current revision. */ }
      }
      throw error;
    }
  }
  throw Error('This sketch changed in another tab. Open it again.');
}

export function rememberSketch(id: string | null): void {
  localStorage.setItem(LAST, id === null ? '' : requireId(id));
}
export async function saveSketch(
  input: Project,
  id = newId(),
  select: () => boolean = () => true,
): Promise<LoadedSketch> {
  const project = parseSketch(input);
  await write('save', id, project);
  let selectionAttempted = false;
  try {
    if (select()) {
      selectionAttempted = true;
      rememberSketch(id);
    }
  }
  catch {
    if (selectionAttempted) {
      try { localStorage.removeItem(LAST); } catch { /* The independent named save already succeeded. */ }
    }
  }
  return { id, project };
}
export async function loadSketch(id: string): Promise<LoadedSketch> {
  const { project, recoveryMessage } = await read('save', id);
  return { id, project, ...(recoveryMessage ? { recoveryMessage } : {}) };
}
export async function loadLastSketch(): Promise<LoadedSketch | null> {
  const selected = localStorage.getItem(LAST);
  if (selected === '') return null;
  const candidates = [...new Set([...(validId(selected) ? [selected] : []), ...listSketches().map(e => e.id)])];
  for (const id of candidates) {
    try {
      const loaded = await loadSketch(id);
      return selected && id !== selected ? { ...loaded,
        recoveryMessage: 'The previous sketch was unavailable. Restored “' + loaded.project.name + '”.' } : loaded;
    } catch { /* A damaged entry does not hide another independently saved sketch. */ }
  }
  if (candidates.length || selected) throw Error('No readable saved sketch was available. Import a portable copy or start a new sketch.');
  return null;
}

let anonymousDraftId: string | undefined;
function currentDraftId(): string {
  try {
    const current = sessionStorage.getItem(TAB_DRAFT);
    if (validId(current)) return current;
    const id = newId();
    sessionStorage.setItem(TAB_DRAFT, id);
    return id;
  } catch { return anonymousDraftId ??= newId(); }
}
export async function saveFocusedDraft(input: Project, sketchId: string | null): Promise<FocusedDraft> {
  if (sketchId !== null) requireId(sketchId);
  const project = parseSketch(input), draftId = currentDraftId();
  const entry = await write('draft', draftId, project, sketchId);
  return { draftId, revision: entry.payload.revision, id: sketchId, project, time: entry.time };
}
export async function loadFocusedDraft(): Promise<FocusedDraft | null> {
  const own = currentDraftId();
  const candidates = [...new Set([own, ...entries('draft').map(e => e.id)])];
  let unreadable = false;
  for (const draftId of candidates) {
    if (localStorage.getItem(recordKey('draft', draftId)) === null) continue;
    try {
      const loaded = await read('draft', draftId);
      return { draftId, revision: loaded.entry.payload.revision, id: loaded.used.sketchId ?? null,
        project: loaded.project, time: loaded.entry.time,
        ...(loaded.recoveryMessage ? { recoveryMessage: loaded.recoveryMessage } : {}) };
    } catch { unreadable = true; /* Keep it untouched; another draft may be recoverable. */ }
  }
  if (unreadable) throw Error('A focused sketch draft is unreadable. It has been kept on this device; open a named save or import a portable copy.');
  return null;
}
export async function clearFocusedDraft(draft?: Pick<FocusedDraft, 'draftId' | 'revision'>): Promise<void> {
  const id = draft?.draftId ?? currentDraftId(), key = recordKey('draft', id);
  const observed = index(localStorage.getItem(key)), expected = draft?.revision ?? observed?.payload.revision;
  await ordered(key, async () => {
    const latest = index(localStorage.getItem(key));
    if (!latest) return;
    if (latest.payload.revision !== expected)
      throw Error('A newer sketch draft exists. It was kept for recovery.');
    localStorage.removeItem(key);
    await forget('draft', id, latest.payload);
    await forget('draft', id, latest.previous);
  });
}
