import { useState, type FormEvent } from 'react';
import type { Layer, TimedEvent } from '../loop/phrase';
import {
  collectNotes,
  noteName,
  type EditorNote,
  type ExpressionDimension,
  type NotePoint,
} from './sequence';

const pageSize = 64;
const pointKey = (p: NotePoint) => p.index + '/' + p.offset;

const dimensions = {
  pitch: { label: 'Pitch bend', min: -96, max: 96, initial: 0, unit: 'semitones' },
  pressure: { label: 'Pressure', min: 0, max: 1, initial: 0, unit: '0–1' },
  slide: { label: 'Slide', min: 0, max: 1, initial: 64 / 127, unit: '0–1' },
};

/** Insert in the note's lifetime, including after its attack or before its release on equal beats. */
export function writeNotePoint(
  layer: Layer,
  note: EditorNote,
  dimension: ExpressionDimension,
  offset: number,
  value: number,
  selected: NotePoint | undefined,
  ramp: boolean,
): Layer {
  const bounds = dimensions[dimension];
  const last = note.soundingUntil - note.start;
  if (
    !Number.isFinite(offset) ||
    offset < 0 ||
    offset > last ||
    !Number.isFinite(value) ||
    value < bounds.min ||
    value > bounds.max
  )
    throw Error('Choose a point time inside this note and a value within the displayed range.');
  const existing =
    note.expression?.filter((p) => p.dimension === dimension && p.index !== selected?.index) ?? [];
  const previous = existing.filter((p) => p.offset < offset).at(-1);
  const start = previous?.offset ?? 0,
    from = previous?.value ?? bounds.initial;
  const points =
    ramp && start < offset ? Math.min(128, Math.max(2, Math.ceil((offset - start) * 32))) : 1;
  const added: TimedEvent[] = [];
  for (let step = 1; step <= points; step++) {
    const fraction = step / points;
    added.push({
      beat: note.start + (step === points ? offset : start + (offset - start) * fraction),
      event: {
        type: 'noteExpression',
        id: note.id,
        source: note.source,
        note: note.pitch,
        dimension,
        value: step === points ? value : from + (value - from) * fraction,
      },
    });
  }
  const replace = new Set(
    existing.filter((p) => Math.abs(p.offset - offset) < 1e-9).map((p) => p.index),
  );
  if (selected) replace.add(selected.index);
  // Stable time sort keeps the attack ahead of points at time zero and points before key-up.
  const events = layer.events.flatMap((row, i) =>
    i === note.on ? [row, ...added] : replace.has(i) ? [] : [row],
  );
  return { ...layer, events: events.sort((a, b) => a.beat - b.beat) };
}

export function NoteExpression({
  layer,
  note,
  locked,
  apply,
  fail,
}: {
  layer: Layer;
  note: EditorNote;
  locked: boolean;
  apply: (layer: Layer) => unknown;
  fail: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="note-expression" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Per-note expression · {noteName(note.pitch)}</summary>
      {open && (
        <ExpressionFields
          key={note.key}
          layer={layer}
          note={note}
          locked={locked}
          apply={apply}
          fail={fail}
        />
      )}
    </details>
  );
}
function ExpressionFields({
  layer,
  note,
  locked,
  apply,
  fail,
}: Parameters<typeof NoteExpression>[0]) {
  const [lane, setLane] = useState<ExpressionDimension>('pitch');
  const [choice, setChoice] = useState('');
  const [ramp, setRamp] = useState(false);
  const [page, setPage] = useState(0);
  const bounds = dimensions[lane],
    points = note.expression.filter((p) => p.dimension === lane);
  const pageCount = Math.max(1, Math.ceil(points.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visible = points.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const selected = choice ? points.find((p) => pointKey(p) === choice) : undefined;
  const duration = note.soundingUntil - note.start;
  const min = lane === 'pitch' ? Math.min(-2, ...points.map((p) => p.value)) : 0;
  const max = lane === 'pitch' ? Math.max(2, ...points.map((p) => p.value)) : 1;
  const x = (beat: number) => (320 * beat) / (duration || 1);
  const y = (value: number) => 55 - (50 * (value - min)) / (max - min);
  const path =
    'M 0 ' +
    y(bounds.initial) +
    ' ' +
    points.map((p) => 'H ' + x(p.offset) + ' V ' + y(p.value)).join(' ') +
    ' H 320';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const offset = Number(data.get('offset')),
      value = Number(data.get('value'));
    try {
      const updated = writeNotePoint(layer, note, lane, offset, value, selected, ramp);
      apply(updated);
      const edited =
        collectNotes(updated)
          .find((n) => n.key === note.key)
          ?.expression.filter((p) => p.dimension === lane) ?? [];
      const index = edited.findIndex((p) => Math.abs(p.offset - offset) < 1e-9);
      if (index >= 0) {
        setChoice(pointKey(edited[index]));
        setPage(Math.floor(index / pageSize));
      }
    } catch (error) {
      fail(error);
    }
  }
  return (
    <div>
      <p>
        Shape just this note. Times start at its attack. For a bend up a whole tone, add a pitch
        point at +2 semitones and choose a ramp.
      </p>
      <label>
        Expression lane{' '}
        <select
          aria-label="Per-note expression lane"
          value={lane}
          onChange={(e) => {
            setLane(e.target.value as ExpressionDimension);
            setPage(0);
            setChoice('');
          }}
        >
          {Object.entries(dimensions).map(([id, item]) => (
            <option key={id} value={id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <svg
        className="note-expression-chart"
        viewBox="0 0 320 60"
        preserveAspectRatio="none"
        role="img"
        aria-label={
          bounds.label +
          ' envelope for ' +
          noteName(note.pitch) +
          ', ' +
          points.length +
          (points.length === 1 ? ' point' : ' points')
        }
      >
        <path
          d={'M 0 ' + y(bounds.initial) + ' H 320'}
          stroke="currentColor"
          opacity=".28"
          strokeDasharray="3 4"
        />
        <path
          d={path}
          fill="none"
          vectorEffect="non-scaling-stroke"
          stroke="var(--lime, #c5f780)"
          strokeWidth="2"
        />
      </svg>
      <label>
        Expression point{' '}
        <select
          aria-label="Selected expression point"
          value={selected ? pointKey(selected) : ''}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">New point</option>
          {visible.map((p) => (
            <option key={p.index} value={pointKey(p)}>
              {Number(p.offset.toFixed(4))} beats · {Number(p.value.toFixed(3))}
            </option>
          ))}
        </select>
      </label>
      {pageCount > 1 && (
        <div className="pe-bar" aria-label="Expression point pages">
          <button
            type="button"
            disabled={currentPage === 0}
            onClick={() => {
              setPage(currentPage - 1);
              setChoice('');
            }}
          >
            Earlier points
          </button>
          <output>
            Page {currentPage + 1} of {pageCount}
          </output>
          <button
            type="button"
            disabled={currentPage + 1 === pageCount}
            onClick={() => {
              setPage(currentPage + 1);
              setChoice('');
            }}
          >
            Later points
          </button>
        </div>
      )}
      <form
        className="pe-fields"
        key={[lane, choice, selected?.value, note.start, note.length].join('/')}
        onSubmit={submit}
      >
        <label>
          Time from attack (beats)
          <input
            name="offset"
            type="number"
            required
            min="0"
            max={duration}
            step="any"
            defaultValue={selected?.offset ?? Math.min(0.5, duration)}
          />
        </label>
        <label>
          {bounds.label} ({bounds.unit})
          <input
            name="value"
            type="number"
            required
            min={bounds.min}
            max={bounds.max}
            step="any"
            defaultValue={selected?.value ?? bounds.initial}
          />
        </label>
        <label>
          <input type="checkbox" checked={ramp} onChange={(e) => setRamp(e.target.checked)} />
          Ramp from previous point
        </label>
        <button disabled={locked} type="submit">
          {selected ? 'Update expression point' : 'Add expression point'}
        </button>
        {selected && (
          <button
            disabled={locked}
            type="button"
            onClick={() => {
              try {
                apply({ ...layer, events: layer.events.filter((_, i) => i !== selected.index) });
                setChoice('');
              } catch (e) {
                fail(e);
              }
            }}
          >
            Delete expression point
          </button>
        )}
      </form>
    </div>
  );
}
