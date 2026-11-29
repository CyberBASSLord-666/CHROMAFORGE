import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GROOVE_RANDOM_TIMING,
  GROOVE_LIMIT,
  GROOVE_SHELF,
  extractGroove,
  grooveChanges,
  loadLocalGrooves,
  storeLocalGrooves,
  type Groove,
  type GrooveRandomTiming,
} from '../loop/groove';
import type { EditorNote, NoteValues } from './sequence';
import type { Patch } from '../model/types';
import type { SynthEngine } from '../audio';
import { AudioGroove } from './AudioGroove';
import './groove.css';

type Props = {
  pool: Groove[];
  change: (next: Groove[]) => void;
  notes: EditorNote[];
  selected: EditorNote[];
  beats: number;
  bpm: number;
  locked: boolean;
  audio?: SynthEngine;
  patch?: Patch;
  show: (values: Map<string, NoteValues> | null) => void;
  commit: (changes: Map<string, NoteValues>, targets: EditorNote[]) => boolean;
};
export function GroovePanel(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="pe-grooves" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Groove pool</summary>
      {open && <GrooveBody {...props} />}
    </details>
  );
}
function GrooveBody({
  pool,
  change,
  notes,
  selected,
  beats,
  bpm,
  locked,
  audio,
  patch,
  show,
  commit,
}: Props) {
  const auditionOwner = useRef(Symbol('groove-preview'));
  const [id, setId] = useState(pool[0]?.id ?? ''),
    [localId, chooseLocal] = useState('');
  const [local, setLocal] = useState<Groove[]>([]),
    [localError, setLocalError] = useState('');
  const [name, setName] = useState(''),
    [division, setDivision] = useState<2 | 4>(2),
    [period, setPeriod] = useState<1 | 2 | 4>(2);
  const [timing, setTiming] = useState(100),
    [velocity, setVelocity] = useState(0),
    [marked, setMarked] = useState(false);
  const [preview, setPreview] = useState(false),
    [message, notify] = useState('');
  const groove = pool.find((g) => g.id === id) ?? pool[0],
    saved = local.find((g) => g.id === localId) ?? local[0];
  const target = marked ? selected : notes;
  const changes = useMemo(
    () =>
      groove
        ? grooveChanges(target, groove, beats, timing / 100, velocity / 100)
        : new Map<string, NoteValues>(),
    [target, groove, beats, timing, velocity],
  );
  useEffect(() => {
    show(preview && !locked ? changes : null);
    return () => show(null);
  }, [preview, locked, changes, show]);
  useEffect(() => {
    function sync() {
      try {
        setLocal(loadLocalGrooves());
        setLocalError('');
      } catch {
        setLocalError('Could not read grooves stored on this device.');
      }
    }
    sync();
    function changed(e: StorageEvent) {
      if (!e.key || e.key === GROOVE_SHELF) sync();
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  useEffect(() => () => audio?.stopAudition(auditionOwner.current), [audio]);
  function extract() {
    try {
      const next = extractGroove(name, target, division, period);
      change([...pool, next]);
      setId(next.id);
      setName('');
      setPreview(false);
      notify('Extracted ' + next.name + ' into the project.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not extract the groove.');
    }
  }
  const randomTiming = groove?.randomTiming ?? DEFAULT_GROOVE_RANDOM_TIMING;
  function updateRandomTiming(config: GrooveRandomTiming) {
    if (!groove) return;
    const { randomTiming: _previous, ...source } = groove;
    const updated =
      config.amount || config.seed !== DEFAULT_GROOVE_RANDOM_TIMING.seed
        ? { ...source, randomTiming: config }
        : source;
    change(pool.map((g) => (g.id === groove.id ? updated : g)));
  }
  function saveLocal(remove = false) {
    const target = remove ? saved : groove;
    if (!target) return;
    try {
      const shelf = loadLocalGrooves(),
        next = shelf.filter((g) => g.id !== target.id);
      if (!remove) next.unshift(target);
      storeLocalGrooves(next);
      setLocal(next);
      chooseLocal(target.id);
      setLocalError('');
      notify(remove ? 'Removed the device copy.' : 'Saved ' + target.name + ' on this device.');
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Could not save the device copy.');
    }
  }
  async function hear(applied: boolean) {
    if (!patch || !audio) return;
    const paired = target.filter((n) => n.off >= 0);
    const origin = Math.floor((paired[0]?.start ?? 0) / 4) * 4;
    const excerpt = paired
      .filter((n) => n.start < origin + 8)
      .slice(0, 128)
      .map((n) => (applied ? (changes.get(n.key) ?? n) : n))
      .map((n) => {
        const start = Math.max(0, n.start - origin);
        return {
          note: n.pitch,
          start,
          length: Math.min(n.length, 8 - start),
          velocity: n.velocity,
        };
      })
      .filter((n) => n.length > 0);
    if (!excerpt.length) {
      notify('Select notes with a positive duration to audition them.');
      return;
    }
    try {
      await audio.audition(patch, { notes: excerpt, bpm }, auditionOwner.current);
      notify(applied ? 'Auditioned the groove preview.' : 'Auditioned the original rhythm.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not start audio.');
    }
  }
  return (
    <div className="pe-groove-body">
      <p>Capture timing and accents from the current notes, then try them on another source.</p>
      <fieldset disabled={locked}>
        <legend>Extract from notes</legend>
        <div className="pe-groove-fields">
          <label>
            Groove source
            <select
              value={marked ? 'selection' : 'source'}
              onChange={(e) => {
                setMarked(e.target.value === 'selection');
                setPreview(false);
              }}
            >
              <option value="source">All notes in this source</option>
              <option value="selection">Editor selection</option>
            </select>
          </label>
          <label>
            Grid division
            <select value={division} onChange={(e) => setDivision(Number(e.target.value) as 2 | 4)}>
              <option value={2}>Eighth notes</option>
              <option value={4}>Sixteenth notes</option>
            </select>
          </label>
          <label>
            Groove cycle
            <select value={period} onChange={(e) => setPeriod(Number(e.target.value) as 1 | 2 | 4)}>
              {[1, 2, 4].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'beat' : 'beats'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Groove name
            <input
              value={name}
              maxLength={80}
              placeholder="Name this rhythm"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <button
          type="button"
          onClick={extract}
          disabled={!name.trim() || !target.length || pool.length >= GROOVE_LIMIT}
        >
          Extract groove
        </button>
      </fieldset>
      <AudioGroove
        bpm={bpm}
        disabled={locked || pool.length >= GROOVE_LIMIT}
        extract={(fallback, hits) => {
          const next = extractGroove(name.trim() || fallback, hits, division, period);
          change([...pool, next]);
          setId(next.id);
          setName('');
          setPreview(false);
          notify('Added ' + next.name + ' to the project groove pool.');
        }}
      />
      {groove && (
        <fieldset disabled={locked}>
          <legend>Apply to notes</legend>
          <label>
            Project groove
            <select
              value={groove.id}
              onChange={(e) => {
                setId(e.target.value);
                setPreview(false);
              }}
            >
              {pool.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <div className="pe-groove-steps" aria-label="Groove step offsets and velocities">
            {groove.steps.map((s, i) => (
              <span
                key={i}
                title={
                  s
                    ? 'Offset ' +
                      (s.offset * 100).toFixed(1) +
                      '% of step · velocity ' +
                      Math.round(s.velocity * 127)
                    : 'Unplayed step'
                }
                aria-label={
                  s
                    ? 'Step ' +
                      (i + 1) +
                      ', offset ' +
                      (s.offset * 100).toFixed(1) +
                      ' percent, velocity ' +
                      Math.round(s.velocity * 127)
                    : 'Step ' + (i + 1) + ', unchanged'
                }
              >
                <b>{i + 1}</b>
                {s ? (s.offset >= 0 ? '+' : '') + Math.round(s.offset * 100) + '%' : '—'}
              </span>
            ))}
          </div>
          <div className="pe-groove-fields">
            <label>
              Groove timing · {timing}%
              <input
                type="range"
                aria-label="Groove timing amount"
                min={0}
                max={100}
                value={timing}
                onChange={(e) => setTiming(Number(e.target.value))}
              />
            </label>
            <label>
              Groove velocity · {velocity}%
              <input
                type="range"
                aria-label="Groove velocity amount"
                min={0}
                max={100}
                value={velocity}
                onChange={(e) => setVelocity(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="pe-groove-fields">
            <label>
              Timing randomness · {randomTiming.amount}%
              <input
                type="range"
                aria-label="Groove timing randomness"
                min={0}
                max={100}
                value={randomTiming.amount}
                onChange={(e) =>
                  updateRandomTiming({ ...randomTiming, amount: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Variation seed
              <input
                type="number"
                aria-label="Groove variation seed"
                min={0}
                max={65535}
                step={1}
                value={randomTiming.seed}
                onChange={(e) => {
                  const seed = e.currentTarget.valueAsNumber;
                  if (Number.isInteger(seed) && seed >= 0 && seed <= 65535)
                    updateRandomTiming({ ...randomTiming, seed });
                }}
              />
            </label>
            <button
              type="button"
              disabled={!randomTiming.amount}
              onClick={() =>
                updateRandomTiming({ ...randomTiming, seed: (randomTiming.seed + 1) % 65536 })
              }
            >
              Next variation
            </button>
          </div>
          <p>
            {changes.size} {changes.size === 1 ? 'note changes' : 'notes change'}.
            {randomTiming.amount
              ? ' Randomness moves each attack independently, including notes in a chord. Keep the seed to repeat this feel.'
              : ' Unplayed steps keep their original feel.'}
          </p>
          <div className="pe-groove-actions">
            <button
              type="button"
              disabled={!changes.size}
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? 'Hide groove preview' : 'Preview note changes'}
            </button>
            {audio && patch && (
              <>
                <button type="button" disabled={!target.length} onClick={() => void hear(false)}>
                  Hear original
                </button>
                <button type="button" disabled={!target.length} onClick={() => void hear(true)}>
                  Hear groove
                </button>
              </>
            )}
            <button
              type="button"
              disabled={!changes.size}
              onClick={() => {
                if (commit(changes, target)) {
                  setPreview(false);
                  notify('Applied ' + groove.name + ' as one phrase edit.');
                }
              }}
            >
              Apply groove
            </button>
          </div>
          <details>
            <summary>Manage project groove</summary>
            <div className="pe-groove-actions">
              <button
                type="button"
                disabled={!name.trim()}
                onClick={() => {
                  change(pool.map((g) => (g.id === groove.id ? { ...g, name: name.trim() } : g)));
                  setName('');
                  notify('Renamed the project groove.');
                }}
              >
                Rename to entered name
              </button>
              <button
                type="button"
                onClick={() => {
                  change(pool.filter((g) => g.id !== groove.id));
                  setPreview(false);
                  notify('Removed ' + groove.name + ' from this project.');
                }}
              >
                Remove project groove
              </button>
            </div>
          </details>
        </fieldset>
      )}
      <details>
        <summary>Grooves on this device</summary>
        <div className="pe-groove-actions">
          <button type="button" disabled={!groove} onClick={() => saveLocal()}>
            Keep project groove on device
          </button>
        </div>
        {saved && (
          <>
            <label>
              Device groove
              <select value={saved.id} onChange={(e) => chooseLocal(e.target.value)}>
                {local.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="pe-groove-actions">
              <button
                type="button"
                disabled={pool.some((g) => g.id === saved.id) || pool.length >= GROOVE_LIMIT}
                onClick={() => {
                  change([...pool, structuredClone(saved)]);
                  setId(saved.id);
                  notify('Added ' + saved.name + ' to this project.');
                }}
              >
                Add device groove to project
              </button>
              <button type="button" onClick={() => saveLocal(true)}>
                Remove device copy
              </button>
            </div>
          </>
        )}
        {localError && <p role="alert">{localError}</p>}
      </details>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
