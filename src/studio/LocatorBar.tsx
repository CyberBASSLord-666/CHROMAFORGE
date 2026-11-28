import { useState } from 'react';
import { Flag } from 'lucide-react';
import { newId } from '../model/types';
import type { StudioState } from './model';
import { removeLocator, setLocator, type SongLocator } from './locators';
import './locators.css';

export function LocatorBar({
  studio,
  cursor,
  seek,
  onChange,
  fail,
}: {
  studio: StudioState;
  cursor: number;
  seek: (beat: number) => void;
  onChange: (next: StudioState) => void;
  fail: (error: unknown) => void;
}) {
  const list = studio.locators ?? [];
  const [active, setActive] = useState('');
  const [name, setName] = useState('');
  const selected = list.find((l) => l.id === active) ?? list[0];
  function write(locator: SongLocator) {
    try {
      onChange(setLocator(studio, locator));
      setActive(locator.id);
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  }
  return (
    <details className="song-locators">
      <summary>
        <Flag size={15} aria-hidden="true" /> Song locators
        {list.length > 0 && <span>{list.length}</span>}
      </summary>
      <p>
        Mark a verse, drop or edit point. Go to a locator, then play from the cursor to hear that
        passage.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            write({
              id: newId(),
              name: name.trim() || 'Locator ' + (list.length + 1),
              beat: cursor,
            })
          )
            setName('');
        }}
      >
        <label>
          New locator name
          <input
            value={name}
            maxLength={80}
            placeholder="e.g. First drop"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button type="submit" title={'Save the current song position at beat ' + cursor}>
          Add locator
        </button>
      </form>
      {selected && (
        <div className="locator-saved">
          <label>
            Saved locator
            <select value={selected.id} onChange={(e) => setActive(e.target.value)}>
              {list.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} · beat {Number(l.beat.toFixed(4))}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => seek(selected.beat)}>
            Go to locator
          </button>
          <button
            type="button"
            disabled={selected.beat === cursor}
            onClick={() => write({ ...selected, beat: cursor })}
          >
            Move locator to cursor
          </button>
          <Rename key={selected.id + ' ' + selected.name} locator={selected} write={write} />
          <button type="button" onClick={() => onChange(removeLocator(studio, selected.id))}>
            Remove locator
          </button>
        </div>
      )}
    </details>
  );
}

function Rename({
  locator,
  write,
}: {
  locator: SongLocator;
  write: (locator: SongLocator) => boolean;
}) {
  const [draft, setDraft] = useState(locator.name);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        write({ ...locator, name: draft });
      }}
    >
      <label>
        Selected locator name
        <input maxLength={80} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <button type="submit" disabled={!draft.trim() || draft.trim() === locator.name}>
        Rename locator
      </button>
    </form>
  );
}
