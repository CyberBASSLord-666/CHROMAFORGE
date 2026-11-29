import { NoteExpression } from '../editor/NoteExpression';
import { useMemo, useState, type FormEvent } from 'react';
import {
  collectNotes,
  createNote,
  deleteNote,
  noteName,
  replaceLayer,
  updateNotes,
} from '../editor/sequence';
import type { Phrase } from '../loop/phrase';
import { newId } from '../model/types';

export function RegionNotes({
  phrase,
  commit,
  fail,
}: {
  phrase: Phrase;
  commit: (p: Phrase) => void;
  fail: (e: unknown) => void;
}) {
  const [layerId, setLayer] = useState(''),
    [noteId, setNote] = useState('');
  const blank = useMemo(() => ({ id: newId(), events: [] }), []);
  const layer = phrase.layers.find((l) => l.id === layerId) ?? phrase.layers[0] ?? blank;
  const notes = useMemo(() => collectNotes(layer), [layer]);
  const selected = notes.find((n) => n.key === noteId);
  const choice = selected?.key ?? '';
  const beats = phrase.bars * 4;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const values = {
        start: Number(form.get('start')),
        length: Number(form.get('length')),
        pitch: Number(form.get('pitch')),
        velocity: Number(form.get('velocity')) / 127,
      };
      if (selected)
        commit({
          ...phrase,
          layers: replaceLayer(
            phrase,
            updateNotes(layer, [selected], () => ({ ...selected, ...values }), beats),
          ),
        });
      else {
        const next = createNote(layer, values, beats);
        commit({ ...phrase, layers: replaceLayer(phrase, next.layer) });
        setNote(next.key);
      }
    } catch (error) {
      fail(error);
    }
  }
  return (
    <details className="arr-note-editor">
      <summary>
        Source notes <small>{notes.length} in this layer</small>
      </summary>
      <p>
        Changes apply to every region using this source. Note 60 is middle C. A length of 1 is a
        quarter note.
      </p>
      <div className="arr-fields">
        {phrase.layers.length > 1 && (
          <label>
            Phrase layer
            <select
              value={layer.id}
              onChange={(e) => {
                setLayer(e.target.value);
                setNote('');
              }}
            >
              {phrase.layers.map((l, i) => (
                <option key={l.id} value={l.id}>
                  Layer {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Source note
          <select aria-label="Source note" value={choice} onChange={(e) => setNote(e.target.value)}>
            <option value="">New note</option>
            {notes.map((n) => (
              <option key={n.key} value={n.key}>
                {noteName(n.pitch)} · beat {Number(n.start.toFixed(3))}
              </option>
            ))}
          </select>
        </label>
      </div>
      <form
        key={[
          layer.id,
          choice,
          selected?.pitch,
          selected?.start,
          selected?.length,
          selected?.velocity,
        ].join('/')}
        onSubmit={submit}
        className="arr-fields"
      >
        <label>
          Note number
          <input
            type="number"
            required
            min={0}
            max={127}
            name="pitch"
            defaultValue={selected?.pitch ?? 60}
          />
        </label>
        <label>
          Note start
          <input
            type="number"
            required
            min={0}
            max={beats - 0.000001}
            step="any"
            name="start"
            defaultValue={selected?.start ?? 0}
          />
        </label>
        <label>
          Note duration
          <input
            type="number"
            required
            min={0.000001}
            max={beats * 2}
            step="any"
            name="length"
            defaultValue={selected?.length ?? 1}
          />
        </label>
        <label>
          Note velocity
          <input
            type="number"
            required
            min={1}
            max={127}
            name="velocity"
            defaultValue={selected ? Math.max(1, Math.round(selected.velocity * 127)) : 100}
          />
        </label>
        <button type="submit">{selected ? 'Apply note edit' : 'Add source note'}</button>
        {selected && (
          <>
            <button type="button" onClick={() => setNote('')}>
              New note
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  commit({ ...phrase, layers: replaceLayer(phrase, deleteNote(layer, selected)) });
                  setNote('');
                } catch (error) {
                  fail(error);
                }
              }}
            >
              Remove note
            </button>
          </>
        )}
      </form>
      {selected && <NoteExpression layer={layer} note={selected} locked={false}
        apply={next => commit({...phrase, layers: replaceLayer(phrase,next)})} fail={fail}/>}
    </details>
  );
}
