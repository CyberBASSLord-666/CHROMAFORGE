import type { WavPrecision } from '../audio/wav';
import { useEffect, useId, useRef, useState } from 'react';
import { Download, FilePlus2, FolderOpen, Save, Upload } from 'lucide-react';
import type { Project } from '../model';
import type { PackageTransferOptions } from '../timeline/package';
import { readProjectJSON } from './projectTransfer';
import type { SessionEntry } from './Sessions';

export interface ProjectDeskProps {
  name: string;
  onNameChange: (name: string) => void;
  sessions: SessionEntry[];
  isDirty: () => boolean;
  replaceBlocked?: string;
  onSave: (copy?: boolean) => boolean | Promise<boolean>;
  onDiscardChanges?: () => void | Promise<void>;
  onNew: () => void;
  onOpen: (id: string) => void | Promise<void>;
  onImport: (project: Project) => void;
  onExport: () => void | Promise<void>;
  onBundle: (options: PackageTransferOptions) => Promise<void>;
  onWav?: () => void;
  onRecordings: () => void;
  previewWavFirst: boolean;
  onPreviewWavFirst: (preview: boolean) => void;
  recordingFormat: WavPrecision;
  onRecordingFormat: (value: WavPrecision) => void;
  recordingBusy: boolean;
  maxRecordingSeconds: number;
  notify: (message: string) => void;
}
type Replacement =
  | { kind: 'new' }
  | { kind: 'open'; entry: SessionEntry }
  | { kind: 'import'; project: Project }
  | { kind: 'bundle'; file: File };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function replacementLabel(action: Replacement) {
  if (action.kind === 'new') return 'starting a new session';
  if (action.kind === 'open') return 'opening “' + action.entry.name + '”';
  if (action.kind === 'bundle') return 'opening the bundle “' + action.file.name + '”';
  return 'importing “' + action.project.name + '”';
}

export function ProjectDesk(props: ProjectDeskProps) {
  const { name, onNameChange, sessions, replaceBlocked, onWav } = props;
  const [pending, setPending] = useState<Replacement | null>(null);
  const [writing, setWriting] = useState(false);
  const saving = useRef(false);
  const [reading, setReading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const bundle = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const ongoing = useRef<AbortController | null>(null);
  const [operation, setOperation] = useState<{ label: string; progress: number } | null>(null);
  const readSequence = useRef(0);
  function startTransfer(label: string): PackageTransferOptions {
    ongoing.current?.abort();
    const task = new AbortController();
    ongoing.current = task;
    setOperation({ label, progress: 0 });
    return {
      signal: task.signal,
      onProgress: (f) => {
        if (!task.signal.aborted) setOperation({ label, progress: Math.min(1, Math.max(0, f)) });
      },
    };
  }
  function endTransfer() {
    ongoing.current = null;
    setOperation(null);
  }

  const current = useRef(props);
  current.current = props;
  const cancelButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const prefix = useId();

  useEffect(
    () => () => {
      readSequence.current++;
      ongoing.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (pending) cancelButton.current?.focus();
  }, [pending]);

  async function apply(action: Replacement, discard = false) {
    const handlers = current.current;
    if (handlers.replaceBlocked) {
      handlers.notify(handlers.replaceBlocked);
      return;
    }
    try {
      if (action.kind === 'new') handlers.onNew();
      if (action.kind === 'open') {
        setReading(true);
        await handlers.onOpen(action.entry.id);
      }
      if (action.kind === 'bundle') {
        setReading(true);
        const sequence = readSequence.current;
        const transfer = startTransfer('Importing project bundle');
        const { importProjectPackage } = await import('../timeline/package');
        const project = await importProjectPackage(action.file, transfer);
        if (sequence !== readSequence.current || transfer.signal?.aborted) return;
        handlers.onImport(project);
      }
      if (action.kind === 'import') handlers.onImport(action.project);
      setPending(null);
      if (discard && handlers.onDiscardChanges) {
        try {
          await handlers.onDiscardChanges();
        } catch (e) {
          handlers.notify('Session changed. Could not remove its old draft. ' + errorText(e));
        }
      }
    } catch (e) {
      handlers.notify(
        ongoing.current?.signal.aborted
          ? 'Project transfer cancelled.'
          : 'Could not change session. ' + errorText(e),
      );
    } finally {
      if (action.kind === 'bundle') endTransfer();
      if (action.kind === 'open' || action.kind === 'bundle') setReading(false);
    }
  }

  function request(action: Replacement) {
    const handlers = current.current;
    if (handlers.replaceBlocked) {
      handlers.notify(handlers.replaceBlocked);
      return;
    }
    try {
      if (handlers.isDirty()) {
        trigger.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPending(action);
      } else apply(action);
    } catch (e) {
      handlers.notify('Could not check the current project. ' + errorText(e));
    }
  }

  function cancel() {
    setPending(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function save(copy = false) {
    if (saving.current) return false;
    saving.current = true;
    setWriting(true);
    try {
      return await current.current.onSave(copy);
    } catch (e) {
      current.current.notify('Save failed. ' + errorText(e));
      return false;
    } finally {
      saving.current = false;
      setWriting(false);
    }
  }

  async function readProject(selected?: File) {
    if (!selected) return;
    const sequence = ++readSequence.current;
    setReading(true);
    try {
      const project = await readProjectJSON(selected);
      if (sequence !== readSequence.current) return;
      request({ kind: 'import', project });
    } catch (e) {
      if (sequence === readSequence.current)
        current.current.notify('Import failed. ' + errorText(e));
    } finally {
      if (sequence === readSequence.current) {
        setReading(false);
        if (file.current) file.current.value = '';
      }
    }
  }

  async function transfer(send: () => void | Promise<void>) {
    if (saving.current) return;
    saving.current = true;
    setWriting(true);
    try {
      await send();
    } catch (e) {
      current.current.notify(
        ongoing.current?.signal.aborted
          ? 'Project transfer cancelled.'
          : 'Export failed. ' + errorText(e),
      );
    } finally {
      saving.current = false;
      setWriting(false);
    }
  }
  const filtered = sessions.filter((s) =>
    s.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const blocked = Boolean(replaceBlocked) || reading || writing;
  return (
    <div className="session-panel">
      {operation && (
        <div className="bundle-progress" role="group" aria-label={operation.label}>
          <label>
            {operation.label} · {Math.floor(operation.progress * 100)}%
            <progress max={1} value={operation.progress} />
          </label>
          <button type="button" onClick={() => ongoing.current?.abort()}>
            Cancel transfer
          </button>
        </div>
      )}
      {pending && (
        <section role="group" aria-labelledby={prefix + '-confirm'}>
          <h3 id={prefix + '-confirm'}>Unsaved changes</h3>
          <p>
            Save “{name.trim() || 'Untitled session'}” before {replacementLabel(pending)}?
          </p>
          <div className="action-row">
            <button
              className="primary"
              disabled={blocked}
              onClick={async () => {
                const token = readSequence.current;
                if ((await save()) && token === readSequence.current) await apply(pending);
              }}
            >
              <Save />
              Save and continue
            </button>
            <button disabled={blocked} onClick={() => apply(pending, true)}>
              Discard changes
            </button>
            <button ref={cancelButton} disabled={writing} onClick={cancel}>
              Cancel
            </button>
          </div>
        </section>
      )}
      <div hidden={Boolean(pending)} aria-busy={reading || writing}>
        <label>
          Session name
          <input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            maxLength={96}
            disabled={reading || writing}
          />
        </label>
        <p>
          Save your instrument, phrase, Studio tracks, samples, arrangement and controller settings
          together.
        </p>
        <div className="action-row">
          <button className="primary" disabled={reading || writing} onClick={() => save()}>
            <Save />
            {writing && !operation ? 'Saving project…' : 'Save project'}
          </button>
          <button disabled={reading || writing} onClick={() => save(true)}>
            Save as copy
          </button>
          <button
            disabled={blocked}
            title={replaceBlocked}
            onClick={() => request({ kind: 'new' })}
          >
            <FilePlus2 />
            New session
          </button>
        </div>
        <h3>On this device</h3>
        {sessions.length > 4 && (
          <input
            type="search"
            aria-label="Find a saved project"
            placeholder="Find a saved project"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {sessions.length && !filtered.length ? <p>No matching project.</p> : null}
        {sessions.length ? (
          filtered.map((entry) => (
            <button
              className="session-row"
              key={entry.id}
              disabled={blocked}
              title={replaceBlocked}
              onClick={() => request({ kind: 'open', entry })}
            >
              <FolderOpen />
              {entry.name}
              <small>{new Date(entry.time).toLocaleDateString()}</small>
            </button>
          ))
        ) : (
          <p>Your saved sessions will appear here.</p>
        )}
        <h3>Recordings</h3>
        <p>Find, play and download the WAV files saved in this browser.</p>
        <div className="action-row">
          <button onClick={props.onRecordings}><FolderOpen />Recordings</button>
          {onWav && <button onClick={onWav}><Download />Last WAV</button>}
        </div>
        <label>
          When a WAV is ready
          <select
            value={props.previewWavFirst ? 'preview' : 'automatic'}
            onChange={(event) => props.onPreviewWavFirst(event.target.value === 'preview')}
            aria-describedby={prefix + '-wav-download-help'}
          >
            <option value="automatic">Download automatically</option>
            <option value="preview">Preview before downloading</option>
          </select>
        </label>
        <p id={prefix + '-wav-download-help'}>
          Live takes and single WAV exports from Studio and Timeline open the recording window.
          {' '}{props.previewWavFirst
            ? 'Press Play to listen, then choose Download WAV to save a file.'
            : 'Your browser also starts a download.'}
        </p>
        <h3>Transfer</h3>
        <p>
          A project bundle includes your project edits and Timeline audio. Download finished WAVs
          separately from Recordings. JSON allows 16 MiB for edits and small Timeline takes. Projects with sample instruments can use up to 64 MiB for edits and recordings. Choose a bundle for longer takes.
        </p>
        <div className="action-row">
          <button
            disabled={reading || writing}
            onClick={() => {
              const options = startTransfer('Exporting project bundle');
              void transfer(() => props.onBundle(options)).finally(endTransfer);
            }}
          >
            <Download />
            Export project bundle
          </button>
          <button disabled={blocked} title={replaceBlocked} onClick={() => bundle.current?.click()}>
            <Upload />
            Import project bundle
          </button>
        </div>
        <input
          ref={bundle}
          type="file"
          accept=".chromaforge,.zip,application/zip"
          aria-label="Import portable project bundle"
          hidden
          disabled={blocked}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) request({ kind: 'bundle', file: f });
          }}
        />
        <div className="action-row">
          <button disabled={reading || writing} onClick={() => void transfer(props.onExport)}>
            <Download />
            Export JSON
          </button>
          <button disabled={blocked} title={replaceBlocked} onClick={() => file.current?.click()}>
            <Upload />
            {reading ? 'Reading project…' : 'Import JSON'}
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          aria-label="Import project JSON"
          hidden
          disabled={blocked}
          onChange={(e) => void readProject(e.target.files?.[0])}
        />
      </div>
      <details>
        <summary>Live WAV recording settings</summary>
        <label>Recording precision
          <select value={props.recordingFormat} disabled={props.recordingBusy}
            onChange={(event) => props.onRecordingFormat(event.target.value as WavPrecision)}>
            <option value="pcm16">16-bit PCM · everyday playback</option>
            <option value="pcm24">24-bit PCM · mixing and mastering</option>
            <option value="float32">32-bit float · further processing</option>
          </select>
        </label>
        <p>Record WAV captures the stereo output with effects and master protection. At the current sample rate,
          this format holds up to {Math.floor(props.maxRecordingSeconds / 60)}:{String(props.maxRecordingSeconds % 60).padStart(2, '0')} per take.</p>
      </details>
      {replaceBlocked && <p role="status">{replaceBlocked}</p>}
    </div>
  );
}
