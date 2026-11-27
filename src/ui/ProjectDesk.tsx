import { useEffect, useId, useRef, useState } from 'react';
import { Download, FilePlus2, FolderOpen, Save, Upload } from 'lucide-react';
import { MAX_PROJECT_BYTES, parseProject, type Project } from '../model';
import type { SessionEntry } from './Sessions';

export interface ProjectDeskProps {
  name: string;
  onNameChange: (name: string) => void;
  sessions: SessionEntry[];
  isDirty: () => boolean;
  replaceBlocked?: string;
  onSave: (copy?: boolean) => boolean | Promise<boolean>;
  onNew: () => void;
  onOpen: (id: string) => void | Promise<void>;
  onImport: (project: Project) => void;
  onExport: () => void;
  onWav?: () => void;
  notify: (message: string) => void;
}
type Replacement =
  | { kind: 'new' }
  | { kind: 'open'; entry: SessionEntry }
  | { kind: 'import'; project: Project };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function replacementLabel(action: Replacement) {
  if (action.kind === 'new') return 'starting a new session';
  if (action.kind === 'open') return 'opening “' + action.entry.name + '”';
  return 'importing “' + action.project.name + '”';
}

export function ProjectDesk(props: ProjectDeskProps) {
  const { name, onNameChange, sessions, replaceBlocked, onWav } = props;
  const [pending, setPending] = useState<Replacement | null>(null);
  const [writing, setWriting] = useState(false);
  const saving = useRef(false);
  const [reading, setReading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const readSequence = useRef(0);
  const current = useRef(props);
  current.current = props;
  const cancelButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const prefix = useId();

  useEffect(
    () => () => {
      readSequence.current++;
    },
    [],
  );
  useEffect(() => {
    if (pending) cancelButton.current?.focus();
  }, [pending]);

  async function apply(action: Replacement) {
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
      if (action.kind === 'import') handlers.onImport(action.project);
      setPending(null);
    } catch (e) {
      handlers.notify('Could not change session. ' + errorText(e));
    } finally {
      if (action.kind === 'open') setReading(false);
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
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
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
      if (selected.size > MAX_PROJECT_BYTES)
        throw Error('The import limit is 16 MiB.');
      const text = await selected.text();
      if (sequence !== readSequence.current) return;
      request({ kind: 'import', project: parseProject(text) });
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

  const blocked = Boolean(replaceBlocked) || reading || writing;
  return (
    <div className="session-panel">
      {pending && (
        <section role="group" aria-labelledby={prefix + '-confirm'}>
          <h3 id={prefix + '-confirm'}>Unsaved changes</h3>
          <p>
            Save “{name.trim() || 'Untitled session'}” before{' '}
            {replacementLabel(pending)}?
          </p>
          <div className="action-row">
            <button
              className="primary"
              disabled={blocked}
              onClick={async () => {
                const token = readSequence.current;
                if ((await save()) && token === readSequence.current)
                  await apply(pending);
              }}
            >
              <Save />
              Save and continue
            </button>
            <button disabled={blocked} onClick={() => apply(pending)}>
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
          Save your instrument, phrase, Studio tracks, samples, arrangement and
          controller settings together.
        </p>
        <div className="action-row">
          <button
            className="primary"
            disabled={reading || writing}
            onClick={() => save()}
          >
            <Save />
            {writing ? 'Saving project…' : 'Save project'}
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
        {sessions.length ? (
          sessions.map((entry) => (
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
        <h3>Transfer</h3>
        <div className="action-row">
          <button disabled={reading || writing} onClick={props.onExport}>
            <Download />
            Export JSON
          </button>
          <button
            disabled={blocked}
            title={replaceBlocked}
            onClick={() => file.current?.click()}
          >
            <Upload />
            {reading ? 'Reading project…' : 'Import JSON'}
          </button>
          {onWav && (
            <button onClick={onWav}>
              <Download />
              Last WAV
            </button>
          )}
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
      {replaceBlocked && <p role="status">{replaceBlocked}</p>}
    </div>
  );
}
