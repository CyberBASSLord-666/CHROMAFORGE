import { useEffect, useMemo, useState } from 'react';
import { SCALES } from '../composer/pattern';
import { previewTransform, type NoteTransform } from './noteTransforms';
import { type EditorNote, type NoteValues } from './sequence';

const tones = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const names = {
  scale: 'Fit to scale',
  velocity: 'Velocity ramp',
  stretch: 'Stretch time',
  swing: 'Swing eighths',
};
const defaults: Record<NoteTransform['kind'], NoteTransform> = {
  scale: { kind: 'scale', scale: 'Major', root: 0 },
  velocity: { kind: 'velocity', first: 56, last: 112, strength: 100 },
  stretch: { kind: 'stretch', percent: 150 },
  swing: { kind: 'swing', percent: 66.67 },
};
interface Props {
  selected: EditorNote[];
  focusMarked: boolean;
  locked: boolean;
  beats: number;
  toggle: () => void;
  selectRange: (from: number, to: number) => number;
  clear: () => void;
  showPreview: (notes: Map<string, NoteValues> | null) => void;
  commit: (changes: Map<string, NoteValues>) => boolean;
}
function Amount({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
    </label>
  );
}
export function NoteTools(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <section className="pe-tools" aria-label="Selection tools">
      <button className="pe-tools-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        Note tools <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && <ToolsBody {...props} />}
    </section>
  );
}
function ToolsBody({
  selected,
  focusMarked,
  locked,
  beats,
  toggle,
  selectRange,
  clear,
  showPreview,
  commit,
}: Props) {
  const [kind, setKind] = useState<NoteTransform['kind']>('scale'),
    [settings, setSettings] = useState(defaults),
    [from, setFrom] = useState(0),
    [to, setTo] = useState(beats),
    [notice, setNotice] = useState('');
  const op = settings[kind];
  const preview = useMemo(() => {
    try {
      return { changes: previewTransform(selected, op, beats), error: '' };
    } catch (error) {
      return {
        changes: new Map<string, NoteValues>(),
        error: error instanceof Error ? error.message : 'Invalid transform.',
      };
    }
  }, [selected, op, beats]);
  useEffect(() => {
    showPreview(locked ? null : preview.changes);
    return () => showPreview(null);
  }, [preview.changes, locked, showPreview]);
  function set(value: NoteTransform) {
    setSettings((prev) => ({ ...prev, [value.kind]: value }));
    setNotice('');
  }
  const validRange =
    Number.isFinite(from) && Number.isFinite(to) && from >= 0 && from < to && to <= beats;
  const changed = preview.changes.size;
  return (
    <fieldset disabled={locked}>
      <legend>Selection and transformations</legend>
      <div className="pe-tool-row">
        <button
          onClick={() => {
            toggle();
            setNotice('');
          }}
        >
          {focusMarked ? 'Unmark focused note' : 'Mark focused note'}
        </button>
        <button
          onClick={() => {
            clear();
            setNotice('');
          }}
        >
          Clear marks
        </button>
        <Amount
          label="Range start · beats"
          value={from}
          min={0}
          max={beats}
          step={0.25}
          onChange={setFrom}
        />
        <Amount
          label="Range end · beats"
          value={to}
          min={0}
          max={beats}
          step={0.25}
          onChange={setTo}
        />
        <button
          disabled={!validRange}
          title="Select note starts from the first beat up to the end beat"
          onClick={() => {
            selectRange(from, to);
            setNotice('');
          }}
        >
          Select beat range
        </button>
      </div>
      <p>
        Shift-click notes to mark a group. The beat range includes note starts before its end.
        Expression lanes keep their recorded positions.
      </p>
      <div className="pe-tool-row">
        <label>
          Operation
          <select
            aria-label="Note operation"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              setNotice('');
            }}
          >
            {Object.entries(names).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {op.kind === 'scale' && (
          <>
            <label>
              Root
              <select
                aria-label="Scale root"
                value={op.root}
                onChange={(e) => set({ ...op, root: +e.target.value })}
              >
                {tones.map((t, i) => (
                  <option key={t} value={i}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Scale
              <select
                aria-label="Target scale"
                value={op.scale}
                onChange={(e) => set({ ...op, scale: e.target.value as keyof typeof SCALES })}
              >
                {Object.keys(SCALES).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {op.kind === 'velocity' && (
          <>
            <Amount
              label="Opening velocity"
              value={op.first}
              min={1}
              max={127}
              onChange={(n) => set({ ...op, first: n })}
            />
            <Amount
              label="Closing velocity"
              value={op.last}
              min={1}
              max={127}
              onChange={(n) => set({ ...op, last: n })}
            />
            <Amount
              label="Ramp strength %"
              value={op.strength}
              min={0}
              max={100}
              onChange={(n) => set({ ...op, strength: n })}
            />
          </>
        )}
        {op.kind === 'stretch' && (
          <Amount
            label="Time scale %"
            value={op.percent}
            min={25}
            max={400}
            step={0.1}
            onChange={(n) => set({ ...op, percent: n })}
          />
        )}
        {op.kind === 'swing' && (
          <Amount
            label="Swing amount %"
            value={op.percent}
            min={0}
            max={100}
            step={0.01}
            onChange={(n) => set({ ...op, percent: n })}
          />
        )}
        <button
          disabled={!changed || !!preview.error}
          onClick={() => {
            if (commit(preview.changes))
              setNotice(
                names[kind] + ' applied to ' + changed + ' ' + (changed === 1 ? 'note.' : 'notes.'),
              );
          }}
        >
          Apply transform
        </button>
      </div>
      <p>
        {kind === 'velocity'
          ? 'Ramp follows note start times. Notes in a chord share a target velocity.'
          : kind === 'stretch'
            ? 'The earliest selected attack anchors the stretch. Starts and lengths scale together.'
            : kind === 'swing'
              ? '0% is straight. 66.67% gives triplet swing. Starts and releases move together between fixed quarter-note beats.'
              : 'Pitches move to the nearest scale tone. Equidistant tones resolve downward.'}
      </p>
      {changed > 0 && (
        <p>
          Dashed outlines preview the edit on the roll. The line inside each outline shows its
          velocity.
        </p>
      )}
      <output aria-live="polite">
        {preview.error ||
          [notice, selected.length + ' selected', changed + ' would change']
            .filter(Boolean)
            .join(' · ')}
      </output>
    </fieldset>
  );
}
