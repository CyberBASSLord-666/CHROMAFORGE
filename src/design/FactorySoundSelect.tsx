import { useMemo, useState } from 'react';
import { FACTORY_ENTRIES, libraryEntry, searchLibrary } from '../model/banks/search';
import './factory-select.css';
import type { Patch } from '../model/types';

const pageSize = 32;
export function FactorySoundSelect({
  label,
  value,
  userPresets,
  onChange,
}: {
  label: string;
  value: Patch;
  userPresets?: Patch[];
  onChange: (patch: Patch) => void;
}) {
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const entries = useMemo(() => userPresets?.length
    ? [...userPresets.map(libraryEntry), ...FACTORY_ENTRIES] : FACTORY_ENTRIES, [userPresets]);
  const matches = useMemo(() => searchLibrary(entries, query, '', ''), [entries, query]);
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);
  return (
    <div className="cf-mini-picker">
      <label>
        Find a sound
        <input
          type="search"
          aria-label={'Search ' + label.toLowerCase()}
          value={query}
          maxLength={192}
          placeholder="Name or musical tag"
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </label>
      <label>
        {label === 'Track sound' ? label : 'Sound'}
        <select
          aria-label={label}
          value={value.id}
          onChange={(e) => {
            const p = visible.find((v) => v.patch.id === e.target.value)?.patch;
            if (p) onChange(p);
          }}
        >
          {!visible.some((e) => e.patch.id === value.id) && (
            <option value={value.id}>{value.name} · current</option>
          )}
          {visible.map((e) => (
            <option key={e.patch.id} value={e.patch.id}>
              {e.patch.name}
            </option>
          ))}
        </select>
      </label>
      {matches.length > pageSize && (
        <div className="cf-mini-pages">
          <button
            type="button"
            aria-label={'Previous sounds for ' + label}
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            ‹
          </button>
          <span>
            {page * pageSize + 1}–{Math.min(matches.length, (page + 1) * pageSize)} of{' '}
            {matches.length.toLocaleString('en-US')}
          </span>
          <button
            type="button"
            aria-label={'Next sounds for ' + label}
            disabled={(page + 1) * pageSize >= matches.length}
            onClick={() => setPage(page + 1)}
          >
            ›
          </button>
        </div>
      )}
      {!matches.length && <small role="status">No sounds match this search.</small>}
    </div>
  );
}
