import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MPE_SLIDE_CENTER, type ExpressionDimension, type PerformanceEvent } from '../model/types';
import { reportLearnAction } from '../learn/model';
import type { MidiManager } from './manager';

const notes = [
  [60, 'C'],
  [62, 'D'],
  [64, 'E'],
  [67, 'G'],
  [69, 'A'],
] as const;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
interface Finger {
  id: string;
  note: number;
  x: number;
  y: number;
  width: number;
  height: number;
  pitch: number;
  slide: number;
  pressure: number;
}
export const TOUCH_SOURCE = 'virtual:mpe-fingerboard';
export function MpeFingerboard({ manager }: { manager: MidiManager }) {
  const fingers = useRef(new Map<string, Finger>());
  const sequence = useRef(0);
  const [active, setActive] = useState<number[]>([]);
  const [status, setStatus] = useState('');
  const emit = (event: PerformanceEvent) => manager.playFingerboard(event);
  const refresh = () => setActive([...fingers.current.values()].map((f) => f.note));
  function begin(key: string, note: number, x: number, y: number, width: number, height: number) {
    if (fingers.current.has(key)) return;
    const finger: Finger = {
      id: 'touch-' + ++sequence.current,
      note,
      x,
      y,
      width: Math.max(1, width),
      height: Math.max(1, height),
      pitch: 0,
      slide: MPE_SLIDE_CENTER,
      pressure: 0,
    };
    if (!emit({ type: 'noteOn', source: TOUCH_SOURCE, note, id: finger.id, velocity: 0.8 })) {
      setStatus('Start audio in the top bar, then try the pad again.');
      return;
    }
    fingers.current.set(key, finger);
    reportLearnAction('mpe-pad-played');
    for (const dimension of ['pitch', 'slide', 'pressure'] as const)
      emit({
        type: 'noteExpression',
        source: TOUCH_SOURCE,
        id: finger.id,
        note,
        dimension,
        value: finger[dimension],
      });
    refresh();
    setStatus('Playing ' + (notes.find((pair) => pair[0] === note)?.[1] ?? note) + '4');
    return finger;
  }
  function change(f: Finger, dimension: ExpressionDimension, value: number) {
    if (Math.abs(value - f[dimension]) < 0.0001) return;
    f[dimension] = value;
    if (
      emit({
        type: 'noteExpression',
        source: TOUCH_SOURCE,
        id: f.id,
        note: f.note,
        dimension,
        value,
      })
    )
      reportLearnAction('mpe-note-shaped');
  }
  function end(key: string) {
    const f = fingers.current.get(key);
    if (!f) return;
    emit({ type: 'noteOff', source: TOUCH_SOURCE, id: f.id, note: f.note });
    fingers.current.delete(key);
    refresh();
    if (!fingers.current.size) setStatus('Released');
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>, note: number) {
    const key = 'key-' + note;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) begin(key, note, 0, 0, 1, 1);
      return;
    }
    const f = fingers.current.get(key);
    if (!f || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      change(f, 'pitch', clamp(f.pitch + (e.key === 'ArrowLeft' ? -1 : 1), -12, 12));
      setStatus('Pitch ' + f.pitch + ' semitones');
    } else {
      const dimension = e.shiftKey ? 'pressure' : 'slide';
      change(f, dimension, clamp(f[dimension] + (e.key === 'ArrowUp' ? 0.1 : -0.1), 0, 1));
      setStatus((e.shiftKey ? 'Pressure ' : 'Slide ') + Math.round(f[dimension] * 100) + '%');
    }
  }
  useEffect(() => {
    const release = () => {
      manager.releaseFingerboard();
      fingers.current.clear();
      setActive([]);
      setStatus('');
    };
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      manager.releaseFingerboard();
      fingers.current.clear();
    };
  }, [manager]);
  return (
    <fieldset className="mpe-board">
      <legend>Try the MPE fingerboard</legend>
      <p>
        Start audio first. Hold one or more pads and drag sideways to bend, or upward to brighten. A
        pressure-sensitive pen or touch surface also controls pressure.
      </p>
      <div className="mpe-keys">
        {notes.map(([note, name]) => (
          <button
            type="button"
            key={note}
            aria-label={'MPE pad ' + name + '4'}
            aria-pressed={active.includes(note)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const box = e.currentTarget.getBoundingClientRect();
              const f = begin(
                String(e.pointerId),
                note,
                e.clientX,
                e.clientY,
                box.width,
                box.height,
              );
              if (f && e.pointerType !== 'mouse') change(f, 'pressure', e.pressure);
            }}
            onPointerMove={(e) => {
              const f = fingers.current.get(String(e.pointerId));
              if (!f) return;
              change(f, 'pitch', clamp((2 * (e.clientX - f.x)) / f.width, -12, 12));
              change(f, 'slide', clamp(MPE_SLIDE_CENTER + (f.y - e.clientY) / f.height, 0, 1));
              if (e.pointerType !== 'mouse') change(f, 'pressure', e.pressure);
            }}
            onLostPointerCapture={(e) => end(String(e.pointerId))}
            onPointerCancel={(e) => end(String(e.pointerId))}
            onPointerUp={(e) => end(String(e.pointerId))}
            onKeyDown={(e) => keyDown(e, note)}
            onKeyUp={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                end('key-' + note);
              }
            }}
            onBlur={() => end('key-' + note)}
          >
            {name}
            <small>4</small>
          </button>
        ))}
      </div>
      <p>
        With a keyboard, hold Space or Enter on a pad. Left and right bend by semitones. Up and down
        move slide. Hold Shift with up or down to change pressure.
      </p>
      <output aria-live="polite">{status}</output>
    </fieldset>
  );
}
