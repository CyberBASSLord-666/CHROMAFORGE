import { useEffect, useState } from 'react';
import {
  assignComputerKey,
  bindingFor,
  isPlayingKey,
  keycap,
  slotCode,
  type ComputerKeymap,
  type KeySlot,
} from '../model/keymap';

interface Props {
  map: ComputerKeymap;
  customized: boolean;
  notes: string[];
  chords: string[];
  canType: boolean;
  change: (value: ComputerKeymap | undefined) => void;
}
function decodeSlot(target: string): KeySlot {
  if (target === 'sustain') return { kind: 'sustain' };
  const [kind, id] = target.split('/');
  return { kind: kind === 'pads' ? 'pads' : 'notes', index: Number(id) };
}
export function KeymapEditor({ map, customized, notes, chords, canType, change }: Props) {
  const [target, setTarget] = useState('notes/0'),
    [listening, setListening] = useState(false),
    [message, setMessage] = useState('');
  const slot = decodeSlot(target);
  function title(s: KeySlot) {
    return s.kind === 'sustain'
      ? 'Momentary sustain'
      : s.kind === 'pads'
        ? 'Pad ' + (s.index + 1) + ' · ' + chords[s.index]
        : 'Note ' + notes[s.index];
  }
  useEffect(() => {
    if (!canType) {
      setListening(false);
      return;
    }
    if (!listening) return;
    function cancel() {
      setListening(false);
    }
    function capture(event: KeyboardEvent) {
      if (event.key === 'Tab') {
        cancel();
        return;
      }
      if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
        return;
      if (event.code === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
        setMessage('Assignment cancelled.');
        return;
      }
      if (!isPlayingKey(event.code)) {
        setMessage('Choose a letter, digit, punctuation or numeric keypad key. Escape cancels.');
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const destination = decodeSlot(target),
        old = bindingFor(map, event.code);
      const next = assignComputerKey(map, destination, event.code, event.key);
      change(next);
      cancel();
      const cap = keycap(event.code, next);
      const moved = old && title(old) !== title(destination);
      setMessage(
        moved
          ? cap + ' moved from ' + title(old) + ' to ' + title(destination) + '.'
          : cap + ' assigned to ' + title(destination) + '.',
      );
    }
    window.addEventListener('keydown', capture, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', capture, true);
      window.removeEventListener('blur', cancel);
    };
  }, [listening, canType, target, map, change, notes, chords]);
  return (
    <div className="cf-keymap-editor" role="group" aria-label="Computer key assignments">
      <label>
        <span>Target</span>
        <select
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setListening(false);
            setMessage('');
          }}
        >
          <optgroup label="Notes">
            {notes.map((n, i) => (
              <option value={'notes/' + i} key={i}>
                {n} · {keycap(map.notes[i], map) || 'Unassigned'}
              </option>
            ))}
          </optgroup>
          <optgroup label="Chord pads">
            {chords.map((c, i) => (
              <option value={'pads/' + i} key={i}>
                Pad {i + 1} · {c} · {keycap(map.pads[i], map) || 'Unassigned'}
              </option>
            ))}
          </optgroup>
          <option value="sustain">
            Momentary sustain · {keycap(map.sustain, map) || 'Unassigned'}
          </option>
        </select>
      </label>
      <div className="cf-keymap-actions">
        <button
          type="button"
          aria-pressed={listening}
          onClick={() => {
            setListening(!listening);
            setMessage('');
          }}
        >
          {listening ? 'Cancel key learn' : 'Learn key'}
        </button>
        <button
          type="button"
          disabled={slotCode(map, slot) === null}
          onClick={() => {
            setListening(false);
            change(assignComputerKey(map, slot, null));
            setMessage(title(slot) + ' cleared.');
          }}
        >
          Clear key
        </button>
        <button
          type="button"
          disabled={!customized}
          onClick={() => {
            setListening(false);
            change(undefined);
            setMessage('Default computer keys restored.');
          }}
        >
          Reset key assignments
        </button>
      </div>
      <p role="status">
        {listening
          ? message || 'Press a letter, digit or punctuation key. Escape cancels.'
          : message ||
            'Learning moves the physical key from its previous assignment. Save the project to keep your layout.'}
      </p>
    </div>
  );
}
