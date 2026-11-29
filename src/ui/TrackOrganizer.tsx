import { useId, useState } from 'react';
import { reorderTracks, type TrackPosition } from './trackOrder';
import './track-pages.css';

type Named = { id: string; name: string; kind?: string };
function Organizer<T extends Named>({
  tracks,
  apply,
}: {
  tracks: T[];
  apply: (tracks: T[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState<string[]>([]);
  const [position, setPosition] = useState<TrackPosition>('first');
  const [targetId, setTargetId] = useState('');
  const [feedback, setFeedback] = useState('');
  const labelledBy = useId();
  const ids = new Set(marked.filter((id) => tracks.some((track) => track.id === id)));
  const search = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const terms = search(query).trim().split(/\s+/).filter(Boolean);
  const rows = tracks.map((track, index) => ({ track, label: index + 1 + '. ' + track.name }));
  const matches = rows.filter(({ track, label }) =>
    terms.every((term) => search(label + ' ' + (track.kind ?? 'audio')).includes(term)),
  );
  const targets = rows.filter(({ track }) => !ids.has(track.id));
  const destination =
    targets.find(({ track }) => track.id === targetId)?.track.id ?? targets[0]?.track.id ?? '';
  const next = reorderTracks(tracks, ids, position, destination);
  const toggle = (id: string, checked: boolean) => {
    const updated = new Set(ids);
    if (checked) updated.add(id);
    else updated.delete(id);
    setMarked([...updated]);
    setFeedback('');
  };
  return (
    <div className="track-organizer-body">
      <p id={labelledBy}>Select the tracks to move. They keep their order within the selection.</p>
      <label>
        Filter track list
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Track name, number or type"
        />
      </label>
      <div className="organizer-tools">
        <button
          type="button"
          disabled={!matches.some(({ track }) => !ids.has(track.id))}
          onClick={() => {
            setMarked([...new Set([...ids, ...matches.map(({ track }) => track.id)])]);
            setFeedback('');
          }}
        >
          Select all matches
        </button>
        <button
          type="button"
          disabled={!ids.size}
          onClick={() => {
            setMarked([]);
            setFeedback('');
          }}
        >
          Clear selection
        </button>
      </div>
      <div
        className="organizer-list"
        role="group"
        aria-label="Tracks to move"
        aria-describedby={labelledBy}
      >
        {matches.map(({ track, label }) => (
          <label key={track.id}>
            <input
              type="checkbox"
              checked={ids.has(track.id)}
              onChange={(e) => toggle(track.id, e.target.checked)}
            />
            <span>{label}</span>
          </label>
        ))}
        {!matches.length && <p>No matching tracks.</p>}
      </div>
      <div className="organizer-tools">
        <label>
          Place selected tracks
          <select
            value={position}
            onChange={(e) => {
              setPosition(e.target.value as TrackPosition);
              setFeedback('');
            }}
          >
            <option value="first">At the beginning</option>
            <option value="last">At the end</option>
            <option value="before">Before a track</option>
            <option value="after">After a track</option>
          </select>
        </label>
        {(position === 'before' || position === 'after') && (
          <label>
            Destination track
            <select
              value={destination}
              onChange={(e) => {
                setTargetId(e.target.value);
                setFeedback('');
              }}
            >
              {targets.map(({ track, label }) => (
                <option value={track.id} key={track.id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          disabled={next === tracks}
          onClick={() => {
            apply(next);
            setFeedback('Track order updated. Undo restores the previous order.');
          }}
        >
          Move selected tracks
        </button>
      </div>
      <p role="status">
        {feedback || ids.size + (ids.size === 1 ? ' track selected' : ' tracks selected')}
      </p>
    </div>
  );
}
export function TrackOrganizer<T extends Named>({
  tracks,
  apply,
  locked,
}: {
  tracks: T[];
  apply: (tracks: T[]) => void;
  locked?: string;
}) {
  const [open, setOpen] = useState(false);
  if (tracks.length < 2) return null;
  return (
    <details className="track-organizer" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Organize tracks</summary>
      {open &&
        (locked ? <p role="status">{locked}</p> : <Organizer tracks={tracks} apply={apply} />)}
    </details>
  );
}
