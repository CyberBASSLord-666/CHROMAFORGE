import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, FileAudio2, Pencil, Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { LessonPanelHost } from '../learn/panelHost';
import { reportLearnAction } from '../learn/model';
import { CollectionControls, CollectionTag, useContentCollections } from './ContentCollections';
import { collectionMember, updateCollections } from '../model/collections';
import { download } from './Sessions';
import { exportRecordingBackup, importRecordingBackup, MAX_RECORDING_BACKUP_BYTES, removeRecordingMemberships } from './recordingTransfer';
import { WavReceipt } from './WavReceipt';
import { SavedSearches } from './SavedSearches';
import {
  deleteRecording,
  listRecordings,
  loadRecording,
  RECORDING_LIMIT,
  renameRecording,
  recordingIdentity,
  watchRecordings,
  type RecordingEntry,
  type SavedWav,
} from './wavRecovery';
import './recordings.css';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function duration(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4, '0');
}
function size(bytes: number) {
  return bytes < 1048576
    ? Math.max(1, Math.round(bytes / 1024)) + ' KiB'
    : (bytes / 1048576).toFixed(1) + ' MiB';
}

export function Recordings({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<RecordingEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const collections = useContentCollections();
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<SavedWav | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ id: string; mode: 'rename' | 'delete' } | null>(null);
  const [draft, setDraft] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    const index = ++sequence.current;
    try {
      const entries = await listRecordings();
      if (!mounted.current || index !== sequence.current) return;
      setRows(entries);
      setPreview((current) => {
        if (!current) return null;
        const match = entries.find((entry) => entry.id === current.id);
        if (!match) return null;
        return match.name === current.name ? current : { ...current, name: match.name };
      });
      setEdit((current) =>
        current && entries.some((entry) => entry.id === current.id) ? current : null,
      );
    } catch (e) {
      if (mounted.current && index === sequence.current) setError(errorText(e));
    } finally {
      if (mounted.current && index === sequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const unsubscribe = watchRecordings(refresh);
    return () => {
      mounted.current = false;
      sequence.current++;
      unsubscribe();
    };
  }, [refresh]);
  useEffect(() => {
    if (edit?.mode === 'rename') {
      input.current?.focus();
      input.current?.select();
    } else if (edit) cancel.current?.focus();
  }, [edit]);

  async function perform(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await task();
    } catch (e) {
      if (mounted.current) { setStatus(''); setError(errorText(e)); }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function returnFocus() {
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : search.current)?.focus(),
    );
  }
  function begin(row: RecordingEntry, mode: 'rename' | 'delete', trigger: HTMLButtonElement) {
    opener.current = trigger;
    setError('');
    setStatus('');
    setDraft(row.name.replace(/\.wav$/i, ''));
    setEdit({ id: row.id, mode });
  }
  async function commit(row: RecordingEntry) {
    if (edit?.mode === 'delete') {
      await deleteRecording(row.id);
      const id = recordingIdentity(row);
      if (id) {
        try { await updateCollections((current) => removeRecordingMemberships(current, id)); }
        catch (error) {
          throw Error('The WAV was deleted. Could not update its collection assignments. ' + errorText(error));
        }
      }
      if (mounted.current) setStatus('Deleted ' + row.name + ' from this browser.');
    } else {
      const name = await renameRecording(row.id, draft);
      if (mounted.current) setStatus('Renamed to ' + name + '.');
    }
    if (!mounted.current) return;
    setEdit(null);
    await refresh();
    returnFocus();
  }
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const results = rows.filter((row) => {
    const id = recordingIdentity(row), key = id && collectionMember('recording', id);
    if (collections.members && (!key || !collections.members.has(key))) return false;
    const tags = key ? collections.tags.get(key) ?? [] : [];
    const text = [row.name, row.project, row.source, ...tags].join(' ').toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
  return (
    <>
      <Dialog title="Recordings" onClose={onClose}>
        <LessonPanelHost />
        <div className="recording-library">
          <p>
            Live takes and WAV exports saved in this browser. Open a recording to listen, check its
            format or download the original audio.
          </p>
          <label>
            Search recordings
            <input
              type="search"
              ref={search}
              value={query}
              placeholder="Filename, project, source or collection"
              onChange={(event) => {
                setQuery(event.target.value);
                setEdit(null);
              }}
            />
          </label>
          <CollectionControls library={collections} />
          <SavedSearches library="recordings" filters={{ query, collectionId: collections.filter }} onApply={(saved) => {
            setQuery(saved.query);
            const selected = collections.rows.find((row) => row.id === saved.collectionId);
            collections.setFilter(selected?.id ?? '');
            setEdit(null);
          }} />
          <details className="recording-transfer">
            <summary>Move a recording to another browser</summary>
            <p>Choose the archive button beside a take to save its original WAV and named collections together.
              On the other device, open Project → Recordings and import the .chromatake file here.
              Backups support WAVs up to 256 MiB. Open any recording and choose Download WAV to keep the audio on its own.</p>
            <label>Import recording backup
              <input type="file" accept=".chromatake" disabled={busy} onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                void perform(async () => {
                  setStatus('Checking recording backup…');
                  const { entry, added, collectionCount } = await importRecordingBackup(file);
                  if (collectionCount > 0) reportLearnAction('recording-backup-restored');
                  if (!mounted.current) return;
                  setQuery('');
                  collections.setFilter('');
                  setEdit(null);
                  await refresh();
                  setStatus((added ? 'Restored ' : 'Found existing ') + entry.name + ' · ' +
                    collectionCount + (collectionCount === 1 ? ' collection.' : ' collections.'));
                });
              }} />
            </label>
          </details>
          {!loading && (
            <small>
              {rows.length} of {RECORDING_LIMIT} recordings ·{' '}
              {rows.length ? size(rows.reduce((n, r) => n + r.size, 0)) : '0 bytes'} used
            </small>
          )}
          {loading && <p role="status">Loading recordings…</p>}
          {error && (
            <div role="alert">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  void refresh();
                }}
              >
                Refresh list
              </button>
            </div>
          )}
          {status && <p role="status">{status}</p>}
          {!loading && !error && !rows.length && (
            <p>
              Choose Record WAV, play a few notes, then choose Finish WAV. Your first recording will
              appear here.
            </p>
          )}
          {!!rows.length && !results.length && (
            <p>No matching recordings. Try another name, search or collection.</p>
          )}
          <ul aria-label="Saved recordings">
            {results.map((row) => {
              const id = recordingIdentity(row);
              const key = id ? collectionMember('recording', id) : undefined;
              const names = key ? collections.tags.get(key) : undefined;
              return <li key={row.id}>
                <div className="recording-row">
                  <button
                    type="button"
                    className="recording-open"
                    aria-label={'Open ' + row.name}
                    aria-describedby={'info-' + row.id + ' when-' + row.id}
                    disabled={busy}
                    onClick={(e) => {
                      opener.current = e.currentTarget;
                      void perform(async () => {
                        const take = await loadRecording(row.id);
                        if (!take)
                          throw Error(
                            'This recording is missing or its WAV data could not be read.',
                          );
                        if (mounted.current) setPreview(take);
                      });
                    }}
                  >
                    <FileAudio2 aria-hidden="true" size={19} />
                    <span>
                      <strong>{row.name}</strong>
                      <small id={'info-' + row.id}>
                        {[
                          row.source,
                          row.project,
                          row.audio && duration(row.audio.seconds),
                          size(row.size),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      {!!names?.length && <small>{names.join(' · ')}</small>}
                      <small id={'when-' + row.id}>
                        {row.finishedAt
                          ? new Date(row.finishedAt).toLocaleString()
                          : 'Recovered from an earlier version'}
                      </small>
                    </span>
                  </button>
                  <div className="recording-tools">
                    {key && <CollectionTag library={collections} item={{ key, name: row.name }} />}
                    <button type="button" aria-label={'Back up ' + row.name}
                      title={row.size > MAX_RECORDING_BACKUP_BYTES ? 'For WAVs over 256 MiB, open the recording and choose Download WAV' : 'Back up recording with its collections'}
                      disabled={busy || row.size > MAX_RECORDING_BACKUP_BYTES || !id}
                      onClick={() => void perform(async () => {
                        setStatus('Preparing recording backup…');
                        const backup = await exportRecordingBackup(row);
                        if (!mounted.current) return;
                        download(backup.blob, backup.name);
                        if (backup.collectionCount > 0) reportLearnAction('recording-backup-requested');
                        setStatus('Recording backup download requested for ' + row.name + '.');
                      })}>
                      <Archive size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Rename recording"
                      aria-label={'Rename ' + row.name}
                      aria-describedby={'info-' + row.id + ' when-' + row.id}
                      disabled={busy}
                      onClick={(e) => begin(row, 'rename', e.currentTarget)}
                    >
                      <Pencil size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      title="Delete recording"
                      aria-label={'Delete ' + row.name}
                      aria-describedby={'info-' + row.id + ' when-' + row.id}
                      disabled={busy}
                      onClick={(e) => begin(row, 'delete', e.currentTarget)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {edit?.id === row.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void perform(() => commit(row));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setEdit(null);
                        returnFocus();
                      }
                    }}
                  >
                    {edit.mode === 'rename' ? (
                      <label>
                        Recording name
                        <input
                          ref={input}
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          maxLength={255}
                          required
                        />
                      </label>
                    ) : (
                      <p>
                        Delete <strong>{row.name}</strong> from this browser? Downloaded copies stay
                        on your device.
                      </p>
                    )}
                    <div className="action-row">
                      <button type="submit" disabled={busy}>
                        {edit.mode === 'rename' ? 'Save name' : 'Delete recording'}
                      </button>
                      <button
                        ref={cancel}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEdit(null);
                          returnFocus();
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </li>;
            })}
          </ul>
        </div>
      </Dialog>
      {preview && (
        <WavReceipt
          take={preview}
          storage="saved"
          fromHistory
          onClose={() => {
            setPreview(null);
            returnFocus();
          }}
        />
      )}
    </>
  );
}
