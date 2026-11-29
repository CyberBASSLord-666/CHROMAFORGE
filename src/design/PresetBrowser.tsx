import { clonePatch } from '../model/userInstrument';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Headphones,
  Plus,
  Save,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { FACTORY_PRESETS, newId, PRESETS_KEY } from '../model';
import type { Patch } from '../model/types';
import { reportLearnAction } from '../learn/model';
import {
  FACTORY_ENTRIES,
  FAVORITES_KEY,
  libraryEntry,
  readFavorites,
  writeFavorite,
  searchLibrary,
  type LibraryEntry,
} from '../model/banks/search';
import { CollectionControls, CollectionTag, useContentCollections } from '../ui/ContentCollections';
import { collectionMember } from '../model/collections';
import { similarSounds } from '../model/banks/similar';
import { rememberSound, recentSounds, RECENT_KEY } from './recentSounds';
import { readUserShelf, writeUserShelf } from './presetBank';
import { PresetBankBackup } from './PresetBankBackup';
import { SoundProfile } from './SoundProfile';
import { SavedSearches, type SoundShelf } from '../ui/SavedSearches';
import './design.css';
import './preset-browser.css';
export interface PresetManagerProps {
  patch: Patch;
  userPresets: Patch[];
  onChange: (p: Patch) => void;
  onUserPresetsChange: (p: Patch[]) => void;
  onAudition?: (p: Patch) => void | Promise<void>;
  onStopAudition?: () => void;
  onClose?: () => void;
}
export function PresetManager({
  patch,
  userPresets,
  onChange,
  onUserPresetsChange,
  onAudition,
  onStopAudition,
  onClose,
}: PresetManagerProps) {
  const stopPreview = useRef(onStopAudition);
  const previewGeneration = useRef(0);
  stopPreview.current = onStopAudition;
  useEffect(
    () => () => {
      previewGeneration.current++;
      stopPreview.current?.();
    },
    [],
  );
  const collections = useContentCollections();
  const [scope, setScope] = useState<SoundShelf>('all');
  const [query, setQuery] = useState('');
  const [pack, setPack] = useState('');
  const [role, setRole] = useState('');
  const [family, setFamily] = useState('');
  const [start, setStart] = useState(0),
    [limit, setLimit] = useState(24);
  const [reference, setReference] = useState<Patch | null>(null);
  const [inspected, inspect] = useState(patch.id);
  const [detailsOpen, openDetails] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return recentSounds();
    } catch {
      return [];
    }
  });
  const list = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: 0 });
  }, [scope, query, pack, role, family, reference, start, collections.filter]);
  function resetPage() {
    setStart(0);
    setLimit(24);
  }
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      return readFavorites();
    } catch {
      return new Set();
    }
  });
  const [name, setName] = useState(patch.name),
    [message, setMessage] = useState(''),
    [confirm, setConfirm] = useState(false);
  const user = userPresets.some((p) => p.id === patch.id);
  useEffect(() => {
    setName(patch.name);
    setConfirm(false);
  }, [patch.id, patch.name]);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === null || e.key === PRESETS_KEY) {
        void readUserShelf().then(onUserPresetsChange, () => {
          setMessage('Could not read saved user presets on this device.');
        });
      }
      if (e.key === null || e.key === RECENT_KEY) {
        try {
          setRecent(recentSounds());
        } catch {
          /* Keep the in-memory history. */
        }
      }
      if (e.key === null || e.key === FAVORITES_KEY) {
        try {
          setFavorites(readFavorites());
        } catch {
          setMessage('Could not read favorites on this device.');
        }
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [onUserPresetsChange]);
  const combined = useMemo(
    () => [...FACTORY_ENTRIES, ...userPresets.map(libraryEntry)],
    [userPresets],
  );
  const entriesById = useMemo(() => new Map(combined.map((e) => [e.patch.id, e])), [combined]);
  const shelf = useMemo(() => {
    if (scope === 'all') return combined;
    if (scope === 'recent')
      return recent.map((id) => entriesById.get(id)).filter((e): e is LibraryEntry => !!e);
    return combined.filter((e) =>
      scope === 'favorites' ? favorites.has(e.patch.id) : e.pack === 'User',
    );
  }, [combined, entriesById, scope, recent, favorites]);
  const collectionShelf = useMemo(
    () => collections.members ? shelf.filter((e) => collections.members!.has(collectionMember('sound', e.patch.id))) : shelf,
    [shelf, collections.members],
  );
  const packs = useMemo(() => [...new Set(collectionShelf.map((e) => e.pack))], [collectionShelf]);
  const roleEntries = useMemo(() => collectionShelf.filter((e) => !pack || e.pack === pack), [collectionShelf, pack]);
  const roles = useMemo(() => [...new Set(roleEntries.map((e) => e.role))].sort(), [roleEntries]);
  const familyEntries = useMemo(
    () => roleEntries.filter((e) => !role || e.role === role),
    [roleEntries, role],
  );
  const families = useMemo(
    () => [...new Set(familyEntries.flatMap((e) => (e.info ? [e.info.family] : [])))].sort(),
    [familyEntries],
  );
  const results = useMemo(() => {
    const entries = family ? familyEntries.filter((e) => e.info?.family === family) : familyEntries;
    const matches = searchLibrary(entries, query, '', '', (e) => collections.tags.get(collectionMember('sound', e.patch.id)));
    return reference ? similarSounds(matches, reference) : matches;
  }, [familyEntries, family, query, reference, collections.tags]);
  const first = Math.min(start, Math.max(0, Math.floor((results.length - 1) / 24) * 24));
  const last = Math.min(results.length, first + limit);
  const visible = results.slice(first, last);
  const highlighted = visible.find((e) => e.patch.id === inspected) ?? visible[0];
  const selected = useMemo(
    () => (highlighted?.patch.id === patch.id ? { ...highlighted, patch } : highlighted),
    [highlighted, patch],
  );
  const filtered = !!(query || pack || role || family || collections.filter);
  function clearFilters() {
    collections.setFilter('');
    setQuery('');
    setPack('');
    setRole('');
    setFamily('');
    resetPage();
  }
  function show(next: SoundShelf) {
    setScope(next);
    clearFilters();
  }
  function focusResult(index: number, changeWindow = false) {
    if (index < 0 || index >= results.length) return;
    if (changeWindow || index < first || index >= last) {
      setStart(Math.floor(index / 24) * 24);
      setLimit(24);
    }
    inspect(results[index].patch.id);
    const focus = () =>
      list.current?.querySelector<HTMLButtonElement>('[data-result="' + index + '"]')?.focus();
    if (!changeWindow && index >= first && index < last) focus();
    else requestAnimationFrame(focus);
  }
  function keyboard(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    let to = index;
    switch (e.key) {
      case 'ArrowDown':
        to = Math.min(results.length - 1, index + 1);
        break;
      case 'ArrowUp':
        to = Math.max(0, index - 1);
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = results.length - 1;
        break;
      case 'PageDown':
        to = Math.min(results.length - 1, index + 24);
        break;
      case 'PageUp':
        to = Math.max(0, index - 24);
        break;
      case ' ':
        if (!onAudition) return;
        e.preventDefault();
        if (!e.repeat) void audition(results[index].patch);
        return;
      case 'c':
      case 'C': {
        e.preventDefault();
        const sound = results[index].patch;
        if (!e.repeat) collections.launch({ key: collectionMember('sound', sound.id), name: sound.name }, e.currentTarget);
        return;
      }
      case 'f':
      case 'F':
        e.preventDefault();
        if (!e.repeat) favorite(results[index].patch);
        return;
      default:
        return;
    }
    e.preventDefault();
    focusResult(to);
  }
  function load(p: Patch) {
    previewGeneration.current++;
    stopPreview.current?.();
    onChange(clonePatch(p));
    inspect(p.id);
    setRecent(rememberSound(p.id, recent));
    setMessage('Loaded ' + p.name + '.');
    setConfirm(false);
  }
  function showMore() {
    setLimit(48);
    const i = first + 24;
    inspect(results[i].patch.id);
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLButtonElement>('[data-result="' + i + '"]')?.focus(),
    );
  }
  function favorite(p: Patch) {
    const add = !favorites.has(p.id);
    try {
      setFavorites(writeFavorite(p.id, add));
      setMessage((add ? 'Favorited ' : 'Removed favorite ') + p.name + '.');
      if (add) reportLearnAction('preset-favorited');
    } catch (e) {
      setMessage(
        'Could not save favorites. ' + (e instanceof Error ? e.message : 'Storage unavailable.'),
      );
    }
  }
  async function audition(p: Patch) {
    if (!onAudition) return;
    inspect(p.id);
    const generation = ++previewGeneration.current;
    try {
      await onAudition(p);
      if (generation === previewGeneration.current) setMessage('Auditioned ' + p.name + '.');
    } catch (e) {
      if (generation === previewGeneration.current)
        setMessage(
          'Audition failed. ' + (e instanceof Error ? e.message : 'Check audio settings.'),
        );
    }
  }
  async function commit(transform: (current: Patch[]) => Patch[], selected: Patch, text: string) {
    try {
      const next = await writeUserShelf(transform);
      onUserPresetsChange(next);
      onChange(selected);
      setMessage(text);
      setConfirm(false);
    } catch (e) {
      setMessage(
        'Could not save presets. ' + (e instanceof Error ? e.message : 'Storage unavailable.'),
      );
    }
  }
  function save(asCopy: boolean) {
    const clean = name.trim();
    if (!clean || clean.length > 96) {
      setMessage('Enter a preset name of 1–96 characters.');
      return;
    }
    const create = asCopy || !user;
    const userName = asCopy && clean === patch.name ? clean.slice(0, 89) + ' (copy)' : clean;
    const saved = {
      ...patch,
      id: create ? 'user-' + newId() : patch.id,
      name: userName,
    };
    commit(
      (latest) => {
        if (create) return [...latest, saved];
        if (!latest.some((p) => p.id === saved.id))
          throw Error('This preset was removed in another tab. Save it as a copy.');
        return latest.map((p) => (p.id === saved.id ? saved : p));
      },
      saved,
      'Saved ' + userName + '.',
    );
  }
  return (
    <div
      className="cd-library cf-bank"
      onKeyDown={(e) => {
        if (
          e.key !== '/' ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
          return;
        e.preventDefault();
        search.current?.focus();
      }}
    >
      <div className="cf-bank-search">
        <label className="cd-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            ref={search}
            aria-label="Search presets"
            maxLength={192}
            value={query}
            placeholder="Search sounds, instruments or tags"
            onChange={(e) => {
              setQuery(e.target.value);
              resetPage();
              if (e.target.value.trim()) reportLearnAction('library-filtered');
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && results.length) {
                e.preventDefault();
                focusResult(first);
              }
            }}
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <span className="cf-bank-total">{combined.length.toLocaleString('en-US')} in library</span>
      </div>
      <div className="cd-library-nav">
        <div className="cd-tabs" role="group" aria-label="Sound collection">
          {(
            [
              ['all', 'All sounds'],
              ['favorites', 'Favorites'],
              ['recent', 'Recent'],
              ['user', 'My presets'],
            ] as const
          ).map(([id, label]) => (
            <button type="button" key={id} aria-pressed={scope === id} onClick={() => show(id)}>
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="cf-similar"
          aria-pressed={!!reference}
          title="Rank results against the loaded sound"
          onClick={() => {
            setReference(reference ? null : patch);
            resetPage();
          }}
        >
          Similar sounds
        </button>
      </div>
      <div className="cd-filters cf-bank-filters">
        <label>
          Pack
          <select
            aria-label="Sound pack"
            value={pack}
            onChange={(e) => {
              setPack(e.target.value);
              setRole('');
              setFamily('');
              resetPage();
              if (e.target.value) reportLearnAction('library-filtered');
            }}
          >
            <option value="">All packs</option>
            {pack && !packs.includes(pack) && <option value={pack}>{pack} (unavailable)</option>}
            {packs.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select
            aria-label="Sound category"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setFamily('');
              resetPage();
              if (e.target.value) reportLearnAction('library-filtered');
            }}
          >
            <option value="">All categories</option>
            {role && !roles.includes(role) && <option value={role}>{role} (unavailable)</option>}
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Family
          <select
            aria-label="Sound family"
            value={family}
            onChange={(e) => {
              setFamily(e.target.value);
              resetPage();
              if (e.target.value) reportLearnAction('library-filtered');
            }}
          >
            <option value="">All families</option>
            {family && !families.includes(family) && <option value={family}>{family} (unavailable)</option>}
            {families.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        {filtered && (
          <button type="button" className="cf-clear" onClick={clearFilters}>
            <X size={13} aria-hidden="true" />
            Clear filters
          </button>
        )}
      </div>
      <CollectionControls library={collections} />
      <SavedSearches library="sounds" filters={{ query, scope, pack, role, family, referenceId: reference?.id, collectionId: collections.filter }}
        onApply={(saved) => {
          setScope(saved.scope ?? 'all');
          const group = collections.rows.find((c) => c.id === saved.collectionId);
          collections.setFilter(group?.id ?? '');
          if (saved.collectionId && !group) setMessage('The saved collection was removed. Showing the other search filters.');
          setQuery(saved.query);
          setPack(saved.pack ?? '');
          setRole(saved.role ?? '');
          setFamily(saved.family ?? '');
          const comparison = saved.referenceId === patch.id ? patch : entriesById.get(saved.referenceId ?? '')?.patch;
          setReference(comparison ?? null);
          if (saved.referenceId && !comparison) setMessage('The saved comparison sound was removed. Showing matching sounds in library order.');
          resetPage();
        }} />
      {reference && (
        <div className="cd-similar-info">
          Closest to <strong>{reference.name}</strong> by tone, envelopes and effects.
          {patch.id !== reference.id && (
            <button
              type="button"
              onClick={() => {
                setReference(patch);
                resetPage();
              }}
            >
              Compare with {patch.name}
            </button>
          )}
        </div>
      )}
      <div className="cf-bank-columns">
        <section className="cf-bank-results" aria-label="Preset results">
          <div className="cf-bank-results-head">
            <span className="cd-count" aria-live="polite">
              {results.length.toLocaleString('en-US')} {results.length === 1 ? 'sound' : 'sounds'}
            </span>
            {selected && (
              <button
                type="button"
                className="cf-mobile-details"
                aria-expanded={detailsOpen}
                aria-controls="cf-bank-profile"
                onClick={() => {
                  openDetails(!detailsOpen);
                  if (!detailsOpen)
                    requestAnimationFrame(() =>
                      document
                        .getElementById('cf-bank-profile')
                        ?.scrollIntoView({ block: 'nearest' }),
                    );
                }}
              >
                {detailsOpen ? 'Hide sound details' : 'Sound details'}
              </button>
            )}
          </div>
          <div className="cd-list" ref={list} aria-label="Sounds">
            {visible.map((entry, offset) => {
              const { patch: p, info, role: kind, pack: bank } = entry;
              const current = p.id === patch.id,
                roving = highlighted?.patch.id === p.id ? 0 : -1,
                index = first + offset;
              return (
                <div
                  className={
                    'cd-sound-row' +
                    (current ? ' current' : '') +
                    (roving === 0 ? ' is-browsed' : '')
                  }
                  key={p.id}
                  style={
                    {
                      '--preset-hue': ((p.visual.pitchHues[0] + p.visual.hueOffset) % 360) + 'deg',
                    } as CSSProperties
                  }
                  onFocus={() => inspect(p.id)}
                >
                  <button
                    type="button"
                    className="cd-preset"
                    data-result={index}
                    tabIndex={roving}
                    aria-pressed={current}
                    title={info?.description}
                    onClick={() => load(p)}
                    onKeyDown={(e) => keyboard(e, index)}
                  >
                    <span>
                      <strong>{p.name}</strong>
                      <small>
                        {kind} · {bank}
                      </small>
                    </span>
                    {current && <Check size={15} />}
                  </button>
                  {onAudition && (
                    <button
                      type="button"
                      className="cd-aux"
                      tabIndex={roving}
                      aria-label={'Audition ' + p.name}
                      title={'Audition ' + p.name + ' without loading it'}
                      onClick={() => void audition(p)}
                    >
                      <Headphones size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="cd-aux"
                    tabIndex={roving}
                    aria-label={(favorites.has(p.id) ? 'Unfavorite ' : 'Favorite ') + p.name}
                    aria-pressed={favorites.has(p.id)}
                    title={favorites.has(p.id) ? 'Remove favorite' : 'Add favorite'}
                    onClick={() => favorite(p)}
                  >
                    <Star size={15} />
                  </button>
                  <CollectionTag library={collections} tabIndex={roving} item={{ key: collectionMember('sound', p.id), name: p.name }} />
                </div>
              );
            })}
            {!results.length && (
              <div className="cd-empty">
                <strong>
                  {scope === 'favorites' && !filtered
                    ? 'No favorites yet'
                    : scope === 'recent' && !filtered
                      ? 'No recent sounds'
                      : scope === 'user' && !filtered
                        ? 'No saved presets'
                        : 'No matching sounds'}
                </strong>
                <p>
                  {filtered
                    ? 'Clear a filter or try another search.'
                    : scope === 'favorites'
                      ? 'Star a sound to keep it here.'
                      : scope === 'recent'
                        ? 'Sounds you load in the browser will appear here.'
                        : scope === 'user'
                          ? 'Save the active sound below to start your collection.'
                          : 'Choose a different collection or turn off Similar sounds.'}
                </p>
              </div>
            )}
            {limit === 24 && last < results.length && (
              <button type="button" className="cd-more" onClick={showMore}>
                Show {Math.min(24, results.length - last)} more
              </button>
            )}
          </div>
          {results.length > 24 && (
            <nav className="cf-bank-pages" aria-label="Result navigation">
              <button
                type="button"
                aria-label="Previous results"
                disabled={!first}
                onClick={() => focusResult(Math.max(0, first - 24), true)}
              >
                <ChevronLeft size={16} />
              </button>
              <label>
                Jump to results
                <select
                  aria-label="Jump to results"
                  value={first}
                  onChange={(e) => focusResult(Number(e.target.value), true)}
                >
                  {Array.from({ length: Math.ceil(results.length / 24) }, (_, i) => (
                    <option key={i} value={i * 24}>
                      {(i * 24 + 1).toLocaleString('en-US')}–
                      {Math.min(
                        results.length,
                        i * 24 + (i * 24 === first ? limit : 24),
                      ).toLocaleString('en-US')}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-label="Next results"
                disabled={last >= results.length}
                onClick={() => focusResult(last, true)}
              >
                <ChevronRight size={16} />
              </button>
            </nav>
          )}
          <p className="cf-bank-keys">
            <kbd>↑</kbd>
            <kbd>↓</kbd> Browse <kbd>Space</kbd> Audition <kbd>Enter</kbd> Load <kbd>F</kbd>{' '}
            Favorite <kbd>C</kbd> Collections
          </p>
        </section>
        {selected && (
          <div
            id="cf-bank-profile"
            className={'cf-bank-profile-wrap' + (detailsOpen ? ' expanded' : '')}
          >
            <SoundProfile
              entry={selected}
              loaded={selected.patch.id === patch.id}
              audition={onAudition ? audition : undefined}
              load={load}
            />
          </div>
        )}
      </div>
      <div className="cd-store">
        <label>
          Preset name
          <input
            aria-label="Preset name"
            type="text"
            maxLength={96}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="cd-actions">
          <button type="button" onClick={() => save(false)}>
            {user ? <Save size={15} /> : <Plus size={15} />}{' '}
            {user ? 'Save changes' : 'Save as user preset'}
          </button>
          {user && (
            <>
              <button type="button" onClick={() => save(true)}>
                <Copy size={15} />
                Duplicate
              </button>
              <button type="button" className="cd-danger" onClick={() => setConfirm(!confirm)}>
                <Trash2 size={15} />
                Delete
              </button>
            </>
          )}
        </div>
        {confirm && (
          <div className="cd-actions">
            Delete “{patch.name}”?{' '}
            <button
              type="button"
              onClick={() =>
                commit(
                  (latest) => latest.filter((p) => p.id !== patch.id),
                  structuredClone(FACTORY_PRESETS[0]),
                  'Preset deleted.',
                )
              }
            >
              Delete preset
            </button>
            <button type="button" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </div>
        )}
        {message && (
          <div className="cd-message" role="status">
            {message}
          </div>
        )}
      </div>
      <PresetBankBackup current={userPresets} update={onUserPresetsChange} />
      {onClose && (
        <button type="button" className="cd-done" onClick={onClose}>
          Done
        </button>
      )}
    </div>
  );
}
