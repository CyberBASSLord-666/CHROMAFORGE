import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  equalTemperament,
  MAX_SCALE_BYTES,
  parseTuning,
  readScala,
  readKeyboardMap,
  type ScaleTuning,
} from '../model/tuning';
import { noteFrequency } from '../audio/instrument.js';
import type { Patch } from '../model/types';

export function TuningEditor({ patch, onChange }: { patch: Patch; onChange: (p: Patch) => void }) {
  const value = patch.tuning ?? equalTemperament();
  const input = useRef<HTMLInputElement>(null),
    mapInput = useRef<HTMLInputElement>(null);
  const latest = useRef(patch);
  latest.current = patch;
  const request = useRef(0);
  const [notice, setNotice] = useState('');
  const [inspectKey, setInspectKey] = useState(60);
  const frequency = noteFrequency(inspectKey, value);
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
  async function choose(file: File, keyboard = false) {
    const id = ++request.current;
    setError('');
    setNotice('');
    try {
      if (file.size > MAX_SCALE_BYTES) throw Error('Choose a Scala file up to 64 KiB.');
      const data = await file.arrayBuffer();
      if (id !== request.current) return;
      const scale = (keyboard ? readKeyboardMap : readScala)(
        data,
        file.name,
        latest.current.tuning ?? equalTemperament(),
      );
      write(
        scale,
        'Loaded ' + (keyboard ? scale.keyboardMap!.name + ' keyboard map' : scale.name) + '.',
      );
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
        {value.keyboardMap
          ? ' Keyboard map: ' +
            value.keyboardMap.name +
            '. Range ' +
            value.keyboardMap.firstKey +
            '–' +
            value.keyboardMap.lastKey +
            ', middle key ' +
            value.keyboardMap.middleKey +
            '. ' +
            (value.keyboardMap.degree.length
              ? value.keyboardMap.degree.length +
                ' keys per map, ' +
                value.keyboardMap.formalOctave +
                ' scale degrees per repeat.'
              : 'Consecutive scale degrees.')
          : ' Successive MIDI keys follow the scale from its reference note.'}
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
      <input
        ref={mapInput}
        type="file"
        hidden
        aria-label="Scala keyboard map file"
        accept=".kbm,text/plain"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void choose(f, true);
        }}
      />
      {value.keyboardMap && (
        <p>Unmapped keys are silent. Keys outside the map range use 12-tone equal temperament.</p>
      )}
      <div className="cd-actions">
        <button type="button" onClick={() => mapInput.current?.click()}>
          Import keyboard map
        </button>
        {value.keyboardMap && (
          <button
            type="button"
            onClick={() => {
              request.current++;
              const { keyboardMap: _map, ...rest } = value;
              write(rest, 'Removed keyboard map. Scale and reference retained.');
            }}
          >
            Remove keyboard map
          </button>
        )}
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
      {value.keyboardMap && (
        <details>
          <summary>Inspect a mapped key</summary>
          <label>
            Inspect MIDI note{' '}
            <input
              type="number"
              min={0}
              max={127}
              step={1}
              value={inspectKey}
              onChange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                if (Number.isInteger(n) && n >= 0 && n <= 127) setInspectKey(n);
              }}
            />
          </label>
          <output aria-label="Mapped pitch">
            {frequency === null ? 'Unmapped · silent' : Number(frequency.toFixed(4)) + ' Hz'}
          </output>
        </details>
      )}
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
