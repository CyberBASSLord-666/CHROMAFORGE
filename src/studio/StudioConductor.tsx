import { TempoRampField } from '../ui/TempoRampField';
import { useLayoutEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { Plus, Timer, Trash2 } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import {
  CONDUCTOR_LIMITS,
  arrangementEndBeat,
  studioBarBeat,
  studioMeterMap,
  studioTempoMap,
  type MeterMarker,
  type StudioConductor as Conductor,
  type TempoMarker,
} from './conductor';
import type { StudioState } from './model';
import './studio-conductor.css';

const pageSize = 6;
const tidy = (n: number) => String(Number(n.toFixed(3)));
export function songPositionText(studio: Pick<StudioState, 'conductor'>, position: number) {
  const { bar, beat } = studioBarBeat(studio, position);
  return 'Bar ' + bar + ' · beat ' + tidy(beat);
}

interface Props {
  studio: StudioState;
  projectBpm: number;
  playing: boolean;
  stop: () => void;
  onChange: (value: StudioState) => void;
}
export function StudioConductor({ studio, projectBpm, playing, stop, onChange }: Props) {
  const [kind, setKind] = useState<'tempo' | 'meter'>('tempo');
  const [selection, select] = useState<number | 'new' | null>(null);
  const [page, setPage] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [message, announce] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<'form' | 'marker' | 'new' | null>(null);
  const [focusRequest, advanceFocus] = useReducer((request: number) => request + 1, 0);
  function focusAfterCommit(target: 'form' | 'marker' | 'new') {
    focusTarget.current = target;
    advanceFocus();
  }
  useLayoutEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === 'form') {
      formRef.current?.querySelector<HTMLInputElement>('input:not([readonly])')?.focus();
    } else if (target === 'marker') {
      listRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    } else if (target === 'new') {
      newButton.current?.focus();
    }
  }, [focusRequest]);
  const tempo = studioTempoMap(studio, projectBpm),
    meter = studioMeterMap(studio);
  const markers = kind === 'tempo' ? tempo : meter;
  const map = studio.conductor ?? { tempo: [], meter: [] };
  const pages = Math.ceil(markers.length / pageSize),
    currentPage = Math.min(page, pages - 1);
  const active = markers.find((m) => m.beat === selection);
  const last = markers[markers.length - 1];
  const lastMeter = studioBarBeat(studio, last.beat);
  const nextBeat = Math.min(
    CONDUCTOR_LIMITS.beat,
    last.beat + (lastMeter.numerator * 4) / lastMeter.denominator,
  );
  const seed = active ?? last;
  const hasMap = map.tempo.length > 0 || map.meter.length > 0;
  const fromProject = !map[kind].length;
  function commit(value: Conductor, notice: string) {
    if (playing) return;
    const { conductor: _prev, ...base } = studio;
    onChange(
      value.tempo.length ||
        value.meter.length ||
        value.endBeat !== undefined ||
        value.sourcePpq !== undefined
        ? { ...base, conductor: value }
        : base,
    );
    announce(notice);
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (playing) return;
    const form = new FormData(e.currentTarget);
    const beat = Number(form.get('position'));
    if (markers.some((m) => m.beat === beat && m.beat !== active?.beat)) {
      announce('A ' + kind + ' marker already starts at that position. Select it to edit.');
      return;
    }
    const position = active?.beat === 0 ? 0 : beat;
    const compare = (a: { beat: number }, b: { beat: number }) => a.beat - b.beat;
    let revised: Conductor;
    if (kind === 'tempo') {
      const end = String(form.get('rampTo') ?? '').trim();
      if (end && !tempo.some((p) => p.beat > position && p.beat !== active?.beat)) {
        announce('Add a later tempo marker first, then set the ramp end BPM at its start.');
        return;
      }
      const added = {
        beat: position,
        bpm: Number(form.get('bpm')),
        ...(end ? { rampTo: Number(end) } : {}),
      };
      revised = {
        ...map,
        tempo: [...tempo.filter((m) => m.beat !== active?.beat), added].sort(compare),
      };
    } else {
      const added: MeterMarker = {
        ...(active as MeterMarker | undefined),
        beat: position,
        numerator: Number(form.get('numerator')),
        denominator: Number(form.get('denominator')),
      };
      revised = {
        ...map,
        meter: [...meter.filter((m) => m.beat !== active?.beat), added].sort(compare),
      };
    }
    if (revised.tempo.at(-1)?.rampTo !== undefined) {
      announce('Keep an ending marker after every tempo ramp, or clear the ramp end BPM first.');
      return;
    }
    if (JSON.stringify(revised[kind]) === JSON.stringify(map[kind])) {
      announce('This marker already has those values.');
      return;
    }
    commit(
      revised,
      'Saved ' + kind + ' marker at ' + songPositionText({ conductor: revised }, position) + '.',
    );
    select(position);
    setPage(Math.floor(revised[kind].findIndex((m) => m.beat === position) / pageSize));
    focusAfterCommit('marker');
    reportLearnAction(kind === 'tempo' ? 'studio-tempo-edited' : 'studio-meter-edited');
  }
  function pick(value: number | 'new') {
    select(value);
    if (!playing) focusAfterCommit('form');
    setResetting(false);
    announce('');
  }
  function remove() {
    if (!active || !map[kind].length || (active.beat === 0 && map[kind].length > 1) || playing)
      return;
    commit(
      kind === 'tempo'
        ? {
            ...map,
            tempo: tempo
              .filter((m) => m.beat !== active.beat)
              .map((p, i, a) =>
                i === a.length - 1 && p.rampTo !== undefined ? { beat: p.beat, bpm: p.bpm } : p,
              ),
          }
        : { ...map, meter: map.meter.filter((m) => m.beat !== active.beat) },
      'Removed ' + kind + ' marker. Studio Undo can restore it.',
    );
    select(null);
    focusAfterCommit('new');
  }
  return (
    <section className="studio-conductor" aria-label="Studio conductor">
      <header>
        <div>
          <h3>
            <Timer size={18} aria-hidden="true" />
            Conductor
          </h3>
          <p>Set the pace and bar lengths of your arrangement.</p>
        </div>
        <div className="conductor-opening" aria-label="Opening tempo and meter">
          <strong>
            {tidy(tempo[0].bpm)} <small>BPM</small>
          </strong>
          <strong>
            {meter[0].numerator}/{meter[0].denominator}
          </strong>
        </div>
      </header>
      <div className="conductor-controls">
        <div className="conductor-switch" role="group" aria-label="Marker type">
          {(['tempo', 'meter'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={kind === value}
              onClick={() => {
                setKind(value);
                setPage(0);
                select(null);
                announce('');
                setResetting(false);
              }}
            >
              {value === 'tempo' ? 'Tempo markers' : 'Meter markers'}
            </button>
          ))}
        </div>
        <button
          type="button"
          ref={newButton}
          disabled={playing || markers.length >= CONDUCTOR_LIMITS.markers}
          onClick={() => pick('new')}
        >
          <Plus size={14} aria-hidden="true" />
          New {kind} marker
        </button>
      </div>
      <ol
        ref={listRef}
        className="conductor-markers"
        aria-label={kind === 'tempo' ? 'Tempo marker positions' : 'Meter marker positions'}
      >
        {markers.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((marker) => (
          <li key={marker.beat}>
            <button
              type="button"
              aria-pressed={selection === marker.beat}
              onClick={() => pick(marker.beat)}
            >
              <strong>{songPositionText(studio, marker.beat)}</strong>
              <span>
                {'bpm' in marker
                  ? tidy(marker.bpm) +
                    (marker.rampTo === undefined ? ' BPM' : ' to ' + tidy(marker.rampTo) + ' BPM')
                  : marker.numerator + '/' + marker.denominator}
              </span>
              <small>
                {fromProject
                  ? kind === 'tempo'
                    ? 'Project tempo'
                    : 'Default meter'
                  : 'Quarter ' + tidy(marker.beat)}
              </small>
            </button>
          </li>
        ))}
      </ol>
      {pages > 1 && (
        <div className="conductor-pages">
          <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
            Previous markers
          </button>
          <span>
            {currentPage + 1} / {pages}
          </span>
          <button
            type="button"
            disabled={currentPage + 1 === pages}
            onClick={() => setPage(currentPage + 1)}
          >
            Next markers
          </button>
        </div>
      )}
      {playing && (
        <p className="conductor-paused">
          Stop Studio to edit timing.{' '}
          <button
            type="button"
            onClick={() => {
              stop();
              focusAfterCommit('new');
            }}
          >
            Stop to edit conductor
          </button>
        </p>
      )}
      {(active || selection === 'new') && (
        <form ref={formRef} key={[kind, selection, JSON.stringify(seed)].join('/')} onSubmit={save}>
          <fieldset disabled={playing}>
            <legend>
              {selection === 'new' ? 'New' : 'Edit'} {kind} marker
            </legend>
            <div className="conductor-fields">
              <label>
                Quarter-note position
                <input
                  type="number"
                  name="position"
                  min={0}
                  max={CONDUCTOR_LIMITS.beat}
                  step="any"
                  required
                  defaultValue={active?.beat ?? nextBeat}
                  readOnly={active?.beat === 0}
                  aria-describedby="conductor-origin"
                />
              </label>
              {kind === 'tempo' ? (
                <>
                  <label>
                    Tempo (BPM)
                    <input
                      name="bpm"
                      type="number"
                      min={CONDUCTOR_LIMITS.minBpm}
                      max={CONDUCTOR_LIMITS.maxBpm}
                      required
                      step="any"
                      defaultValue={(seed as TempoMarker).bpm}
                    />
                  </label>
                  <TempoRampField
                    initial={(active as TempoMarker | undefined)?.rampTo}
                    min={CONDUCTOR_LIMITS.minBpm}
                    max={CONDUCTOR_LIMITS.maxBpm}
                  />
                </>
              ) : (
                <>
                  <label>
                    Beats per bar
                    <input
                      type="number"
                      name="numerator"
                      min={1}
                      max={CONDUCTOR_LIMITS.numerator}
                      required
                      step={1}
                      defaultValue={(seed as MeterMarker).numerator}
                    />
                  </label>
                  <label>
                    Beat unit
                    <select name="denominator" defaultValue={(seed as MeterMarker).denominator}>
                      {[1, 2, 4, 8, 16, 32, 64, 128].map((d) => (
                        <option key={d} value={d}>
                          1/{d}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
            <p id="conductor-origin">
              Position 0 starts the song. Four quarter notes equal one bar in 4/4.
            </p>
            <div className="conductor-actions">
              <button type="submit" className="conductor-save">
                {active ? 'Apply' : 'Add'} {kind} marker
              </button>
              {active && !fromProject && (
                <button
                  type="button"
                  disabled={active.beat === 0 && map[kind].length > 1}
                  title={
                    active.beat === 0 && map[kind].length > 1
                      ? 'The first marker anchors the later changes.'
                      : 'Remove this marker'
                  }
                  onClick={remove}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Remove {kind} marker
                </button>
              )}
            </div>
          </fieldset>
        </form>
      )}
      {selection === 'new' && nextBeat >= arrangementEndBeat(studio) && (
        <p>Markers take effect when the arrangement reaches their position.</p>
      )}
      {hasMap && !playing && (
        <div className="conductor-reset">
          {resetting ? (
            <>
              <p>Return to the project tempo and 4/4 meter for the full song?</p>
              <button
                type="button"
                onClick={() => {
                  commit(
                    { ...map, tempo: [], meter: [] },
                    'Restored project tempo and 4/4 meter. Studio Undo can restore the markers.',
                  );
                  setResetting(false);
                  select(null);
                  setPage(0);
                  focusAfterCommit('new');
                }}
              >
                Confirm reset
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetting(false);
                  focusAfterCommit('new');
                }}
              >
                Keep markers
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setResetting(true)}>
              Reset conductor
            </button>
          )}
        </div>
      )}
      <p role="status" className="conductor-status">
        {message}
      </p>
    </section>
  );
}
