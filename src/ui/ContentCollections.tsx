import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Tags } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import {
  watchCollections,
  MAX_COLLECTION_BYTES,
  decodeCollections,
  encodeCollections,
  mergeCollections,
  readCollections,
  updateCollections,
  type CollectionMember,
  type ContentCollection,
} from '../model/collections';
import { newId } from '../model/types';
import { download } from './Sessions';
import './content-collections.css';

interface Item {
  key: CollectionMember;
  name: string;
}
function problem(error: unknown) {
  return error instanceof Error ? error.message : 'Browser storage is unavailable.';
}

export function useContentCollections() {
  const [rows, setRows] = useState<ContentCollection[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Item | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => watchCollections(
    (latest) => {
      setRows(latest);
      setFilter((id) => (latest.some((c) => c.id === id) ? id : ''));
      setError('');
    },
    (err) => setError('Could not read your collections. ' + problem(err)),
  ), []);
  const tags = useMemo(() => {
    const result = new Map<CollectionMember, string[]>();
    for (const row of rows)
      for (const key of row.members) {
        const names = result.get(key);
        if (names) names.push(row.name);
        else result.set(key, [row.name]);
      }
    return result;
  }, [rows]);
  const members = useMemo(() => {
    const row = rows.find((c) => c.id === filter);
    return row ? new Set(row.members) : null;
  }, [rows, filter]);
  function launch(item: Item | null, from: HTMLElement) {
    opener.current = from;
    setEditing(item);
    setOpen(true);
  }
  function dismiss() {
    setEditing(null);
    setOpen(false);
  }
  function close() {
    dismiss();
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : toggle.current)?.focus(),
    );
  }
  return {
    rows,
    filter,
    setFilter,
    tags,
    members,
    error,
    open,
    editing,
    launch,
    close,
    dismiss,
    toggle,
  };
}
type Library = ReturnType<typeof useContentCollections>;
export function CollectionTag({
  library,
  item,
  tabIndex,
}: {
  library: Library;
  item: Item;
  tabIndex?: number;
}) {
  const tags = library.tags.get(item.key);
  const label = 'Collections for ' + item.name;
  return (
    <button
      type="button"
      className="cd-aux cf-collection-tag"
      tabIndex={tabIndex}
      aria-label={label}
      aria-description={tags?.length ? 'Assigned to ' + tags.join(', ') : 'No collections assigned'}
      title={tags?.length ? label + ': ' + tags.join(', ') : label}
      data-assigned={!!tags?.length}
      onClick={(e) => library.launch(item, e.currentTarget)}
    >
      <Tags size={15} aria-hidden="true" />
      {!!tags?.length && (
        <span className="cf-tag-count" aria-hidden="true">
          {tags.length}
        </span>
      )}
    </button>
  );
}

export function CollectionControls({ library }: { library: Library }) {
  const { rows, editing, open } = library;
  const region = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState(''),
    [manage, setManage] = useState('');
  const [rename, setRename] = useState('');
  const [pendingMember, setPendingMember] = useState<{
    collection: string;
    item: CollectionMember;
    checked: boolean;
  } | null>(null);
  const [deleting, setDeleting] = useState(false),
    [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(''),
    [err, setErr] = useState('');
  const managed = rows.find((c) => c.id === manage);
  const soundCount = managed?.members.filter((member) => member.startsWith('sound:')).length ?? 0;
  const demoCount = managed?.members.filter((member) => member.startsWith('demo:')).length ?? 0;
  const recordingCount = (managed?.members.length ?? 0) - soundCount - demoCount;
  const inFlight = useRef(false);
  useEffect(() => {
    if (open) heading.current?.focus();
    setName('');
    setStatus('');
    setErr('');
    setDeleting(false);
  }, [open, editing]);
  useEffect(() => {
    setRename(managed?.name ?? '');
    setDeleting(false);
  }, [managed?.name, manage]);
  async function save(
    action: (latest: ContentCollection[]) => ContentCollection[],
    success: string,
  ) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setErr('');
    setStatus('');
    try {
      await updateCollections(action);
      setStatus(success);
      return true;
    } catch (e) {
      setErr(problem(e));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function modify(
    id: string,
    action: (row: ContentCollection) => ContentCollection | null,
    success: string,
  ) {
    return save((current) => {
      if (!current.some((row) => row.id === id))
        throw Error('This collection was removed in another tab.');
      return current.flatMap((row) => (row.id === id ? (action(row) ?? []) : row));
    }, success);
  }
  async function importFile(file?: File) {
    if (!file || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr('');
    setStatus('');
    try {
      if (file.size > MAX_COLLECTION_BYTES) throw Error('Collections files must fit within 3 MiB.');
      const incoming = decodeCollections(await file.text());
      await updateCollections((current) => mergeCollections(current, incoming));
      setStatus(
        'Imported ' + incoming.length + (incoming.length === 1 ? ' collection.' : ' collections.'),
      );
    } catch (e) {
      setErr(problem(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="cf-collections" aria-label="Library collections">
      <div className="cf-collections-toolbar">
        {rows.length > 0 && (
          <label>
            Filter by collection
            <select value={library.filter} onChange={(e) => library.setFilter(e.target.value)}>
              <option value="">All collections</option>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          ref={library.toggle}
          aria-expanded={open}
          aria-controls={region}
          onClick={(e) => (open ? library.close() : library.launch(null, e.currentTarget))}
        >
          <Tags size={15} aria-hidden="true" /> Collections
        </button>
      </div>
      {library.error && <p role="alert">{library.error}</p>}
      {open && (
        <div id={region} className="cf-collections-editor">
          <header>
            <h4 ref={heading} tabIndex={-1}>
              {editing ? 'Collections for ' + editing.name : 'Your collections'}
            </h4>
            <button type="button" onClick={() => library.close()}>
              Done with collections
            </button>
          </header>
          {editing && rows.length > 0 && (
            <fieldset>
              <legend>Include this item in</legend>
              {rows.map((row) => (
                <label key={row.id}>
                  <input
                    type="checkbox"
                    checked={
                      pendingMember?.collection === row.id && pendingMember.item === editing.key
                        ? pendingMember.checked
                        : row.members.includes(editing.key)
                    }
                    disabled={busy}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setPendingMember({ collection: row.id, item: editing.key, checked });
                      void modify(
                        row.id,
                        (r) => ({
                          ...r,
                          members: checked
                            ? [...new Set([...r.members, editing.key])]
                            : r.members.filter((k) => k !== editing.key),
                        }),
                        (checked ? 'Added to ' : 'Removed from ') + row.name + '.',
                      ).then((saved) => {
                        if (saved && checked && editing.key.startsWith('recording:')) reportLearnAction('recording-tagged');
                      }).finally(() => setPendingMember(null));
                    }}
                  />
                  {row.name}
                </label>
              ))}
            </fieldset>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = name.trim(),
                id = newId();
              if (!clean) return;
              if (
                await save(
                  (current) => [
                    ...current,
                    { id, name: clean, members: editing ? [editing.key] : [] },
                  ],
                  editing
                    ? 'Created collection and added ' + editing.name + '.'
                    : 'Created ' + clean + '.',
                )
              ) {
                if (editing?.key.startsWith('recording:')) reportLearnAction('recording-tagged');
                setName('');
                setManage(id);
              }
            }}
          >
            <label>
              New collection name
              <input
                value={name}
                maxLength={64}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Live set"
              />
            </label>
            <button type="submit" disabled={busy || !name.trim()}>
              {editing ? 'Create and add item' : 'Create collection'}
            </button>
          </form>
          {!editing && rows.length > 0 && (
            <div className="cf-collections-manage">
              <label>
                Manage collection
                <select value={managed?.id ?? ''} onChange={(e) => setManage(e.target.value)}>
                  <option value="">Choose a collection</option>
                  {rows.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              {managed && (
                <>
                  <p className="cf-collections-count">
                    {soundCount} {soundCount === 1 ? 'sound' : 'sounds'} · {demoCount}{' '}
                    {demoCount === 1 ? 'demo' : 'demos'}
                    {recordingCount > 0 && ' · ' + recordingCount + (recordingCount === 1 ? ' recording' : ' recordings')}
                  </p>
                  <label>
                    Collection name
                    <input
                      value={rename}
                      maxLength={64}
                      onChange={(e) => setRename(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || !rename.trim() || rename.trim() === managed.name}
                    onClick={() =>
                      void modify(
                        managed.id,
                        (r) => ({ ...r, name: rename.trim() }),
                        'Collection renamed.',
                      )
                    }
                  >
                    Rename collection
                  </button>
                  <button type="button" disabled={busy} onClick={() => setDeleting(!deleting)}>
                    {deleting ? 'Keep collection' : 'Delete collection'}
                  </button>
                  {deleting && (
                    <div role="group" aria-label="Confirm collection deletion">
                      <p>
                        Remove “{managed.name}” from your library? Its sounds, demos and recordings stay
                        available.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void modify(managed.id, () => null, 'Collection deleted.')}
                      >
                        Confirm delete collection
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {!editing && (
            <details>
              <summary>Transfer collections</summary>
              <p>
                The file keeps collection names and item assignments. Transfer your sounds
                with Preset bank backup. For audio, use Back up recording in Project → Recordings.
              </p>
              <button
                type="button"
                disabled={busy || !rows.length}
                onClick={async () => {
                  try {
                    download(
                      new Blob([encodeCollections(await readCollections())], {
                        type: 'application/json',
                      }),
                      'CHROMAFORGE-collections.json',
                    );
                    setErr('');
                    setStatus('Collections download requested.');
                  } catch (e) {
                    setErr(problem(e));
                  }
                }}
              >
                Export collections
              </button>
              <label>
                Import collections
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    void importFile(f);
                  }}
                />
              </label>
            </details>
          )}
          {err && <p role="alert">{err}</p>}
          {status && <p role="status">{status}</p>}
        </div>
      )}
    </section>
  );
}
