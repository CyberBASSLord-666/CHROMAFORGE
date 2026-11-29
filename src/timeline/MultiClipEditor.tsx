import { useMemo, useState } from 'react';
import { editSelectedClips, type ClipBatchEdit } from './multiClip';
import type { TimelineState } from './model';

const pageSize = 12;
const position = (n: number) => Number(n.toFixed(4));
type Choices = Map<string, Set<string>>;

export function MultiClipEditor({
  timeline,
  playing,
  commit,
}: {
  timeline: TimelineState;
  playing: boolean;
  commit: (s: TimelineState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Choices>(() => new Map());
  const [trackId, setTrackId] = useState('');
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<ClipBatchEdit['kind']>('scale');
  const [message, setMessage] = useState('');
  const tracks = timeline.tracks.filter((t) => t.sections.length);
  const track = tracks.find((t) => t.id === trackId) ?? tracks[0];
  const valid = useMemo(() => {
    const result: Choices = new Map();
    for (const t of timeline.tracks) {
      const picked = chosen.get(t.id);
      if (!picked?.size) continue;
      const kept = new Set(t.sections.filter((c) => picked.has(c.id)).map((c) => c.id));
      if (kept.size) result.set(t.id, kept);
    }
    return result;
  }, [timeline.tracks, chosen]);
  if (!track) return null;
  const total = Array.from(valid.values()).reduce((n, v) => n + v.size, 0);
  const summary =
    total +
    (total === 1 ? ' clip on ' : ' clips on ') +
    valid.size +
    (valid.size === 1 ? ' track' : ' tracks');
  const pages = Math.ceil(track.sections.length / pageSize);
  const index = Math.min(page, pages - 1);
  const visible = track.sections.slice(index * pageSize, (index + 1) * pageSize);
  const select = (ids: string[], on: boolean) => {
    const next = new Map(valid);
    const row = new Set(next.get(track.id));
    for (const id of ids) {
      if (on) row.add(id);
      else row.delete(id);
    }
    if (row.size) next.set(track.id, row);
    else next.delete(track.id);
    setChosen(next);
    setMessage('');
  };
  return (
    <details className="tl-details tl-multi-clip" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        Edit multiple clips <small>{total ? summary : 'Levels & fades'}</small>
      </summary>
      {open && (
        <>
          <p>
            Choose clips on one or more audio tracks. One Timeline Undo restores the whole edit.
          </p>
          <label>
            Choose clips from track
            <select
              value={track.id}
              onChange={(e) => {
                setTrackId(e.target.value);
                setPage(0);
              }}
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.sections.length} {t.sections.length === 1 ? 'clip' : 'clips'}
                </option>
              ))}
            </select>
          </label>
          <div className="tl-multi-choices" role="group" aria-label={'Clips on ' + track.name}>
            {visible.map((section, i) => {
              const name = track.takes.find((t) => t.id === section.takeId)?.name;
              return (
                <label key={section.id}>
                  <input
                    type="checkbox"
                    checked={!!valid.get(track.id)?.has(section.id)}
                    onChange={(e) => select([section.id], e.target.checked)}
                  />
                  <span>
                    Clip {index * pageSize + i + 1} · {name} · beats {position(section.startBeat)}–
                    {position(section.endBeat)}
                  </span>
                </label>
              );
            })}
          </div>
          {pages > 1 && (
            <div className="tl-inline">
              <button type="button" disabled={!index} onClick={() => setPage(index - 1)}>
                Previous clips
              </button>
              <span>
                Page {index + 1} of {pages}
              </span>
              <button
                type="button"
                disabled={index + 1 >= pages}
                onClick={() => setPage(index + 1)}
              >
                Next clips
              </button>
            </div>
          )}
          <div className="tl-inline">
            <button
              type="button"
              disabled={valid.get(track.id)?.size === track.sections.length}
              onClick={() =>
                select(
                  track.sections.map((c) => c.id),
                  true,
                )
              }
            >
              Select all on this track
            </button>
            <button
              type="button"
              disabled={!total}
              onClick={() => {
                setChosen(new Map());
                setMessage('');
              }}
            >
              Clear clip selection
            </button>
          </div>
          <p aria-live="polite">{summary} selected.</p>
          <label>
            Change selected clips
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as ClipBatchEdit['kind']);
                setMessage('');
              }}
            >
              <option value="scale">Scale existing levels</option>
              <option value="level">Set a constant level</option>
              <option value="fades">Replace with edge fades</option>
            </select>
          </label>
          <p>
            {mode === 'scale'
              ? '50% halves each volume point and keeps the shape of each envelope.'
              : mode === 'level'
                ? 'Replace the selected envelopes with one constant level.'
                : 'Replace the selected envelopes with fades to and from 100%. Lengths are measured in playback time. Enter 0 to leave one edge at full level.'}
          </p>
          <form
            key={mode}
            className="tl-form"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              try {
                const edit: ClipBatchEdit =
                  mode === 'fades'
                    ? {
                        kind: mode,
                        inMs: Number(fields.get('in')),
                        outMs: Number(fields.get('out')),
                      }
                    : { kind: mode, percent: Number(fields.get('percent')) };
                const next = editSelectedClips(timeline, valid, edit);
                if (next === timeline) {
                  setMessage('The selected clips already have these levels.');
                  return;
                }
                commit(next);
                setMessage('Updated ' + summary + '.');
              } catch (e) {
                setMessage((e as Error).message);
              }
            }}
          >
            {mode === 'fades' ? (
              <>
                <label>
                  Fade in (ms)
                  <input type="number" name="in" step="any" min="0" required defaultValue="20" />
                </label>
                <label>
                  Fade out (ms)
                  <input type="number" name="out" step="any" min="0" required defaultValue="100" />
                </label>
              </>
            ) : (
              <label>
                {mode === 'scale' ? 'Level multiplier (%)' : 'Constant level (%)'}
                <input
                  type="number"
                  min="0"
                  max="200"
                  step="any"
                  required
                  name="percent"
                  defaultValue={mode === 'scale' ? 80 : 100}
                />
              </label>
            )}
            <button type="submit" disabled={!total || playing}>
              Apply to selected clips
            </button>
          </form>
          {playing && <p>Pause Timeline playback to apply the edit.</p>}
          <p role="status">{message}</p>
        </>
      )}
    </details>
  );
}
