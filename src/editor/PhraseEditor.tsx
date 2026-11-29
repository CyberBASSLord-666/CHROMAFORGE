import { NoteExpression } from './NoteExpression';
import {NoteVariationPanel} from './NoteVariationPanel';
import type { Groove } from '../loop/groove';
import type { SynthEngine } from '../audio';
import type { Patch } from '../model/types';
import { GroovePanel } from './GroovePanel';
import { memo, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  PencilLine,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react';
import { newId } from '../model/types';
import { PhraseLooper } from '../loop/PhraseLooper';
import type { Layer } from '../loop/phrase';
import { reportLearnAction } from '../learn/model';
import { NoteTools } from './NoteTools';
import { keysAfterEdit } from './noteTransforms';
import { EditGrid } from './EditGrid';
import { PitchRowsControls, usePitchRows } from './PitchRows';
import {
  bounded,
  changePoint,
  collectNotes,
  createNote,
  deleteNote,
  LANE_LABELS,
  pointsFor,
  replaceLayer,
  snapped,
  updateNotes,
  type EditorNote,
  type Lane,
  type NoteValues,
  type Point,
} from './sequence';
import './editor.css';

type Props = {
  looper: PhraseLooper;
  notify: (message: string) => void;
  grooves?: Groove[];
  onGroovesChange?: (values: Groove[]) => void;
  audio?: SynthEngine;
  patch?: Patch;
};
const display = (v: number) => Number(v.toFixed(6));
const newLayer = (): Layer => ({ id: 'layer-' + newId(), events: [] });
function Exact({
  label,
  name,
  value,
  min,
  max,
  step = 'any',
}: {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number | 'any';
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={display(value)}
        required
      />
    </label>
  );
}
function field(data: FormData, key: string, current: number) {
  const num = Number(data.get(key));
  return num === display(current) ? current : num;
}

export const PhraseEditor = memo(function PhraseEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="phrase-editor" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <PencilLine size={17} />
        <strong>Phrase editor</strong>
        <span>Piano roll / automation</span>
        <ChevronDown size={15} />
      </summary>
      {open && <EditorBody {...props} />}
    </details>
  );
});

function EditorBody({ looper, notify, grooves, onGroovesChange, audio, patch }: Props) {
  const state = useSyncExternalStore(looper.subscribe, looper.getSnapshot),
    { phrase } = state;
  const beats = phrase.bars * 4,
    locked = state.mode !== 'stopped';
  const [blank, setBlank] = useState<Layer>(newLayer),
    [layerId, setLayerId] = useState('');
  const [sourceId, setSource] = useState(''),
    [mode, setMode] = useState<'notes' | 'automation'>('notes');
  const [noteKey, setNoteKey] = useState(''),
    [pointHint, setPointHint] = useState<Point | null>(null);
  const [grid, setGrid] = useState(0.25),
    [tail, setTail] = useState(false);
  const [pageBars,setPageBars]=useState(0),[pageIndex,setPageIndex]=useState(0);
  const totalBeats=beats*(tail?2:1);
  const viewSpan=pageBars?Math.min(pageBars*4,totalBeats):totalBeats;
  const pageCount=Math.ceil(totalBeats/viewSpan);
  const currentPage=Math.min(pageIndex,pageCount-1);
  const viewStart=currentPage*viewSpan;
  const [groovePreview, setGroovePreview] = useState<Map<string, NoteValues> | null>(null);
  const [previewNotes, setPreviewNotes] = useState<Map<string, NoteValues> | null>(null);
  const [marks, setMarks] = useState<Set<string>>(() => new Set());
  const [scope, setScope] = useState('selected'),
    [lane, setLane] = useState<Lane>('heat'),
    [polyPitch, setPoly] = useState(60);
  const layer =
    layerId === 'new'
      ? blank
      : (phrase.layers.find((l) => l.id === layerId) ?? phrase.layers[0] ?? blank);
  const sources = useMemo(() => {
    const found = [...new Set(layer.events.map((i) => i.event.source))];
    if (!found.includes('keys')) found.push('keys');
    return found;
  }, [layer]);
  const source = sources.includes(sourceId) ? sourceId : sources[0];
  const notes = useMemo(
    () => collectNotes(layer).filter((n) => n.source === source),
    [layer, source],
  );
  const points = useMemo(
    () => pointsFor(layer, lane, source, polyPitch),
    [layer, lane, source, polyPitch],
  );
  const n = notes.find((note) => note.key === noteKey) ?? notes[0];
  const pitchRows = usePitchRows(notes, groovePreview ?? previewNotes, n);
  const selection = useMemo(
    () =>
      scope === 'source'
        ? notes
        : scope === 'marked'
          ? notes.filter((note) => marks.has(note.key))
          : n
            ? [n]
            : [],
    [scope, notes, marks, n],
  );
  const drawnMarks = useMemo(() => new Set(selection.map((note) => note.key)), [selection]);
  function toggleMark(note: EditorNote, includeFocused = false) {
    const next = scope === 'marked' ? new Set(marks) : new Set<string>();
    if (scope === 'selected' && includeFocused && n) next.add(n.key);
    if (next.has(note.key)) next.delete(note.key);
    else next.add(note.key);
    setMarks(next);
    setScope('marked');
  }
  function applySelection(changes: Map<string, NoteValues>, targets = selection) {
    let changed = false;
    change(() => {
      const updated = updateNotes(layer, targets, (n) => changes.get(n.key) ?? n, beats);
      if (!apply(updated)) return;
      const positions = new Set(selection.map((n) => n.on));
      if (n) positions.add(n.on);
      const remapped = keysAfterEdit(updated, positions);
      if (scope === 'marked') setMarks(new Set(selection.map((n) => remapped.get(n.on)!)));
      if (n) setNoteKey(remapped.get(n.on)!);
      changed = true;
      reportLearnAction('roll-note-edited');
    });
    return changed;
  }
  const point =
    points.find(
      (p) =>
        p.index === pointHint?.index && p.beat === pointHint.beat && p.value === pointHint.value,
    ) ??
    points.find((p) => p.beat === pointHint?.beat && p.value === pointHint.value) ??
    points[0];
  function change(fn: () => void) {
    try {
      fn();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not edit phrase.');
    }
  }
  function apply(layerNext: Layer) {
    if (layerNext === layer) return false;
    looper.editLayers(phrase.layers, replaceLayer(phrase, layerNext));
    setLayerId(layerNext.id);
    if (layerNext.id === blank.id) setBlank(newLayer());
    return true;
  }
  function add(beat: number, pitch: number, values?: NoteValues) {
    change(() => {
      const item = createNote(
        layer,
        values ?? { start: beat, pitch, length: grid || 0.5, velocity: 96 / 127 },
        beats,
        source,
      );
      apply(item.layer);
      setNoteKey(item.key);
      reportLearnAction('roll-note-added');
    });
  }
  function edit(selected: EditorNote, values: NoteValues) {
    change(() => {
      const updated = updateNotes(layer, [selected], () => values, beats);
      if (apply(updated)) reportLearnAction('roll-note-edited');
      const on = updated.events[selected.on].event;
      setNoteKey(
        on.type === 'noteOn' && on.id !== selected.id
          ? JSON.stringify([on.source, on.id]) + '/0'
          : selected.key,
      );
    });
  }
  function remove() {
    if (!n) return;
    change(() => {
      apply(deleteNote(layer, n));
      setNoteKey('');
    });
  }
  function batch(op: 'quantize' | 'up' | 'down') {
    if (!n) return;
    change(() => {
      const changes = new Map<string, NoteValues>();
      for (const old of selection) {
        changes.set(
          old.key,
          op === 'quantize'
            ? {
                ...old,
                start: bounded(
                  snapped(old.start, grid),
                  0,
                  Math.min(beats - grid, 2 * beats - old.length),
                ),
              }
            : { ...old, pitch: old.pitch + (op === 'up' ? 1 : -1) },
        );
      }
      applySelection(changes);
    });
  }
  function saveNote(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!n) return;
    const data = new FormData(e.currentTarget);
    const rawVelocity = Number(data.get('velocity'));
    edit(n, {
      start: field(data, 'start', n.start),
      length: field(data, 'length', n.length),
      pitch: Number(data.get('pitch')),
      velocity: rawVelocity === Math.round(n.velocity * 127) ? n.velocity : rawVelocity / 127,
    });
  }
  function setPoint(selected: Point | null, values: { beat: number; value: number } | null) {
    change(() => {
      const updated = changePoint(layer, lane, source, polyPitch, beats, selected?.index ?? null, values);
      if (apply(updated) && values) reportLearnAction('automation-edited');
      setPointHint(values ? { ...values, index: selected?.index ?? -1 } : null);
      if (values && values.beat > beats) setTail(true);
    });
  }
  function savePoint(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!point) return;
    const data = new FormData(e.currentTarget);
    setPoint(point, {
      beat: field(data, 'beat', point.beat),
      value: field(data, 'value', point.value),
    });
  }
  const index = mode === 'notes' ? notes.indexOf(n) : points.indexOf(point),
    count = mode === 'notes' ? notes.length : points.length;
  function choose(i: number) {
    if (mode === 'notes') {setNoteKey(notes[i].key);if(pageBars)setPageIndex(Math.floor(notes[i].start/(pageBars*4)));}
    else {
      setPointHint(points[i]);
      if(pageBars)setPageIndex(Math.floor(points[i].beat/(pageBars*4)));
      if (points[i].beat > beats) setTail(true);
    }
  }
  const mappedValue = lane === 'bend' ? -1 : 0;
  return (
    <div
      className="pe-body"
      onKeyDown={(e) => {
        if (locked || (e.target instanceof HTMLElement && e.target.matches('input,select'))) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          e.stopPropagation();
          change(() => (e.shiftKey ? looper.redoEdit() : looper.undoEdit()));
        }
      }}
    >
      <div className="pe-bar">
        <div className="pe-tabs" role="group" aria-label="Editor view">
          {(['notes', 'automation'] as const).map((v) => (
            <button
              key={v}
              className={v === mode ? 'selected' : ''}
              aria-pressed={v === mode}
              onClick={() => setMode(v)}
            >
              {v === 'notes' ? 'Notes' : 'Automation'}
            </button>
          ))}
        </div>
        <label>
          Layer
          <select
            aria-label="Editor layer"
            value={layer === blank ? 'new' : layer.id}
            onChange={(e) => {
              setLayerId(e.target.value);
              setSource('');
              setMarks(new Set());
              setScope('selected');
              setNoteKey('');
              setPointHint(null);
            }}
          >
            {phrase.layers.map((l, i) => (
              <option key={l.id} value={l.id}>
                Layer {i + 1}
              </option>
            ))}
            <option value="new">New layer</option>
          </select>
        </label>
        <label>
          Source
          <select
            aria-label="Editor source"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setMarks(new Set());
              setScope('selected');
              setNoteKey('');
              setPointHint(null);
            }}
          >
            {sources.map((s) => (
              <option key={s} value={s}>
                {s === 'keys' ? 'Performance keys' : s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Snap
          <select aria-label="Editor snap" value={grid} onChange={(e) => setGrid(+e.target.value)}>
            <option value={0}>Free</option>
            <option value={1}>1/4</option>
            <option value={0.5}>1/8</option>
            <option value={0.25}>1/16</option>
            <option value={0.125}>1/32</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={tail} onChange={(e) => setTail(e.target.checked)} />
          Release tail
        </label>
        <div className="pe-history">
          <button
            aria-label="Undo phrase edit"
            title="Undo phrase edit"
            disabled={locked || !looper.canUndoEdit}
            onClick={() => change(() => looper.undoEdit())}
          >
            <Undo2 size={15} />
          </button>
          <button
            aria-label="Redo phrase edit"
            title="Redo phrase edit"
            disabled={locked || !looper.canRedoEdit}
            onClick={() => change(() => looper.redoEdit())}
          >
            <Redo2 size={15} />
          </button>
        </div>
      </div>
      {locked && (
        <div className="pe-lock" role="status">
          Transport {state.mode}.<button onClick={() => looper.stop()}>Stop to edit</button>
        </div>
      )}
      {mode === 'automation' && (
        <div className="pe-lanes">
          <label>
            Lane
            <select
              aria-label="Automation lane"
              value={lane}
              onChange={(e) => {
                setLane(e.target.value as Lane);
                setPointHint(null);
              }}
            >
              {Object.entries(LANE_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {lane === 'poly' && (
            <label>
              MIDI note
              <input
                type="number"
                aria-label="Key pressure note"
                value={polyPitch}
                min="0"
                max="127"
                onChange={(e) => setPoly(bounded(Math.round(+e.target.value), 0, 127))}
              />
            </label>
          )}
          <small>
            {lane === 'sustain'
              ? '0 releases the pedal. 1 holds it. A final release is added when needed.'
              : lane === 'bend'
                ? 'Range −1 to +1, centered at 0.'
                : 'Range 0 to 1.'}
          </small>
        </div>
      )}
      <div className="pe-page" role="group" aria-label="Piano roll time window">
        <label>
          Time window
          <select
            aria-label="Piano roll time window"
            value={pageBars}
            onChange={(e) => {
              const next = Number(e.target.value);
              setPageBars(next);
              setPageIndex(
                next
                  ? Math.floor(
                      (mode === 'notes' ? (n?.start ?? 0) : (point?.beat ?? 0)) / (next * 4),
                    )
                  : 0,
              );
            }}
          >
            <option value={0}>Fit phrase</option>
            <option value={1}>1 bar</option>
            {(totalBeats > 4 || pageBars === 2) && <option value={2}>2 bars</option>}
            {(totalBeats > 8 || pageBars === 4) && <option value={4}>4 bars</option>}
          </select>
        </label>
        <button
          aria-label="Previous piano roll page"
          disabled={!currentPage}
          onClick={() => setPageIndex(currentPage - 1)}
        >
          ‹
        </button>
        <output aria-live="polite">{'Beats ' + viewStart + '–' + (viewStart + viewSpan)}</output>
        <button
          aria-label="Next piano roll page"
          disabled={currentPage + 1 >= pageCount}
          onClick={() => setPageIndex(currentPage + 1)}
        >
          ›
        </button>
      </div>
      {mode === 'notes' && <PitchRowsControls layout={pitchRows} />}
      <EditGrid
        beats={beats}
        tail={tail}
        viewStart={viewStart}
        viewSpan={viewSpan}
        pitchRows={pitchRows.rows}
        outsideScale={pitchRows.outside}
        chromaticRows={pitchRows.chromatic}
        grid={grid}
        disabled={locked}
        notes={notes}
        points={points}
        mode={mode}
        bipolar={lane === 'bend'}
        pedal={lane === 'sustain'}
        noteKey={n?.key ?? ''}
        pointIndex={point?.index ?? -1}
        marked={drawnMarks}
        previewNotes={groovePreview ?? previewNotes}
        selectNote={(note, additive) => {
          if (additive) toggleMark(note, true);
          setNoteKey(note.key);
        }}
        selectPoint={setPointHint}
        changeNote={edit}
        addNote={add}
        changePoint={setPoint}
      />
      <div className="pe-info">
        <span>
          {mode === 'notes'
            ? 'Click to add. Drag a note to move it, or its right edge to resize.'
            : 'Click to add a point. Drag a point to change its time and value.'}
        </span>
        {mode === 'notes' && (
          <div>
            <button
              disabled={!pitchRows.canLower}
              aria-label="Lower piano roll range"
              onClick={() => pitchRows.shiftPage(-1)}
            >
              {pitchRows.chromatic ? '−8va' : 'Lower rows'}
            </button>
            <button
              disabled={!pitchRows.canRaise}
              aria-label="Raise piano roll range"
              onClick={() => pitchRows.shiftPage(1)}
            >
              {pitchRows.chromatic ? '+8va' : 'Higher rows'}
            </button>
          </div>
        )}
      </div>
      <div className="pe-bar pe-select">
        <button
          disabled={index <= 0}
          aria-label={'Previous ' + (mode === 'notes' ? 'note' : 'point')}
          onClick={() => choose(index - 1)}
        >
          <ChevronLeft size={15} />
        </button>
        <output>
          {count
            ? (mode === 'notes' ? 'Note ' : 'Point ') + (index + 1) + ' / ' + count
            : mode === 'notes'
              ? 'No notes'
              : 'No points'}
        </output>
        <button
          disabled={index < 0 || index >= count - 1}
          aria-label={'Next ' + (mode === 'notes' ? 'note' : 'point')}
          onClick={() => choose(index + 1)}
        >
          <ChevronRight size={15} />
        </button>
        {mode === 'notes' ? (
          <>
            <button
              disabled={locked}
              onClick={() => add(
                n ? (n.start + n.length) % beats : 0,
                pitchRows.mode === 'chromatic' ? (n?.pitch ?? 60) : pitchRows.chosen,
              )}
            >
              <Plus size={14} />
              Add note
            </button>
            <button
              disabled={locked || !n}
              onClick={() => {
                if (n)
                  add(0, 0, {
                    ...n,
                    start: Math.min((n.start + n.length) % beats, 2 * beats - n.length),
                  });
              }}
            >
              <Copy size={14} />
              Duplicate note
            </button>
            <button disabled={locked || !n} onClick={remove}>
              <Trash2 size={14} />
              Delete note
            </button>
          </>
        ) : (
          <>
            <button
              disabled={locked}
              onClick={() =>
                setPoint(null, {
                  beat: point ? Math.min(2 * beats, point.beat + (grid || 0.25)) : 0,
                  value: point?.value ?? (lane === 'bend' ? 0 : lane === 'sustain' ? 1 : 0.5),
                })
              }
            >
              <Plus size={14} />
              Add point
            </button>
            <button disabled={locked || !point} onClick={() => setPoint(point, null)}>
              <Trash2 size={14} />
              Delete point
            </button>
          </>
        )}
      </div>
      {mode === 'notes' && n && (
        <>
          <form
            key={JSON.stringify([n.key, n.start, n.pitch, n.length, n.velocity])}
            onSubmit={saveNote}
            className="pe-fields"
          >
            <Exact label="Pitch · MIDI" name="pitch" value={n.pitch} min={0} max={127} step={1} />
            <Exact label="Start · beats" name="start" value={n.start} min={0} max={beats - 1e-7} />
            <Exact
              label="Length · beats"
              name="length"
              value={n.length}
              min={0.000001}
              max={2 * beats}
            />
            <Exact
              label="Velocity · MIDI"
              name="velocity"
              value={Math.round(n.velocity * 127)}
              min={0}
              max={127}
              step={1}
            />
            <button type="submit" disabled={locked}>
              Apply note
            </button>
          </form>
          <div className="pe-bar pe-transform">
            <label>
              Transform
              <select
                aria-label="Transform scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="selected">Selected note</option>
                <option value="marked">Marked notes</option>
                <option value="source">All source notes</option>
              </select>
            </label>
            <button
              disabled={locked || !selection.length || grid === 0}
              onClick={() => batch('quantize')}
            >
              Quantize to grid
            </button>
            <button
              disabled={locked || !selection.length}
              onClick={() => batch('down')}
              aria-label="Transpose down one semitone"
            >
              −1 semitone
            </button>
            <button
              disabled={locked || !selection.length}
              onClick={() => batch('up')}
              aria-label="Transpose up one semitone"
            >
              +1 semitone
            </button>
          </div>
          <NoteTools
            selected={selection}
            showPreview={setPreviewNotes}
            focusMarked={scope === 'marked' && marks.has(n.key)}
            locked={locked}
            beats={beats}
            toggle={() => toggleMark(n)}
            clear={() => {
              setMarks(new Set());
              setScope('marked');
            }}
            selectRange={(from, to) => {
              const found = notes.filter((n) => n.start >= from && n.start < to);
              setMarks(new Set(found.map((n) => n.key)));
              setScope('marked');
              return found.length;
            }}
            commit={applySelection}
          />
        </>
      )}
      {mode === 'notes' && n && <NoteExpression layer={layer} note={n} locked={locked} apply={apply}
        fail={(e) => notify(e instanceof Error ? e.message : 'Could not edit expression.')}/>}
      {mode==='notes' && n && <NoteVariationPanel layer={layer} selection={selection} locked={locked} apply={apply}/>}
      {mode === 'notes' && onGroovesChange && (
        <GroovePanel
          pool={grooves ?? []}
          change={onGroovesChange}
          notes={notes}
          selected={selection}
          beats={beats}
          bpm={phrase.bpm}
          locked={locked}
          audio={audio}
          patch={patch}
          show={setGroovePreview}
          commit={applySelection}
        />
      )}
      {mode === 'automation' && point && (
        <form
          key={JSON.stringify([lane, source, point.index, point.beat, point.value])}
          onSubmit={savePoint}
          className="pe-fields"
        >
          <Exact
            label="Point time · beats"
            name="beat"
            value={point.beat}
            min={0}
            max={beats * 2}
          />
          <Exact
            label="Point value"
            name="value"
            value={point.value}
            min={mappedValue}
            max={1}
            step={lane === 'sustain' ? 1 : 'any'}
          />
          <button type="submit" disabled={locked}>
            Apply point
          </button>
        </form>
      )}
    </div>
  );
}
