import { useEffect, useMemo, useRef, useState } from 'react';
import { sampleCollection, searchSamples, type SampleEntry } from './sampleCollection';
import {
  MAX_SAMPLE_WAV_FILE_BYTES,
  type UserInstrument,
  type UserZone,
} from '../model/userInstrument';

const PAGE_SIZE = 50;
interface Props {
  bank: UserInstrument;
  zone?: UserZone;
  add: (files: File[], alternates: boolean) => void;
  replace: (file: File, sampleId: string) => void;
}
function Browser({ bank, zone, add, replace }: Props) {
  const [entries, setEntries] = useState<SampleEntry[]>([]);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0),
    [chosen, setChosen] = useState<number | null>(null);
  const [target, setTarget] = useState(''),
    [error, setError] = useState('');
  const [preview, setPreview] = useState(false),
    [previewUrl, setPreviewUrl] = useState('');
  const audio = useRef<HTMLAudioElement>(null),
    chooser = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null);
  const supportsFolder = useMemo(() => 'webkitdirectory' in document.createElement('input'), []);
  const results = useMemo(() => searchSamples(entries, query), [entries, query]);
  const pages = Math.ceil(results.length / PAGE_SIZE);
  const visible = results.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const current = visible.find((r) => r.id === chosen) ?? visible[0];
  const takes = useMemo(
    () => zone?.sampleIds.map((id) => bank.samples.find((s) => s.id === id)!).filter(Boolean) ?? [],
    [bank.samples, zone],
  );
  const take = takes.find((s) => s.id === target) ?? takes[0];
  const uses = take ? bank.zones.filter((z) => z.sampleIds.includes(take.id)).length : 0;
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!preview || !current) return;
    const url = URL.createObjectURL(current.file);
    const player = audio.current;
    setPreviewUrl(url);
    return () => {
      if (player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
      URL.revokeObjectURL(url);
    };
  }, [preview, current]);
  function stop() {
    setPreview(false);
    setPreviewUrl('');
  }
  function load(list: FileList | null) {
    if (!list?.length) return;
    try {
      const selected = sampleCollection(list);
      stop();
      setEntries(selected);
      setPage(0);
      setQuery('');
      setChosen(null);
      setError('');
      setMessage(selected.length + ' WAV' + (selected.length === 1 ? '' : 's') + ' available.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read these files.');
    }
  }
  function audition() {
    if (!current) return;
    if (current.file.size > MAX_SAMPLE_WAV_FILE_BYTES || !current.file.size) {
      setError('Choose a nonempty WAV up to 9 MiB for preview. Trim larger sources first.');
      return;
    }
    setError('');
    setMessage('');
    setPreview(true);
  }
  function act(action: () => void) {
    stop();
    setError('');
    setMessage('');
    action();
  }
  return (
    <div className="si-collection">
      <p>Choose local WAVs to hear them before adding a zone. The files stay on this device.</p>
      <div className="si-actions">
        <button type="button" onClick={() => chooser.current?.click()}>
          Choose WAV files
        </button>
        {supportsFolder && (
          <button type="button" onClick={() => folder.current?.click()}>
            Choose WAV folder
          </button>
        )}
      </div>
      <input
        type="file"
        hidden
        multiple
        ref={chooser}
        accept=".wav,audio/wav,audio/x-wav"
        aria-label="Sample browser WAV files"
        onChange={(e) => {
          load(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        type="file"
        hidden
        multiple
        ref={(el) => {
          folder.current = el;
          el?.setAttribute('webkitdirectory', '');
        }}
        aria-label="Sample browser folder"
        onChange={(e) => {
          load(e.target.files);
          e.target.value = '';
        }}
      />
      {entries.length > 0 && (
        <>
          <label>
            Search samples
            <input
              type="search"
              placeholder="File or folder name"
              maxLength={256}
              value={query}
              onChange={(e) => {
                stop();
                setQuery(e.target.value);
                setPage(0);
                setChosen(null);
                setError('');
                setMessage('');
              }}
            />
          </label>
          {results.length > 0 ? (
            <>
              <label>
                Matching WAVs
                <select
                  value={current.id}
                  onChange={(e) => {
                    stop();
                    setChosen(Number(e.target.value));
                    setError('');
                    setMessage('');
                  }}
                >
                  {visible.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.path}
                    </option>
                  ))}
                </select>
              </label>
              {pages > 1 && (
                <div className="si-actions">
                  <button
                    type="button"
                    disabled={!page}
                    onClick={() => {
                      stop();
                      setPage(page - 1);
                      setChosen(null);
                    }}
                  >
                    Previous files
                  </button>
                  <span>
                    Page {page + 1} of {pages}
                  </span>
                  <button
                    type="button"
                    disabled={page + 1 >= pages}
                    onClick={() => {
                      stop();
                      setPage(page + 1);
                      setChosen(null);
                    }}
                  >
                    Next files
                  </button>
                </div>
              )}
              <p className="si-file-info">
                {current.path} · {Math.ceil(current.file.size / 1024)} KiB · {results.length}{' '}
                matching {results.length === 1 ? 'file' : 'files'}
              </p>
              {preview ? (
                <>
                  <audio
                    ref={audio}
                    aria-label="Local WAV preview"
                    controls
                    preload="metadata"
                    src={previewUrl || undefined}
                    onLoadedMetadata={(e) => {
                      const p = e.currentTarget;
                      void p.play().catch(() => {
                        // Some browsers require a fresh tap on the native play button.
                        if (p.isConnected && p.hasAttribute('src'))
                          setMessage('Press Play in the audio preview to listen.');
                      });
                    }}
                    onError={() =>
                      setError('This WAV cannot be previewed here. Choose a playable PCM WAV.')
                    }
                  />
                  <button type="button" onClick={stop}>
                    Close preview
                  </button>
                </>
              ) : (
                <button type="button" onClick={audition}>
                  Preview selected WAV
                </button>
              )}
              <div className="si-actions">
                <button type="button" onClick={() => act(() => add([current.file], false))}>
                  Add selected as new zone
                </button>
                {zone && (
                  <button type="button" onClick={() => act(() => add([current.file], true))}>
                    Add to zone as alternate
                  </button>
                )}
              </div>
              {!!take && (
                <div className="si-replace">
                  <label>
                    Mapped recording to replace
                    <select value={take.id} onChange={(e) => setTarget(e.target.value)}>
                      {takes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    Replaces this take in {uses} {uses === 1 ? 'zone' : 'zones'}. Its key and
                    velocity ranges, trim percentages, loop and level stay attached. Undo edit
                    restores the original.
                  </p>
                  <button type="button" onClick={() => act(() => replace(current.file, take.id))}>
                    Replace mapped recording
                  </button>
                </div>
              )}
            </>
          ) : (
            <p role="status">No matching WAVs. Try another name or clear the search.</p>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function SampleCollection(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="si-guide" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Browse local samples</summary>
      {open && <Browser {...props} />}
    </details>
  );
}
