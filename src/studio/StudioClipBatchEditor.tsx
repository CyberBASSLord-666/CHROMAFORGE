import { useDeferredValue, useMemo, useState } from 'react';
import { noteName } from '../editor/sequence';
import { batchEditNotes, defaultBatchEdit, slotKey, type BatchNoteEdit } from './batchNotes';
import type { StudioState } from './model';
import './clip-batch.css';

interface Props {
  studio: StudioState;
  locked: boolean;
  commit: (studio: StudioState) => void;
}

export function StudioClipBatchEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="clip-batch" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Edit notes across clips</summary>
      {open && <BatchControls {...props} />}
    </details>
  );
}

function BatchControls({ studio, locked, commit }: Props) {
  const [query, setQuery] = useState(''),
    [keys, setKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [edit, setEdit] = useState<BatchNoteEdit>(defaultBatchEdit);
  const [notice, setNotice] = useState('');
  const slots = useMemo(
    () =>
      studio.tracks.flatMap((t) =>
        t.kind !== 'synth'
          ? []
          : studio.scenes.flatMap((s) =>
              t.clips[s.id]?.kind === 'synth'
                ? [{ trackId: t.id, sceneId: s.id, label: t.name + ' · ' + s.name }]
                : [],
            ),
      ),
    [studio.tracks, studio.scenes],
  );
  const visible = slots.filter((s) =>
    s.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const selected = useMemo(() => slots.filter((s) => keys.has(slotKey(s))), [slots, keys]);
  // Keep field and checkbox input responsive on large imported MIDI sessions.
  const request = useMemo(
    () => ({ studio, selected, edit, locked }),
    [studio, selected, edit, locked],
  );
  const deferred = useDeferredValue(request);
  const preview = useMemo(() => {
    const { studio, selected, edit, locked } = deferred;
    if (locked || !selected.length) return { report: undefined, error: '' };
    try {
      return { report: batchEditNotes(studio, selected, edit), error: '' };
    } catch (e) {
      return { report: undefined, error: e instanceof Error ? e.message : String(e) };
    }
  }, [deferred]);
  const report = deferred === request ? preview.report : undefined;
  const updateKeys = (next: Set<string>) => {
    setKeys(next);
    setNotice('');
  };
  function field(
    key: keyof BatchNoteEdit,
    name: string,
    min: number,
    max: number,
    step: number | 'any' = 1,
  ) {
    return (
      <label>
        {name}
        <input
          type="number"
          aria-label={name}
          value={Number.isFinite(edit[key]) ? edit[key] : ''}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            setEdit({ ...edit, [key]: e.target.valueAsNumber });
            setNotice('');
          }}
        />
      </label>
    );
  }
  return (
    <div className="clip-batch-body">
      <p>
        Select melodic Session clips to edit their notes together. Every arrangement placement of a
        selected source uses the edit.
      </p>
      {!slots.length ? (
        <p>Add a synth clip or open a demo with melodic tracks.</p>
      ) : (
        <>
          <label>
            Find clip sources
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="studio-actions">
            <button
              disabled={!visible.length || visible.every((s) => keys.has(slotKey(s)))}
              onClick={() => updateKeys(new Set([...keys, ...visible.map(slotKey)]))}
            >
              Select shown clips
            </button>
            <button disabled={!selected.length} onClick={() => updateKeys(new Set())}>
              Clear clip selection
            </button>
          </div>
          <fieldset className="clip-batch-slots">
            <legend>Clip sources ({selected.length} selected)</legend>
            {visible.map((s) => (
              <label key={slotKey(s)}>
                <input
                  type="checkbox"
                  checked={keys.has(slotKey(s))}
                  onChange={(e) => {
                    const next = new Set(keys);
                    if (e.target.checked) next.add(slotKey(s));
                    else next.delete(slotKey(s));
                    updateKeys(next);
                  }}
                />
                {s.label}
              </label>
            ))}
            {!visible.length && <p>No clip sources match this search.</p>}
          </fieldset>
          <div className="clip-batch-fields">
            {field('semitones', 'Transpose (semitones)', -48, 48)}
            {field('velocityPercent', 'Note velocity (%)', 1, 200, 'any')}
          </div>
          <details>
            <summary>Limit which notes change</summary>
            <div className="clip-batch-fields">
              {field('lowPitch', 'Lowest MIDI pitch', 0, 127)}
              {field('highPitch', 'Highest MIDI pitch', 0, 127)}
              {field('fromBeat', 'Note starts from beat', 0, 32, 'any')}
              {field('toBeat', 'Note starts before beat', 0, 32, 'any')}
            </div>
            <p>
              Count beats from zero in each clip.{' '}
              {Number.isInteger(edit.lowPitch) &&
              Number.isInteger(edit.highPitch) &&
              edit.lowPitch >= 0 &&
              edit.highPitch <= 127
                ? 'Current pitches ' +
                  noteName(edit.lowPitch) +
                  ' through ' +
                  noteName(edit.highPitch) +
                  '.'
                : ''}
            </p>
          </details>
          <p role="status">
            {locked
              ? 'Stop playback and finish recording before editing.'
              : deferred !== request
                ? 'Updating the note preview…'
                : preview.error ||
                  (report
                    ? report.matched +
                      ' matching notes · ' +
                      report.notesChanged +
                      ' will change in ' +
                      report.clipsChanged +
                      ' clips.'
                    : 'Choose at least one clip source.')}
          </p>
          <button
            disabled={locked || !report?.notesChanged}
            onClick={() => {
              if (!report?.notesChanged || locked) return;
              commit(report.studio);
              setNotice(
                'Updated ' +
                  report.notesChanged +
                  ' notes across ' +
                  report.clipsChanged +
                  ' clips. Undo Studio edit restores the whole edit.',
              );
              setEdit({ ...edit, semitones: 0, velocityPercent: 100 });
            }}
          >
            Apply to selected clips
          </button>
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </div>
  );
}
