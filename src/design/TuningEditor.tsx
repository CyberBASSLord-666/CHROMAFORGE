import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  equalTemperament,
  MAX_SCALE_BYTES,
  parseTuning,
  readScala,
  type ScaleTuning,
} from '../model/tuning';
import type { Patch } from '../model/types';

export function TuningEditor({ patch, onChange }: { patch: Patch; onChange: (p: Patch) => void }) {
  const value = patch.tuning ?? equalTemperament();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(patch);
  latest.current = patch;
  const request = useRef(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  function write(tuning: ScaleTuning, message: string) {
    onChange({ ...latest.current, tuning });
    setNotice(message);
    setError('');
  }
  async function choose(file: File) {
    const id = ++request.current;
    setError('');
    setNotice('');
    try {
      if (file.size > MAX_SCALE_BYTES) throw Error('Choose a Scala file up to 64 KiB.');
      const data = await file.arrayBuffer();
      if (id !== request.current) return;
      const scale = readScala(data, file.name, latest.current.tuning ?? equalTemperament());
      write(scale, 'Loaded ' + scale.name + '.');
    } catch (e) {
      if (id === request.current)
        setError(e instanceof Error ? e.message : 'Could not read the scale file.');
    }
  }
  function applyReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const referenceNote = Number(data.get('note')),
      referenceHz = Number(data.get('hz'));
    if (referenceNote === value.referenceNote && referenceHz === value.referenceHz) {
      setError('');
      setNotice('This reference is already active.');
      return;
    }
    try {
      write(
        parseTuning({
          ...value,
          referenceNote,
          referenceHz,
        }),
        'Applied tuning reference.',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid reference.');
    }
  }
  return (
    <fieldset className="cd-group tuning-editor">
      <legend>Keyboard tuning</legend>
      <h3>{value.name}</h3>
      <p>
        {value.cents.length} degrees · {Number(value.cents.at(-1)!.toFixed(3))} cents per repeat.
        Successive MIDI keys follow the scale from its reference note.
      </p>
      <input
        hidden
        ref={input}
        type="file"
        aria-label="Scala tuning file"
        accept=".scl,text/plain"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void choose(file);
        }}
      />
      <div className="cd-actions">
        <button type="button" onClick={() => input.current?.click()}>
          Import Scala scale
        </button>
        <button
          type="button"
          disabled={!patch.tuning}
          onClick={() => {
            request.current++;
            const { tuning: _remove, ...rest } = latest.current;
            onChange(rest);
            setError('');
            setNotice('Restored 12-TET at MIDI 69, 440 Hz.');
          }}
        >
          Reset to 12-TET
        </button>
      </div>
      <form
        key={JSON.stringify([value.name, value.referenceNote, value.referenceHz])}
        onSubmit={applyReference}
      >
        <label>
          Reference MIDI note
          <input
            name="note"
            type="number"
            min={0}
            max={127}
            step={1}
            required
            defaultValue={value.referenceNote}
          />
        </label>
        <label>
          Reference frequency (Hz)
          <input
            name="hz"
            type="number"
            min={1}
            max={20000}
            step="any"
            required
            defaultValue={value.referenceHz}
          />
        </label>
        <button type="submit">Apply reference</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </fieldset>
  );
}
