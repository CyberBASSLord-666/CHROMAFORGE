import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { ChevronDown, ChevronUp, Grid2X2, KeyboardMusic, Piano } from 'lucide-react';
import type { PerformanceEvent } from '../model';

const white = [0, 2, 4, 5, 7, 9, 11],
  tones = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const keyRows = [
  'KeyA',
  'KeyW',
  'KeyS',
  'KeyE',
  'KeyD',
  'KeyF',
  'KeyT',
  'KeyG',
  'KeyY',
  'KeyH',
  'KeyU',
  'KeyJ',
  'KeyK',
  'KeyO',
  'KeyL',
  'KeyP',
  'Semicolon',
  'Quote',
];
const keyCaps = [
  'A',
  'W',
  'S',
  'E',
  'D',
  'F',
  'T',
  'G',
  'Y',
  'H',
  'U',
  'J',
  'K',
  'O',
  'L',
  'P',
  ';',
  "'",
];
const chords = [
  ['Cmaj7', [0, 4, 7, 11]],
  ['Dm7', [2, 5, 9, 12]],
  ['Em7', [4, 7, 11, 14]],
  ['Fmaj7', [5, 9, 12, 16]],
  ['G7', [7, 11, 14, 17]],
  ['Am7', [9, 12, 16, 19]],
  ['Gsus4', [7, 12, 14]],
  ['Cadd9', [0, 4, 7, 14]],
] as const;
type Props = {
  emit: (e: PerformanceEvent) => void;
  active: Set<number>;
  enabled: boolean;
  canType: boolean;
  release: (source: string) => void;
  notify: (s: string) => void;
  resetKey: number;
};
export function Keyboard({ emit, active, enabled, canType, release, notify, resetKey }: Props) {
  const [oct, setOct] = useState(0),
    [pads, setPads] = useState(false),
    [bend, setBend] = useState(0),
    [mod, setMod] = useState(0);
  const base = 48 + oct * 12,
    held = useRef(new Map<string, number[]>()),
    sequence = useRef(0);
  const ids = useRef(new Map<string, string[]>());
  const off = useCallback(
    (token: string) => {
      const notes = held.current.get(token),
        noteIds = ids.current.get(token);
      if (notes && noteIds)
        notes.forEach((note, i) => emit({ type: 'noteOff', source: 'keys', id: noteIds[i], note }));
      held.current.delete(token);
      ids.current.delete(token);
    },
    [emit],
  );
  const on = useCallback(
    (token: string, notes: number[], velocity: number) => {
      if (!enabled) {
        notify('Start audio to play the instrument.');
        return;
      }
      off(token);
      const noteIds = notes.map(() => 'key-' + ++sequence.current);
      held.current.set(token, notes);
      ids.current.set(token, noteIds);
      notes.forEach((note, i) =>
        emit({ type: 'noteOn', source: 'keys', id: noteIds[i], note, velocity }),
      );
    },
    [emit, enabled, notify, off],
  );
  useLayoutEffect(() => {
    function down(e: KeyboardEvent) {
      if (
        !canType ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement &&
          (e.target.matches('input,select,textarea,[contenteditable=true]') ||
            e.target.closest('dialog')))
      )
        return;
      const i = keyRows.indexOf(e.code);
      if (i < 0) return;
      e.preventDefault();
      on('k' + e.code, [base + i], 0.82);
    }
    function up(e: KeyboardEvent) {
      if (held.current.has('k' + e.code)) off('k' + e.code);
    }
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [base, on, off, canType]);
  useEffect(() => {
    const reset = () => {
      held.current.clear();
      ids.current.clear();
      release('keys');
      setBend(0);
      setMod(0);
    };
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('blur', reset);
      reset();
    };
  }, [release]);
  useEffect(() => {
    held.current.clear();
    ids.current.clear();
    setBend(0);
    setMod(0);
  }, [resetKey]);
  function pointerDown(e: PointerEvent<HTMLButtonElement>, notes: number[]) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect(),
      velocity = 0.45 + 0.55 * Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    on('p' + e.pointerId, notes, velocity);
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const token = 'p' + e.pointerId;
    if (!held.current.has(token) || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const n = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pitch]')
      ?.dataset.pitch;
    if (n !== undefined && held.current.get(token)?.[0] !== Number(n)) on(token, [Number(n)], 0.8);
  }
  function handlers(notes: number[]) {
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => pointerDown(e, notes),
      onPointerUp: (e: PointerEvent<HTMLButtonElement>) => off('p' + e.pointerId),
      onPointerCancel: (e: PointerEvent<HTMLButtonElement>) => off('p' + e.pointerId),
      onLostPointerCapture: (e: PointerEvent<HTMLButtonElement>) => off('p' + e.pointerId),
      onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (['Enter', ' '].includes(e.key)) {
          e.preventDefault();
          if (!e.repeat) on('access' + notes[0], notes, 0.85);
        }
      },
      onKeyUp: (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (['Enter', ' '].includes(e.key)) off('access' + notes[0]);
      },
      onBlur: () => off('access' + notes[0]),
    };
  }
  function wheel(which: 'bend' | 'mod', v: number) {
    if (which === 'bend') setBend(v);
    else setMod(v);
    emit({ type: which, value: v, source: 'keys' });
  }
  function tab(next: boolean) {
    for (const token of [...held.current.keys()]) off(token);
    setPads(next);
  }
  const keys = Array.from({ length: 22 }, (_, i) => base + 12 * Math.floor(i / 7) + white[i % 7]);
  return (
    <section className="rack keyboard-rack" aria-label="Performance keyboard">
      <div className="rack-head">
        <h2>
          <Piano size={17} /> Performance keys
        </h2>
        <div className="keyboard-mode">
          <button className={!pads ? 'chosen' : ''} onClick={() => tab(false)} aria-pressed={!pads}>
            <KeyboardMusic size={14} />
            Keys
          </button>
          <button className={pads ? 'chosen' : ''} onClick={() => tab(true)} aria-pressed={pads}>
            <Grid2X2 size={13} />
            Pads
          </button>
        </div>
        <div className="octave">
          <span>OCTAVE</span>
          <button aria-label="Octave down" disabled={oct <= -3} onClick={() => setOct(oct - 1)}>
            <ChevronDown size={14} />
          </button>
          <b>
            {oct > 0 ? '+' : ''}
            {oct}
          </b>
          <button aria-label="Octave up" disabled={oct >= 3} onClick={() => setOct(oct + 1)}>
            <ChevronUp size={14} />
          </button>
        </div>
      </div>
      <div className="keyboard-body">
        <div className="wheels">
          {(['bend', 'mod'] as const).map((w) => (
            <label className={'wheel ' + w} key={w}>
              <input
                type="range"
                aria-label={w === 'bend' ? 'Pitch bend' : 'Modulation wheel'}
                min={w === 'bend' ? -1 : 0}
                max={1}
                step=".01"
                value={w === 'bend' ? bend : mod}
                onChange={(e) => wheel(w, +e.target.value)}
                onPointerUp={() => w === 'bend' && wheel(w, 0)}
                onPointerCancel={() => w === 'bend' && wheel(w, 0)}
                onKeyUp={() => w === 'bend' && wheel(w, 0)}
                onBlur={() => w === 'bend' && wheel(w, 0)}
              />
              <span>{w === 'bend' ? 'PITCH' : 'MOD'}</span>
            </label>
          ))}
        </div>
        {pads ? (
          <div className="pads">
            {chords.map(([name, intervals], i) => (
              <button
                key={name}
                {...handlers(intervals.map((n) => n + base))}
                className={intervals.every((n) => active.has(n + base)) ? 'lit' : ''}
              >
                <span>0{i + 1}</span>
                {name}
              </button>
            ))}
          </div>
        ) : (
          <div className="piano">
            {keys.map((note, i) => (
              <div className="keyspace" key={i}>
                <button
                  data-pitch={note}
                  aria-label={'Play ' + tones[note % 12] + (Math.floor(note / 12) - 1)}
                  className={'white-key ' + (active.has(note) ? 'lit' : '')}
                  {...handlers([note])}
                  onPointerMove={move}
                >
                  {note % 12 === 0 && <b>C{Math.floor(note / 12) - 1}</b>}
                  <small>{keyCaps[note - base]}</small>
                </button>
                {i < keys.length - 1 && keys[i + 1] - note === 2 && (
                  <button
                    data-pitch={note + 1}
                    aria-label={'Play ' + tones[(note + 1) % 12] + (Math.floor(note / 12) - 1)}
                    className={'black-key ' + (active.has(note + 1) ? 'lit' : '')}
                    {...handlers([note + 1])}
                    onPointerMove={move}
                  >
                    <small>{keyCaps[note + 1 - base]}</small>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
