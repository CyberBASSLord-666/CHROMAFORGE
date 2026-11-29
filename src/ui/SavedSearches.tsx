import { useEffect, useState } from 'react';
import './saved-searches.css';

export type SoundShelf = 'all' | 'user' | 'favorites' | 'recent';
interface Filters {
  query: string;
  scope?: SoundShelf;
  pack?: string;
  role?: string;
  family?: string;
  referenceId?: string;
  collectionId?: string;
}
interface SavedSearch {
  name: string;
  filters: Filters;
}
const maximum = 64;
function validate(filters: unknown): Filters {
  if (!filters || typeof filters !== 'object') throw Error('Invalid saved filters.');
  const fields = filters as Record<string, unknown>;
  const text = (key: string) => {
    const value = fields[key];
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > 512)
      throw Error('Search fields must fit within 512 characters.');
    return value;
  };
  const scope = text('scope');
  if (scope && !['all', 'user', 'favorites', 'recent'].includes(scope))
    throw Error('Unknown sound collection.');
  return {
    query: text('query'),
    scope: (scope as SoundShelf) || undefined,
    pack: text('pack'),
    role: text('role'),
    family: text('family'),
    referenceId: text('referenceId'),
    collectionId: text('collectionId'),
  };
}
function read(key: string): SavedSearch[] {
  const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(value) || value.length > maximum)
    throw Error('Could not read saved searches in this browser.');
  return value.map((item: unknown) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('name' in item) ||
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      item.name.length > 64 ||
      !('filters' in item)
    )
      throw Error('Could not read a saved search.');
    return { name: item.name, filters: validate(item.filters) };
  });
}

export function SavedSearches({
  library,
  filters,
  onApply,
}: {
  library: 'sounds' | 'recordings';
  filters: Filters;
  onApply: (filters: Filters) => void;
}) {
  const key = 'chromaforge.saved-searches.' + library + '.v1';
  const [rows, setRows] = useState<SavedSearch[]>([]);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<SavedSearch | null>(null);
  const current = rows.find((r) => r.name === selected);
  useEffect(() => {
    const refresh = () => {
      try {
        setRows(read(key));
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Saved searches are unavailable.');
      }
    };
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === key) refresh();
    };
    refresh();
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [key]);
  async function update(transform: (previous: SavedSearch[]) => SavedSearch[], done: () => void) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const save = () => {
        const next = transform(read(key));
        if (next.length > maximum)
          throw Error('You can keep up to 64 saved searches here. Remove one to add another.');
        localStorage.setItem(key, JSON.stringify(next));
        return next;
      };
      setRows(navigator.locks ? await navigator.locks.request(key, save) : save());
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update saved searches in this browser.');
    } finally {
      setBusy(false);
    }
  }
  function add(item: SavedSearch) {
    return (previous: SavedSearch[]) => {
      if (previous.some((p) => p.name.toLowerCase() === item.name.toLowerCase()))
        throw Error('That search name is already in use. Choose another name.');
      return [...previous, { name: item.name, filters: validate(item.filters) }];
    };
  }
  return (
    <details className="cf-saved-searches">
      <summary>Saved searches{rows.length > 0 && ' (' + rows.length + ')'}</summary>
      <div className="cf-search-actions">
        <label>
          Search name
          <input
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
            placeholder={library === 'sounds' ? 'e.g. Warm pads' : 'e.g. Friday takes'}
          />
        </label>
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => {
            const title = name.trim();
            void update(add({ name: title, filters }), () => {
              setName('');
              setSelected(title);
              setStatus('Saved “' + title + '” in this browser.');
            });
          }}
        >
          Save current search
        </button>
      </div>
      {rows.length > 0 && (
        <div className="cf-search-actions">
          <label>
            Saved search
            <select
              aria-label="Saved search"
              value={current?.name ?? ''}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">Choose a search</option>
              {rows.map((row) => (
                <option key={row.name}>{row.name}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!current || busy}
            onClick={() => {
              if (current) {
                onApply(current.filters);
                setStatus('Applied “' + current.name + '”.');
                setError('');
              }
            }}
          >
            Apply search
          </button>
          <button
            type="button"
            disabled={!current || busy}
            onClick={() => {
              if (current)
                void update(
                  (previous) => previous.filter((entry) => entry.name !== current.name),
                  () => {
                    setRemoved(current);
                    setSelected('');
                    setStatus('Removed “' + current.name + '”.');
                  },
                );
            }}
          >
            Remove search
          </button>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {removed && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void update(add(removed), () => {
              setSelected(removed.name);
              setStatus('Restored “' + removed.name + '”.');
              setRemoved(null);
            });
          }}
        >
          Undo removal
        </button>
      )}
    </details>
  );
}
