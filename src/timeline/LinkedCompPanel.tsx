import { useState } from 'react';
import {
  forgetPass,
  groupForTrack,
  linkTracks,
  pairTakes,
  resolvePass,
  unlinkTracks,
  type CompGroup,
} from './linkedComp';
import type { TimelineState, TimelineTake, TimelineTrack } from './model';

interface Props {
  state: TimelineState;
  track: TimelineTrack;
  take?: TimelineTake;
  commit: (edit: () => TimelineState, message: string) => TimelineState | undefined;
}
export function LinkedCompPanel({ state, track, take, commit }: Props) {
  const group = groupForTrack(state, track.id);
  return (
    <details className="tl-details tl-link-panel">
      <summary>
        Linked comping <small>{group?.name ?? 'Set up'}</small>
      </summary>
      {group ? (
        <PerformancePairs
          key={group.id}
          state={state}
          group={group}
          track={track}
          take={take}
          commit={commit}
        />
      ) : (
        <CreateLink key={track.id} state={state} track={track} commit={commit} />
      )}
    </details>
  );
}
function CreateLink({ state, track, commit }: Props) {
  const [name, setName] = useState('Comp group ' + ((state.compGroups?.length ?? 0) + 1));
  const [others, setOthers] = useState<string[]>([]);
  const rows = state.tracks.filter((t) => t.id !== track.id && !groupForTrack(state, t.id));
  return (
    <>
      <p>
        Cut a performance across microphones or instruments at the same session beats. The selected
        track is the first member.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          commit(
            () =>
              linkTracks(
                state,
                [track.id, ...rows.filter((t) => others.includes(t.id)).map((t) => t.id)],
                name,
              ),
            'Timeline tracks linked for comping.',
          );
        }}
      >
        <label>
          Comp group name
          <input value={name} maxLength={160} required onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset>
          <legend>Link tracks with {track.name}</legend>
          {rows.map((t) => (
            <label className="tl-link-check" key={t.id}>
              <input
                type="checkbox"
                checked={others.includes(t.id)}
                onChange={(e) =>
                  setOthers(
                    e.target.checked ? [...others, t.id] : others.filter((id) => id !== t.id),
                  )
                }
              />{' '}
              {t.name}
            </label>
          ))}
          {!rows.length && <p>Add another unlinked audio track to create a group.</p>}
        </fieldset>
        <button disabled={!rows.some((t) => others.includes(t.id)) || !name.trim()}>
          Link selected tracks
        </button>
      </form>
    </>
  );
}
function PerformancePairs({ state, track, take, group, commit }: Props & { group: CompGroup }) {
  const [name, setName] = useState('Performance ' + (group.passes.length + 1));
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const members = group.trackIds.map((id) => state.tracks.find((t) => t.id === id)!);
  const available = members.map((t) => {
    const reserved = new Set(
      group.passes.flatMap((p) => p.takes.filter((k) => k.trackId === t.id).map((k) => k.takeId)),
    );
    const takes = t.takes.filter((k) => !reserved.has(k.id));
    const id = takes.some((k) => k.id === chosen[t.id])
      ? chosen[t.id]
      : (takes.find((k) => t.id === track.id && k.id === take?.id)?.id ?? takes[0]?.id ?? '');
    return { t, takes, id };
  });
  const pairing = take ? resolvePass(state, group, track.id, take.id) : null;
  return (
    <>
      <p>
        <strong>{group.name}</strong> · {members.map((t) => t.name).join(' / ')}
      </p>
      <p>
        Range edits and splits affect all {members.length} tracks. Takes from the same simultaneous
        recording pair automatically. For imported or separate recordings, choose a take on each
        track below.
      </p>
      {pairing && (
        <p className="tl-pass-status">
          <strong>{pairing.name}</strong> ·{' '}
          {pairing.members
            .map(({ track, take }) => track.name + ' — ' + (take?.name ?? 'Missing partner'))
            .join(' / ')}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            commit(
              () =>
                pairTakes(
                  state,
                  group,
                  name,
                  available.map((row) => ({ trackId: row.t.id, takeId: row.id })),
                ),
              'Performance paired across linked tracks.',
            )
          ) {
            setChosen({});
            setName('Performance ' + (group.passes.length + 2));
          }
        }}
      >
        <label>
          Performance name
          <input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {available.map(({ t, takes, id }) => (
          <label key={t.id}>
            Take for {t.name}
            <select
              value={id}
              disabled={!takes.length}
              onChange={(e) => setChosen({ ...chosen, [t.id]: e.target.value })}
            >
              {!takes.length && <option value="">No unpaired takes</option>}
              {takes.map((k) => (
                <option value={k.id} key={k.id}>
                  {t.takes.indexOf(k) + 1} · {k.name}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button disabled={!name.trim() || available.some((row) => !row.id)}>
          Save take pairing
        </button>
      </form>
      {group.passes.length > 0 && (
        <ul>
          {group.passes.map((p) => (
            <li key={p.id}>
              <span>
                {p.name} · {p.takes.length}/{members.length} takes
              </span>
              <button
                type="button"
                aria-label={'Remove pairing ' + p.name}
                onClick={() =>
                  commit(
                    () => forgetPass(state, group, p.id),
                    'Performance pairing removed. Existing sections stay in the comp.',
                  )
                }
              >
                Remove pairing
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() =>
          commit(
            () => unlinkTracks(state, group),
            'Comp group unlinked. Existing sections stay in the comp.',
          )
        }
      >
        Unlink tracks
      </button>
    </>
  );
}
