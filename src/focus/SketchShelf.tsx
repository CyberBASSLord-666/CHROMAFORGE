import { useEffect, useId, useRef, useState } from 'react';
import { Download, FolderOpen, Save, Upload } from 'lucide-react';
import type { Project } from '../model/project';
import { download, fileStem } from '../ui/Sessions';
import { reportLearnAction } from '../learn/model';
import {
  listSketches, loadSketch, readSketchFile, saveSketch, sketchFile,
  type LoadedSketch, type OpenedSketch, type SketchEntry,
} from './sketch';

export interface SketchShelfProps {
  project: Project;
  nameValue?: string;
  currentId: string | null;
  onNameChange: (name: string) => void;
  onOpen: (loaded: OpenedSketch) => void | Promise<void>;
  onSaved: (loaded: LoadedSketch) => void;
  onSave?: (project: Project, copy: boolean) => Promise<LoadedSketch>;
  externalBusy?: boolean;
  onBusyChange?: (busy: boolean) => void;
  isDirty: () => boolean;
  replaceBlocked?: string;
  notify: (message: string) => void;
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The parent owns the current instrument, phrase, ID and audio lifecycle. */
export function SketchShelf(props: SketchShelfProps) {
  const [saved, setSaved] = useState<SketchEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<OpenedSketch | null>(null);
  const [query, setQuery] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const active = useRef(true), working = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const prefix = useId();

  function announce(text: string, error = false) {
    if (active.current) setFeedback({ text, error });
    latest.current.notify(text);
  }

  function refresh() {
    try { setSaved(listSketches()); }
    catch (error) { announce('Local sketch storage is unavailable. You can still export a sketch file. ' + errorText(error), true); }
  }
  useEffect(() => {
    active.current = true;
    refresh();
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('chromaforge.focus.sketch.v1.')) refresh();
    };
    window.addEventListener('storage', changed);
    return () => { active.current = false; window.removeEventListener('storage', changed); };
  }, []);
  useEffect(() => { if (pending) cancelButton.current?.focus(); }, [pending]);

  async function run(task: () => Promise<void>) {
    if (working.current || latest.current.externalBusy) return;
    working.current = true;
    setBusy(true);
    setFeedback(null);
    const onBusyChange = latest.current.onBusyChange;
    try { onBusyChange?.(true); await task(); }
    catch (error) { if (active.current) announce(errorText(error), true); }
    finally {
      working.current = false;
      if (active.current) setBusy(false);
      onBusyChange?.(false);
    }
  }
  async function save(copy = false): Promise<boolean> {
    const { project, currentId, onSave, onSaved } = latest.current;
    const loaded = onSave ? await onSave(project, copy)
      : await saveSketch(project, copy ? undefined : currentId ?? undefined);
    // The parent still needs the committed result if the shelf closed while saving.
    onSaved(loaded);
    if (!active.current) return false;
    refresh();
    announce('Saved “' + loaded.project.name + '” on this device. Export a sketch file for a separate copy.');
    return true;
  }
  async function apply(loaded: OpenedSketch) {
    const handlers = latest.current;
    if (handlers.replaceBlocked) throw Error(handlers.replaceBlocked);
    await handlers.onOpen(loaded);
    if (active.current) setPending(null);
  }
  async function request(loaded: OpenedSketch) {
    if (!active.current) return;
    const handlers = latest.current;
    if (handlers.replaceBlocked) throw Error(handlers.replaceBlocked);
    if (handlers.isDirty()) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPending(loaded);
    } else await apply(loaded);
  }
  function cancel() {
    setPending(null);
    requestAnimationFrame(() => opener.current?.focus());
  }
  const disabled = busy || Boolean(props.externalBusy) || Boolean(props.replaceBlocked);
  const name = props.nameValue ?? props.project.name;
  const filtered = saved.filter(entry => entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return (
    <section className="focus-sketch-shelf" aria-label="Sketch shelf" aria-busy={busy || Boolean(props.externalBusy)}>
      <p>Keep this sound and phrase together. Local sketches stay on this device; a portable sketch includes the sound, captured notes, expression, and controller settings.</p>
      <label htmlFor={prefix + '-name'}>Sketch name</label>
      <input id={prefix + '-name'} value={name} maxLength={96}
        onChange={event => props.onNameChange(event.target.value)} disabled={busy || props.externalBusy} />
      <div className="focus-shelf-actions">
        <button type="button" disabled={disabled || !name.trim()}
          onClick={() => void run(async () => { await save(); })}><Save size={16} />Save sketch</button>
        <button type="button" disabled={disabled || !name.trim()}
          onClick={() => void run(async () => { await save(true); })}>Save a copy</button>
        <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
          <Upload size={16} />Import sketch</button>
        <button type="button" disabled={disabled || !name.trim()}
          onClick={() => void run(async () => {
            const project = latest.current.project;
            download(sketchFile(project), fileStem(project.name) + '.chromaforge.json');
            reportLearnAction('project-exported');
            announce('Sketch download requested with its sound and phrase. Check your browser’s downloads.');
          })}><Download size={16} />Export sketch</button>
      </div>
      {feedback && <p className="focus-shelf-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      <input ref={input} type="file" accept=".json,application/json" hidden aria-label="Import sketch file"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void run(async () => { await request({ id: null, project: await readSketchFile(file) }); });
        }} />
      {props.replaceBlocked && <p role="status">{props.replaceBlocked}</p>}
      {pending && (
        <div className="focus-shelf-replacement" role="group" aria-label="Unsaved sketch changes">
          <p>Save your current changes before opening “{pending.project.name}”?</p>
          <button ref={cancelButton} type="button" disabled={busy || props.externalBusy} onClick={cancel}>Keep editing</button>
          <button type="button" disabled={disabled || !name.trim()}
            onClick={() => void run(async () => { if (await save()) await apply(pending); })}>Save and open</button>
          <button type="button" disabled={disabled} onClick={() => void run(() => apply(pending))}>Open without saving</button>
        </div>
      )}
      <h3>Saved on this device</h3>
      <label htmlFor={prefix + '-search'}>Find a sketch</label>
      <input id={prefix + '-search'} type="search" value={query} onChange={event => setQuery(event.target.value)} />
      {filtered.length ? <ul className="focus-shelf-list">
        {filtered.map(entry => <li key={entry.id}>
          <button type="button" disabled={disabled} aria-current={entry.id === props.currentId ? 'true' : undefined}
            onClick={() => void run(async () => { await request(await loadSketch(entry.id)); })}>
            <FolderOpen size={16} /><span>{entry.name}</span>
            <time dateTime={new Date(entry.time).toISOString()}>{new Date(entry.time).toLocaleString()}</time>
          </button>
        </li>)}
      </ul> : <p>{saved.length ? 'No sketches match this name.' : 'Your saved sketches will appear here.'}</p>}
      <p className="focus-shelf-guidance">Files with Studio tracks, Timeline recordings, or legacy device graphs belong in the legacy workspace. Importing here never removes those parts to make a sketch.</p>
    </section>
  );
}
