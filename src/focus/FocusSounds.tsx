import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Headphones, Search, Square, Star } from 'lucide-react';
import type { Patch } from '../model/types';
import { clonePatch } from '../model/userInstrument';
import {
  FACTORY_ENTRIES,
  FAVORITES_KEY,
  libraryEntry,
  readFavorites,
  writeFavorite,
} from '../model/banks/search';
import { reportLearnAction } from '../learn/model';
import { rememberSound, recentSounds } from '../design/recentSounds';
import {
  FOCUS_SOUND_ROLES,
  focusSoundHint,
  focusSoundResults,
  type FocusSoundRole,
  type FocusSoundScope,
} from './sounds';
import './FocusSounds.css';

export interface FocusSoundsProps {
  patch: Patch;
  onChange: (patch: Patch) => void;
  userPresets?: Patch[];
  onAudition?: (patch: Patch) => void | Promise<void>;
  onStopAudition?: () => void;
  disabled?: boolean;
}

const pageSize = 6;
const emptyShelf: Patch[] = [];

export function FocusSounds({
  patch,
  onChange,
  userPresets = emptyShelf,
  onAudition,
  onStopAudition,
  disabled = false,
}: FocusSoundsProps) {
  const id = useId();
  const [scope, setScope] = useState<FocusSoundScope>('selected');
  const [role, setRole] = useState<FocusSoundRole | ''>('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try { return readFavorites(); } catch { return new Set(); }
  });
  const previewGeneration = useRef(0);
  const stopPreview = useRef(onStopAudition);
  stopPreview.current = onStopAudition;
  useEffect(() => () => {
    previewGeneration.current++;
    stopPreview.current?.();
  }, []);
  useEffect(() => {
    if (disabled) {
      previewGeneration.current++;
      stopPreview.current?.();
    }
  }, [disabled]);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== null && event.key !== FAVORITES_KEY) return;
      try { setFavorites(readFavorites()); }
      catch { setMessage('Favorites could not be read on this device.'); }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const entries = useMemo(() => [...FACTORY_ENTRIES, ...userPresets.map(libraryEntry)], [userPresets]);
  const results = useMemo(() => focusSoundResults(entries, { scope, role, query, favorites }),
    [entries, scope, role, query, favorites]);
  const lastPage = Math.max(0, Math.ceil(results.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const visible = results.slice(start, start + pageSize);

  function show(next: FocusSoundScope) {
    setScope(next);
    setPage(0);
    if (next === 'selected') {
      setRole('');
      setQuery('');
    }
  }
  function select(sound: Patch) {
    if (disabled) return;
    previewGeneration.current++;
    stopPreview.current?.();
    onChange(clonePatch(sound));
    try { rememberSound(sound.id, recentSounds()); }
    catch { /* Selecting a playable sound does not depend on a writable history. */ }
    setMessage('Selected ' + sound.name + '.');
  }
  function favorite(sound: Patch) {
    const add = !favorites.has(sound.id);
    try {
      setFavorites(writeFavorite(sound.id, add));
      setMessage((add ? 'Added to favorites: ' : 'Removed from favorites: ') + sound.name + '.');
      if (add) reportLearnAction('preset-favorited');
    } catch {
      setMessage('Favorites could not be saved. Check available browser storage.');
    }
  }
  async function audition(sound: Patch) {
    if (disabled || !onAudition) return;
    const generation = ++previewGeneration.current;
    try {
      await onAudition(sound);
      if (generation === previewGeneration.current) setMessage('Preview: ' + sound.name + '.');
    } catch (error) {
      if (generation === previewGeneration.current)
        setMessage('Could not preview this sound. ' + (error instanceof Error ? error.message : 'Try starting audio again.'));
    }
  }
  function stop() {
    previewGeneration.current++;
    stopPreview.current?.();
    setMessage('Sound preview stopped.');
  }

  return (
    <section className="focus-sounds" aria-labelledby={id + '-heading'}>
      <header className="focus-sounds-heading">
        <div>
          <h2 id={id + '-heading'}>Sounds</h2>
          <p>Choose a starting point. Make it yours as you play.</p>
        </div>
        {onAudition && onStopAudition && <button type="button" className="focus-sounds-stop" onClick={stop} aria-label="Stop sound preview">
          <Square size={13} aria-hidden="true" /> Stop preview
        </button>}
      </header>
      <p className="focus-sounds-current"><span>Current sound</span> <strong>{patch.name}</strong></p>
      <div className="focus-sounds-scopes" role="group" aria-label="Sound collection">
        {([
          ['selected', 'Start here'],
          ['favorites', 'Favorites'],
          ['all', 'All sounds'],
        ] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={scope === value} onClick={() => show(value)}>{label}</button>)}
      </div>
      <div className="focus-sounds-filters">
        <label className="focus-sounds-search" htmlFor={id + '-search'}>
          <span>Find a sound</span>
          <span className="focus-sounds-search-field"><Search size={16} aria-hidden="true" /><input id={id + '-search'} type="search" autoComplete="off" value={query} maxLength={192} placeholder="Name, instrument or mood" onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></span>
        </label>
        <label className="focus-sounds-role" htmlFor={id + '-role'}>
          <span>Role</span>
          <select id={id + '-role'} value={role} onChange={(event) => { setRole(event.target.value as FocusSoundRole | ''); setPage(0); }}>
            <option value="">Any role</option>
            {FOCUS_SOUND_ROLES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
      </div>
      <div className="focus-sounds-results-heading">
        <span>{scope === 'selected' ? 'Selected sounds' : scope === 'favorites' ? 'Your favorites' : 'Full library'}</span>
        <span aria-live="polite" aria-atomic="true">{results.length.toLocaleString('en-US')} {results.length === 1 ? 'sound' : 'sounds'}</span>
      </div>
      {visible.length ? <ul className="focus-sounds-results" aria-label="Sound results">
        {visible.map((entry) => {
          const sound = entry.patch;
          const selected = sound.id === patch.id;
          return <li key={sound.id} className={'focus-sounds-result' + (selected ? ' is-selected' : '')}>
            <button type="button" className="focus-sounds-load" disabled={disabled} aria-label={'Load ' + sound.name} aria-pressed={selected} onClick={() => select(sound)}>
              <span className="focus-sounds-name"><strong>{sound.name}</strong>{selected && <Check size={15} aria-hidden="true" />}</span>
              <span className="focus-sounds-hint">{focusSoundHint(entry)}</span>
            </button>
            <div className="focus-sounds-actions">
              {onAudition && <button type="button" disabled={disabled} aria-label={'Preview ' + sound.name} title={'Preview ' + sound.name} onClick={() => void audition(sound)}><Headphones size={17} aria-hidden="true" /></button>}
              <button type="button" aria-label={(favorites.has(sound.id) ? 'Unfavorite ' : 'Favorite ') + sound.name} aria-pressed={favorites.has(sound.id)} title={favorites.has(sound.id) ? 'Remove favorite' : 'Add favorite'} onClick={() => favorite(sound)}><Star size={17} fill={favorites.has(sound.id) ? 'currentColor' : 'none'} aria-hidden="true" /></button>
            </div>
          </li>;
        })}
      </ul> : <div className="focus-sounds-empty">
        <p>{scope === 'favorites' && !query && !role ? 'Star a sound to keep it here.' : 'No sounds match these filters.'}</p>
        {(query || role) && <button type="button" onClick={() => { setQuery(''); setRole(''); setPage(0); }}>Clear filters</button>}
        {scope !== 'all' && <button type="button" onClick={() => show('all')}>Search all sounds</button>}
      </div>}
      {results.length > pageSize && <nav className="focus-sounds-pagination" aria-label="Sound result pages">
        <button type="button" aria-label="Previous sound results" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} aria-hidden="true" /> Previous</button>
        <span>{start + 1}–{Math.min(start + pageSize, results.length)} of {results.length.toLocaleString('en-US')}</span>
        <button type="button" aria-label="Next sound results" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}>Next <ChevronRight size={17} aria-hidden="true" /></button>
      </nav>}
      {disabled && <p className="focus-sounds-locked">Sound changes and previews pause while your take is being recorded or prepared.</p>}
      <p className="focus-sounds-status" role="status">{message}</p>
    </section>
  );
}
