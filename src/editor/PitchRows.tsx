import { useEffect, useMemo, useState } from 'react';
import { bounded, noteName, type EditorNote, type NoteValues } from './sequence';
import {
  ROW_SCALES,
  availablePitchRows,
  inRowScale,
  nearestRowIndex,
  ROWS_PER_PAGE,
  type PitchView,
  type RowScale,
} from './pitchRowLayout';

export function usePitchRows(
  notes: EditorNote[],
  previews: Map<string, NoteValues> | null,
  selected?: EditorNote,
) {
  const [mode, setMode] = useState<PitchView>('chromatic');
  const [root, setRoot] = useState(0),
    [scale, setScale] = useState<RowScale>('Major');
  const [base, setBase] = useState(54),
    [target, setTarget] = useState(60);
  const used = useMemo(() => {
    const pitches = new Set(notes.map((n) => n.pitch));
    if (previews) for (const item of previews.values()) pitches.add(item.pitch);
    return pitches;
  }, [notes, previews]);
  const all = useMemo(() => availablePitchRows(mode, used, root, scale), [mode, used, root, scale]);
  const emptyFold = mode === 'fold' && !used.size;
  const chromatic = mode === 'chromatic' || emptyFold;
  const index = nearestRowIndex(all, target);
  const page = Math.floor(index / ROWS_PER_PAGE),
    pages = Math.ceil(all.length / ROWS_PER_PAGE);
  const first = chromatic ? base : page * ROWS_PER_PAGE;
  const rows = useMemo(() => all.slice(first, first + ROWS_PER_PAGE), [all, first]);
  const outside = useMemo(
    () => new Set(mode === 'scale' ? rows.filter((p) => !inRowScale(p, root, scale)) : []),
    [mode, root, scale, rows],
  );
  useEffect(() => {
    if (selected) {
      setTarget(selected.pitch);
      setBase((b) =>
        selected.pitch < b || selected.pitch >= b + ROWS_PER_PAGE
          ? bounded(selected.pitch - 7, 0, 112)
          : b,
      );
    }
  }, [selected?.key, selected?.pitch]);
  const chosen = rows[nearestRowIndex(rows, target)];
  function shiftPage(direction: number) {
    if (chromatic) {
      setBase(bounded(base + 12 * direction, 0, 112));
    } else {
      const next = bounded(index + ROWS_PER_PAGE * direction, 0, all.length - 1);
      setTarget(all[next]);
    }
  }
  return {
    mode,
    setMode,
    root,
    setRoot,
    scale,
    setScale,
    rows,
    outside,
    chromatic,
    emptyFold,
    chosen,
    setTarget,
    shiftPage,
    canLower: chromatic ? base > 0 : page > 0,
    canRaise: chromatic ? base < 112 : page < pages - 1,
    page,
    pages,
  };
}

export function PitchRowsControls({ layout }: { layout: ReturnType<typeof usePitchRows> }) {
  return (
    <div className="pe-page pe-pitch-rows" role="group" aria-label="Piano roll pitch rows">
      <label>
        Pitch rows
        <select
          aria-label="Pitch rows"
          value={layout.mode}
          onChange={(e) => layout.setMode(e.target.value as PitchView)}
        >
          <option value="chromatic">Chromatic</option>
          <option value="fold">Fold to used notes</option>
          <option value="scale">Scale rows</option>
        </select>
      </label>
      {layout.mode === 'scale' && (
        <>
          <label>
            Root
            <select
              aria-label="Pitch row root"
              value={layout.root}
              onChange={(e) => layout.setRoot(+e.target.value)}
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i}>
                  {noteName(60 + i).slice(0, -1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scale
            <select
              aria-label="Pitch row scale"
              value={layout.scale}
              onChange={(e) => layout.setScale(e.target.value as RowScale)}
            >
              {Object.keys(ROW_SCALES).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </>
      )}
      {layout.mode !== 'chromatic' && (
        <>
          <label>
            Add at pitch
            <select
              aria-label="Add at pitch"
              value={layout.chosen}
              onChange={(e) => layout.setTarget(+e.target.value)}
            >
              {layout.rows.map((p) => (
                <option key={p} value={p}>
                  {noteName(p)} · {p}
                  {layout.outside.has(p) ? ' · outside scale' : ''}
                </option>
              ))}
            </select>
          </label>
          {!layout.chromatic && (
            <output aria-live="polite">
              {layout.pages > 1 &&
                'Pitch page ' + (layout.page + 1) + ' of ' + layout.pages + ' · '}
              {noteName(layout.rows[0])}
              {layout.rows.length > 1 && '–' + noteName(layout.rows[layout.rows.length - 1])}
            </output>
          )}
          {layout.emptyFold && <small>Draw your first note to fold this source.</small>}
          {!!layout.outside.size && <small>* marks a written pitch outside the scale.</small>}
        </>
      )}
    </div>
  );
}
