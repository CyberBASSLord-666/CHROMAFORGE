import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Headphones, Plus, Save, Search, Star, Trash2 } from 'lucide-react';
import {
  CONTROL_LABELS,
  CONTROL_TARGETS,
  FACTORY_PRESETS,
  PRESET_LIBRARY_INFO,
  MACROS,
  PARAM_RANGES,
  SOUND_TARGETS,
  WAVES,
  OSCILLATOR_WAVES,
  getControl,
  isControlTarget,
  newId,
  saveUserPresets,
  setControl,
} from '../model';
import type { ControlTarget, Macro, MacroMapping, Patch, VisualConfig } from '../model/types';
import { reportLearnAction } from '../learn/model';
import {
  FACTORY_ENTRIES,
  FAVORITES_KEY,
  libraryEntry,
  readFavorites,
  writeFavorite,
  searchLibrary,
} from '../model/banks/search';
import { similarSounds } from '../model/banks/similar';
import { applyFmVoicing, FM_VOICINGS } from './fm';
import { TuningEditor } from './TuningEditor';
import './design.css';

const DESIGN_SECTIONS = [
  'Oscillators',
  'Tuning',
  'Envelopes',
  'Modulation',
  'Effects',
  'Mappings',
  'Color',
] as const;
type Section = (typeof DESIGN_SECTIONS)[number];
type NumericKey = keyof typeof PARAM_RANGES;
type NumberUnit = 's' | 'Hz' | '%' | 'st' | 'ct' | 'Q' | 'beats' | '×' | 'rad';
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const divisions: [string, number][] = [
  ['1/32', 0.125],
  ['1/16', 0.25],
  ['1/8 triplet', 1 / 3],
  ['1/8', 0.5],
  ['Dotted 1/8', 0.75],
  ['1/4', 1],
  ['Dotted 1/4', 1.5],
  ['1/2', 2],
  ['1 bar', 4],
  ['2 bars', 8],
  ['4 bars', 16],
];

function readable(value: number, unit: NumberUnit): string {
  if (unit === '%') return Math.round(value * 100) + '%';
  if (unit === 's')
    return value < 1 ? Math.round(value * 1000) + ' ms' : Number(value.toFixed(2)) + ' s';
  if (unit === 'Hz')
    return value >= 1000
      ? Number((value / 1000).toFixed(2)) + ' kHz'
      : Number(value.toFixed(value < 10 ? 2 : 0)) + ' Hz';
  return Number(value.toFixed(2)) + ' ' + unit;
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="cd-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}
function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
  names,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  names?: Partial<Record<T, string>>;
}) {
  return (
    <label className="cd-pick">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {names?.[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}
function EnvelopePlot({ a, d, s, r }: { a: number; d: number; s: number; r: number }) {
  const total = a + d + r + 0.6,
    x = (t: number) => 6 + (288 * t) / total,
    y = 49 - 43 * s;
  const points =
    '6,49 ' + x(a) + ',6 ' + x(a + d) + ',' + y + ' ' + x(a + d + 0.6) + ',' + y + ' 294,49';
  return (
    <svg viewBox="0 0 300 54" className="cd-envelope" preserveAspectRatio="none" aria-hidden="true">
      <path d="M6 49 H294" stroke="currentColor" opacity=".22" />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
export interface SoundDesignerProps {
  patch: Patch;
  onChange: (patch: Patch) => void;
  onControl?: (target: ControlTarget, value: number) => void;
  defaults?: Patch;
  section?: Section;
}
export function SoundDesigner({
  patch: p,
  defaults,
  onControl,
  onChange,
  section,
}: SoundDesignerProps) {
  const [tab, setTab] = useState<Section>(section ?? 'Oscillators');
  const uid = useId();
  useEffect(() => {
    if (section) setTab(section);
  }, [section]);
  const change = <K extends keyof Patch>(k: K, v: Patch[K]) => {
    const next = { ...p, [k]: v };
    if (isControlTarget(k) && typeof v === 'number') {
      const value = getControl(next, k);
      if (onControl) onControl(k, value);
      else onChange(setControl(p, k, value));
    } else {
      onChange(next);
    }
  };
  const visual = <K extends keyof VisualConfig>(k: K, v: VisualConfig[K]) =>
    change('visual', { ...p.visual, [k]: v });
  const field = (key: NumericKey, label: string, unit: NumberUnit = '%', log = false) => {
    const [min, max] = PARAM_RANGES[key],
      id = uid + '-' + key,
      val = p[key],
      def = (defaults ?? FACTORY_PRESETS.find((f) => f.id === p.id) ?? FACTORY_PRESETS[0])[key];
    const toRaw = (x: number) => (log ? min * (max / min) ** x : x);
    const step = log || max <= 1.5 ? 0.001 : unit === 'st' ? 1 : max <= 50 ? 0.01 : 1;
    return (
      <div className="cd-field" key={key}>
        <div>
          <label htmlFor={id}>{label}</label>
          <output htmlFor={id}>{readable(val, unit)}</output>
        </div>
        <input
          id={id}
          type="range"
          min={log ? 0 : min}
          max={log ? 1 : max}
          step={step}
          value={log ? Math.log(val / min) / Math.log(max / min) : val}
          aria-valuetext={readable(val, unit)}
          title={
            label +
            ' · Arrow keys for fine adjustment. Double-click or press Home with Alt to reset.'
          }
          onDoubleClick={() => change(key, def)}
          onKeyDown={(e) => {
            if (e.altKey && e.key === 'Home') {
              e.preventDefault();
              change(key, def);
            }
          }}
          onChange={(e) => change(key, Math.max(min, Math.min(max, toRaw(Number(e.target.value)))))}
        />
      </div>
    );
  };
  const division = (key: 'lfoDivision' | 'delayDivision', label: string) => (
    <label className="cd-pick">
      <span>{label}</span>
      <select value={p[key]} onChange={(e) => change(key, Number(e.target.value))}>
        {!divisions.some((d) => d[1] === p[key]) && <option value={p[key]}>{p[key]} beats</option>}
        {divisions
          .filter(([, n]) => key === 'lfoDivision' || n <= 4)
          .map(([name, n]) => (
            <option value={n} key={n}>
              {name}
            </option>
          ))}
      </select>
    </label>
  );
  const remap = (macro: Macro, assignment: Partial<MacroMapping>) => {
    const m = { ...p.mappings[macro], ...assignment };
    const mapped =
      m.max === m.min
        ? p[macro]
        : Math.max(0, Math.min(1, (getControl(p, m.target) - m.min) / (m.max - m.min)));
    onChange({ ...p, [macro]: mapped, mappings: { ...p.mappings, [macro]: m } });
  };
  return (
    <div className="cd-designer">
      <div className="cd-tabs" aria-label="Sound design sections">
        {DESIGN_SECTIONS.map((t) => (
          <button key={t} type="button" aria-pressed={t === tab} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="cd-grid">
        {tab === 'Oscillators' && (
          <>
            <Group title="Oscillator A">
              <Pick
                label="Wave shape"
                options={OSCILLATOR_WAVES}
                names={{ fm: 'Two-operator FM' }}
                value={p.osc1}
                onChange={(v) => change('osc1', v)}
              />
              {field('tune1', 'Tuning', 'st')}
            </Group>
            <Group title="Oscillator B">
              <Pick
                label="Wave shape"
                options={OSCILLATOR_WAVES}
                names={{ fm: 'Two-operator FM' }}
                value={p.osc2}
                onChange={(v) => change('osc2', v)}
              />
              {field('tune2', 'Tuning', 'st')}
              {field('detune', 'Fine detune', 'ct')}
            </Group>
            {(p.osc1 === 'fm' || p.osc2 === 'fm') && (
              <Group title="Two-operator FM">
                {field('fmRatio', 'Modulator / carrier', '×')}
                {field('fmIndex', 'FM index', 'rad')}
                {field('fmDecay', 'Index decay · 0 = steady', 's')}
                <p>
                  Ratio sets the modulator frequency relative to the played note. Index sets the
                  strength of the sidebands.
                </p>
                <div className="cd-fm-voicings" aria-label="FM starting sounds">
                  {FM_VOICINGS.map(({ name, values }) => (
                    <button
                      type="button"
                      key={name}
                      aria-pressed={Object.entries(values).every(
                        ([k, v]) => p[k as keyof Patch] === v,
                      )}
                      title={'Apply the ' + name + ' oscillators, envelope, filter and effects'}
                      onClick={() => onChange(applyFmVoicing(p, values))}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </Group>
            )}
            <Group title="Source mix">
              {field('mix', 'Blend A → B')}
              {field('sub', 'Sub oscillator')}
              {field('noise', 'Noise')}
            </Group>
            <Group title="Voice behavior">
              <Pick
                label="Voice mode"
                value={p.mode}
                options={['poly', 'mono']}
                names={{ poly: 'Polyphonic', mono: 'Mono / legato' }}
                onChange={(v) => change('mode', v)}
              />
              {field('glide', 'Legato glide', 's')}
              {field('velocitySensitivity', 'Velocity sensitivity')}
              {field('bendRange', 'Pitch bend range', 'st')}
            </Group>
          </>
        )}
        {tab === 'Tuning' && <TuningEditor key={p.id} patch={p} onChange={onChange} />}
        {tab === 'Envelopes' && (
          <>
            <Group title="Amplitude envelope">
              <EnvelopePlot a={p.attack} d={p.decay} s={p.sustain} r={p.release} />
              {field('attack', 'Attack', 's', true)}
              {field('decay', 'Decay', 's', true)}
              {field('sustain', 'Sustain')}
              {field('release', 'Release', 's', true)}
            </Group>
            <Group title="Filter envelope">
              <EnvelopePlot
                a={p.filterAttack}
                d={p.filterDecay}
                s={p.filterSustain}
                r={p.filterRelease}
              />
              {field('filterAttack', 'Filter attack', 's', true)}
              {field('filterDecay', 'Filter decay', 's', true)}
              {field('filterSustain', 'Filter sustain')}
              {field('filterRelease', 'Filter release', 's', true)}
            </Group>
            <Group title="Resonant filter">
              <Pick
                label="Filter mode"
                value={p.filterType}
                options={['lowpass', 'bandpass', 'highpass']}
                onChange={(v) => change('filterType', v)}
              />
              {field('cutoff', 'Cutoff frequency', 'Hz', true)}
              {field('resonance', 'Resonance', 'Q')}
              {field('filterAmount', 'Envelope depth')}
            </Group>
          </>
        )}
        {tab === 'Modulation' && (
          <>
            <Group title="Low frequency oscillator">
              <Pick
                label="Wave shape"
                options={WAVES}
                value={p.lfoShape}
                onChange={(v) => change('lfoShape', v)}
              />
              <Pick
                label="Destination"
                options={['pitch', 'cutoff', 'amp']}
                value={p.lfoTarget}
                names={{ pitch: 'Oscillator pitch', cutoff: 'Filter cutoff', amp: 'Amplitude' }}
                onChange={(v) => change('lfoTarget', v)}
              />
              {field('lfoDepth', 'Modulation depth')}
            </Group>
            <Group title="LFO clock">
              <label className="cd-check">
                <input
                  type="checkbox"
                  checked={p.lfoSync}
                  onChange={(e) => change('lfoSync', e.target.checked)}
                />
                Sync LFO to tempo
              </label>
              {p.lfoSync
                ? division('lfoDivision', 'Cycle length')
                : field('lfoRate', 'Free-running rate', 'Hz', true)}
            </Group>
          </>
        )}
        {tab === 'Effects' && (
          <>
            <Group title="Drive & modulation">
              {field('drive', 'Drive amount')}
              {field('chorus', 'Chorus mix')}
            </Group>
            <Group title="Tempo delay">
              {division('delayDivision', 'Echo spacing')}
              {field('delay', 'Delay send')}
              {field('feedback', 'Feedback')}
            </Group>
            <Group title="Space & output">
              {field('reverb', 'Reverb send')}
              {field('volume', 'Synth level')}
            </Group>
          </>
        )}
        {tab === 'Mappings' && (
          <>
            {MACROS.map((m) => (
              <Group key={m} title={CONTROL_LABELS[m]}>
                <Pick
                  label="Destination"
                  options={SOUND_TARGETS}
                  names={CONTROL_LABELS}
                  value={p.mappings[m].target}
                  onChange={(v) => remap(m, { target: v })}
                />
                <div className="cd-limits">
                  {(['min', 'max'] as const).map((k) => (
                    <label key={k}>
                      {k === 'min' ? 'Start' : 'End'} %{' '}
                      <input
                        aria-label={m + ' ' + k + ' percentage'}
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round(100 * p.mappings[m][k])}
                        onChange={(e) => {
                          if (e.target.value !== '')
                            remap(m, {
                              [k]: Math.min(100, Math.max(0, Number(e.target.value))) / 100,
                            });
                        }}
                      />
                    </label>
                  ))}
                </div>
              </Group>
            ))}
            <Group title="Touch surface">
              <Pick
                label="Horizontal axis"
                options={CONTROL_TARGETS.filter((target) => target !== p.visual.yTarget)}
                names={CONTROL_LABELS}
                value={p.visual.xTarget}
                onChange={(v) => visual('xTarget', v)}
              />
              <Pick
                label="Vertical axis"
                options={CONTROL_TARGETS.filter((target) => target !== p.visual.xTarget)}
                names={CONTROL_LABELS}
                value={p.visual.yTarget}
                onChange={(v) => visual('yTarget', v)}
              />
            </Group>
          </>
        )}
        {tab === 'Color' && (
          <>
            <Group title="Spectral field">
              <Pick
                label="Palette"
                options={['spectrum', 'aurora', 'ember']}
                value={p.visual.palette}
                onChange={(v) => visual('palette', v)}
              />
              <div className="cd-field">
                <div>
                  <label htmlFor={uid + '-hue'}>Palette rotation</label>
                  <output>{p.visual.hueOffset}°</output>
                </div>
                <input
                  id={uid + '-hue'}
                  type="range"
                  min="0"
                  max="360"
                  value={p.visual.hueOffset}
                  onChange={(e) => visual('hueOffset', Number(e.target.value))}
                />
              </div>
            </Group>
            <Group title="Display">
              <Pick
                label="Visual quality"
                options={['low', 'medium', 'high']}
                value={p.visual.quality}
                onChange={(v) => visual('quality', v)}
              />
              <label className="cd-check">
                <input
                  type="checkbox"
                  checked={p.visual.reducedMotion}
                  onChange={(e) => visual('reducedMotion', e.target.checked)}
                />
                Reduce field motion
              </label>
            </Group>
            <fieldset className="cd-group cd-wide">
              <legend>Pitch-class hues</legend>
              <div className="cd-colors">
                {p.visual.pitchHues.map((h, i) => (
                  <label key={i}>
                    <span style={{ borderColor: 'hsl(' + h + ' 85% 60%)' }}>{NOTE_NAMES[i]}</span>
                    <input
                      type="number"
                      min={0}
                      max={360}
                      step={1}
                      aria-label={NOTE_NAMES[i] + ' base hue in degrees'}
                      value={h}
                      onChange={(e) => {
                        if (e.target.value !== '')
                          visual(
                            'pitchHues',
                            p.visual.pitchHues.map((old, j) =>
                              i === j ? Math.max(0, Math.min(360, Number(e.target.value))) : old,
                            ),
                          );
                      }}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </div>
  );
}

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
  type Shelf = 'all' | 'user' | 'favorites';
  const [scope, setScope] = useState<Shelf>('all');
  const [query, setQuery] = useState('');
  const [pack, setPack] = useState('');
  const [role, setRole] = useState('');
  const [limit, setLimit] = useState(24);
  const [reference, setReference] = useState<Patch | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: 0 });
  }, [scope, query, pack, role, reference]);
  function showMore() {
    const firstNewIndex = limit;
    setLimit(limit + 24);
    requestAnimationFrame(() =>
      list.current?.querySelectorAll<HTMLButtonElement>('.cd-preset')[firstNewIndex]?.focus(),
    );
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
  }, []);
  const combined = useMemo(
    () => [...FACTORY_ENTRIES, ...userPresets.map(libraryEntry)],
    [userPresets],
  );
  const shelf = useMemo(
    () =>
      combined.filter(
        (e) =>
          scope === 'all' ||
          (scope === 'favorites' ? favorites.has(e.patch.id) : e.pack === 'User'),
      ),
    [combined, scope, favorites],
  );
  const roles = useMemo(
    () => [...new Set(shelf.filter((e) => !pack || e.pack === pack).map((e) => e.role))].sort(),
    [shelf, pack],
  );
  const packs = useMemo(() => [...new Set(shelf.map((e) => e.pack))], [shelf]);
  const results = useMemo(() => {
    const matches = searchLibrary(shelf, query, pack, role);
    return reference ? similarSounds(matches, reference) : matches;
  }, [shelf, query, pack, role, reference]);
  function show(next: Shelf) {
    setScope(next);
    setQuery('');
    setPack('');
    setRole('');
    setLimit(24);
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
  function commit(next: Patch[], selected: Patch, text: string) {
    try {
      saveUserPresets(next);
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
      create ? [...userPresets, saved] : userPresets.map((p) => (p.id === saved.id ? saved : p)),
      saved,
      'Saved ' + userName + '.',
    );
  }
  return (
    <div className="cd-library">
      <div className="cd-library-nav">
        <div className="cd-tabs">
          {(
            [
              ['all', 'All sounds'],
              ['favorites', 'Favorites'],
              ['user', 'My presets'],
            ] as const
          ).map(([id, label]) => (
            <button type="button" key={id} aria-pressed={scope === id} onClick={() => show(id)}>
              {label}
            </button>
          ))}
        </div>
        <label className="cd-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search presets"
            value={query}
            placeholder="Search sounds, tags…"
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(24);
              if (e.target.value.trim()) reportLearnAction('library-filtered');
            }}
          />
        </label>
      </div>
      <div className="cd-filters">
        <label>
          Pack
          <select
            aria-label="Sound pack"
            value={pack}
            onChange={(e) => {
              setPack(e.target.value);
              setRole('');
              setLimit(24);
              if (e.target.value) reportLearnAction('library-filtered');
            }}
          >
            <option value="">All packs</option>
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
              setLimit(24);
              if (e.target.value) reportLearnAction('library-filtered');
            }}
          >
            <option value="">All categories</option>
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-pressed={!!reference}
          title="Rank these sounds by similarity to the current patch"
          onClick={() => {
            setReference(reference ? null : patch);
            setLimit(24);
          }}
        >
          Similar sounds
        </button>
        <span className="cd-count">
          {results.length} {results.length === 1 ? 'sound' : 'sounds'}
        </span>
      </div>
      {reference && (
        <div className="cd-similar-info">
          <span>
            Closest to <strong>{reference.name}</strong> by oscillator tone, filter, envelopes and
            effects.
          </span>
          {patch.id !== reference.id && (
            <button
              type="button"
              onClick={() => {
                setReference(patch);
                setLimit(24);
              }}
            >
              Compare with {patch.name}
            </button>
          )}
        </div>
      )}
      {!reference && scope === 'all' && !query && !pack && !role && (
        <p className="cd-bank-note">
          {PRESET_LIBRARY_INFO.originals} originals + {PRESET_LIBRARY_INFO.families} instrument
          families with {PRESET_LIBRARY_INFO.articulations} articulations each.
        </p>
      )}
      <div className="cd-list" ref={list}>
        {results.slice(0, limit).map(({ patch: p, info, role: kind, pack: bank }) => (
          <div className={'cd-sound-row ' + (patch.id === p.id ? 'current' : '')} key={p.id}>
            <button
              type="button"
              className="cd-preset"
              aria-pressed={patch.id === p.id}
              title={info?.description}
              onClick={() => {
                previewGeneration.current++;
                stopPreview.current?.();
                onChange(structuredClone(p));
                setMessage('Loaded ' + p.name + '.');
                setConfirm(false);
              }}
            >
              <span>
                <strong>{p.name}</strong>
                <small>
                  {kind} · {bank}
                </small>
              </span>
              {patch.id === p.id && <Check size={15} />}
            </button>
            {onAudition && (
              <button
                type="button"
                className="cd-aux"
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
              aria-label={(favorites.has(p.id) ? 'Unfavorite ' : 'Favorite ') + p.name}
              aria-pressed={favorites.has(p.id)}
              title={favorites.has(p.id) ? 'Remove favorite' : 'Add favorite'}
              onClick={() => favorite(p)}
            >
              <Star size={16} />
            </button>
          </div>
        ))}
        {!results.length && (
          <p className="cd-empty">
            {reference
              ? 'No other sounds match these filters. Clear a filter or choose All sounds.'
              : query || role || pack
                ? 'No matching sounds. Try another search or filter.'
                : scope === 'favorites'
                  ? 'Use the star beside a sound to keep it here.'
                  : 'Save a sound below to start your collection.'}
          </p>
        )}
        {results.length > limit && (
          <button type="button" className="cd-more" onClick={showMore}>
            Show {Math.min(24, results.length - limit)} more
          </button>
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
                  userPresets.filter((p) => p.id !== patch.id),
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
      {onClose && (
        <button type="button" className="cd-done" onClick={onClose}>
          Done
        </button>
      )}
    </div>
  );
}
