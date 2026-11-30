import { useState, type FormEvent } from 'react';
import { DRUM_HIT_LIMIT, type DrumHit, type TimedDrumClip } from './model';
import { gmDrumName } from './percussion';
import './timed-drums.css';

interface Props {
  clip: TimedDrumClip;
  review?: boolean;
  onChange: (clip: TimedDrumClip) => void;
}
export function TimedDrumEditor({ clip, onChange, review = false }: Props) {
  const limit = review ? 512 : DRUM_HIT_LIMIT;
  const [selection, select] = useState(0);
  const [message, setMessage] = useState('');
  const i = Math.min(selection, Math.max(0, clip.hits.length - 1));
  const current = clip.hits[i];
  function write(hits: DrumHit[], which?: DrumHit) {
    hits.sort((a, b) => a.beat - b.beat);
    onChange({ ...clip, hits });
    select(which ? hits.indexOf(which) : Math.min(i, Math.max(0, hits.length - 1)));
    setMessage('');
  }
  function add() {
    if (clip.hits.length >= limit) return;
    const hit: DrumHit = {
      beat: current ? Math.min(clip.beats - 0.001, current.beat + 0.25) : 0,
      note: current?.note ?? 36,
      velocity: current?.velocity ?? 100,
    };
    write([...clip.hits, hit], hit);
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const beat = Number(form.get('beat')),
      note = Number(form.get('note')),
      velocity = Number(form.get('velocity'));
    const gate = form.get('duration');
    const duration = gate === '' ? undefined : Number(gate);
    if (
      !Number.isFinite(beat) ||
      beat < 0 ||
      beat >= clip.beats ||
      !Number.isInteger(note) ||
      note < 0 ||
      note > 127 ||
      !Number.isInteger(velocity) ||
      velocity < 1 ||
      velocity > 127 ||
      (duration !== undefined && (!Number.isFinite(duration) || duration <= 0 || duration > 64))
    ) {
      setMessage(
        'Use a beat inside the pattern, a MIDI key from 0 to 127, and a velocity from 1 to 127. A gate can span up to 64 beats.',
      );
      return;
    }
    const hit: DrumHit = { beat, note, velocity, ...(duration !== undefined ? { duration } : {}) };
    write(
      clip.hits.map((old, index) => (index === i ? hit : old)),
      hit,
    );
  }
  return (
    <section className="timed-drums" aria-label="Timed percussion editor">
      <header>
        <h4>Timed percussion</h4>
        <span>
          {clip.hits.length} hits · {clip.beats} beats
        </span>
      </header>
      <div className="timed-drum-select">
        {current && (
          <>
            <button
              type="button"
              disabled={!i}
              onClick={() => {
                select(i - 1);
                setMessage('');
              }}
            >
              Previous hit
            </button>
            <label>
              Hit number
              <input
                type="number"
                min={1}
                max={clip.hits.length}
                step={1}
                value={i + 1}
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  if (Number.isInteger(n) && n > 0 && n <= clip.hits.length) {
                    select(n - 1);
                    setMessage('');
                  }
                }}
              />
            </label>
            <button
              type="button"
              disabled={i + 1 >= clip.hits.length}
              onClick={() => {
                select(i + 1);
                setMessage('');
              }}
            >
              Next hit
            </button>
          </>
        )}
        <button type="button" disabled={clip.hits.length >= limit} onClick={add}>
          Add hit
        </button>
      </div>
      {current && (
        <form
          key={[i, current.beat, current.note, current.velocity, current.duration].join('/')}
          onSubmit={save}
        >
          <strong>{gmDrumName(current.note)}</strong>
          <div className="timed-drum-fields">
            <label>
              Beat from start
              <input
                name="beat"
                type="number"
                defaultValue={current.beat}
                min={0}
                max={clip.beats}
                step="any"
                required
              />
            </label>
            <label>
              {review ? 'Drum classification' : 'MIDI key'}
              {review ? (
                <select name="note" defaultValue={current.note}>
                  <option value={36}>Kick · MIDI 36</option>
                  <option value={38}>Snare · MIDI 38</option>
                  <option value={42}>Hi-hat · MIDI 42</option>
                </select>
              ) : (
              <input
                name="note"
                type="number"
                defaultValue={current.note}
                min={0}
                max={127}
                step={1}
                required
              />
              )}
            </label>
            <label>
              Hit velocity
              <input
                name="velocity"
                type="number"
                defaultValue={current.velocity}
                min={1}
                max={127}
                step={1}
                required
              />
            </label>
            <label>
              MIDI gate (beats)
              <input
                name="duration"
                type="number"
                defaultValue={current.duration ?? ''}
                min={0}
                max={64}
                step="any"
                placeholder="One-shot"
              />
            </label>
          </div>
          <div className="timed-drum-select">
            <button type="submit">Apply hit</button>
            <button
              type="button"
              onClick={() => write(clip.hits.filter((_, index) => index !== i))}
            >
              Remove hit
            </button>
          </div>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
