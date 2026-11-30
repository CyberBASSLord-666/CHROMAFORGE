import { useId } from 'react';
import { defaultClipFollow, defaultClipLaunch, followActions, launchGrids, type ClipLaunch, type ClipFollow, type LaunchGrid } from './clipLaunch';
import './clip-launch.css';

const actions = { none: 'Keep playing', stop: 'Stop', retrigger: 'Retrigger', next: 'Next in group', previous: 'Previous in group', first: 'First in group', last: 'Last in group', random: 'Any clip in group', other: 'Another clip in group' };
const gridNames = ['Immediately', '1/16 note', '1/8 note', '1 beat', '2 beats', '4 beats', '8 beats', '16 beats'];
export function ClipLaunchPanel({ name, value, change, disabled = false }: {
  name: string; value?: ClipLaunch; change: (value?: ClipLaunch) => void; disabled?: boolean;
}) {
  const id = useId(), state = value ?? defaultClipLaunch;
  const follow = state.follow;
  const setFollow = (update: Partial<ClipFollow>) => change({ ...state, follow: { ...(follow ?? defaultClipFollow), ...update } });
  return <details className="clip-launch-settings">
    <summary>Clip launch &amp; follow actions</summary>
    <fieldset disabled={disabled}>
      <legend>{name}</legend>
      <div className="studio-field-row">
        <label htmlFor={id + '-mode'}>Launch mode<select id={id + '-mode'} value={state.mode} onChange={e => change({ ...state, mode: e.target.value as ClipLaunch['mode'] })}>
          <option value="trigger">Trigger / retrigger</option><option value="toggle">Toggle on / off</option><option value="gate">Gate while held</option>
        </select></label>
        <label htmlFor={id + '-grid'}>Launch grid<select id={id + '-grid'} value={state.quantize} onChange={e => change({ ...state, quantize: Number(e.target.value) as LaunchGrid })}>
          {launchGrids.map((grid, i) => <option key={grid} value={grid}>{gridNames[i]}</option>)}
        </select></label>
      </div>
      <label className="clip-launch-switch"><input type="checkbox" checked={state.legato} onChange={e => change({ ...state, legato: e.target.checked })}/> Legato: retain the previous clip’s position</label>
      {state.mode === 'gate' && <p>Hold the clip’s Play button with a pointer, Space or Enter. Releasing stops on its launch grid; releasing before the start cancels it.</p>}
      <label className="clip-launch-switch"><input type="checkbox" checked={!!follow} onChange={e => change({ ...state, follow: e.target.checked ? { ...defaultClipFollow } : undefined })}/> Follow actions</label>
      {follow && <>
        <div className="studio-field-row">
          <label>After beats<input type="number" min={1} max={128} step={0.25} value={follow.afterBeats} onChange={e => {
            const n = e.currentTarget.valueAsNumber; if (Number.isFinite(n) && n >= 1 && n <= 128) setFollow({ afterBeats: n });
          }}/></label>
          <label>Action A<select value={follow.action} onChange={e => setFollow({ action: e.target.value as ClipFollow['action'] })}>{followActions.map(action => <option key={action} value={action}>{actions[action]}</option>)}</select></label>
          <label>Action B<select value={follow.alternative} onChange={e => setFollow({ alternative: e.target.value as ClipFollow['alternative'] })}>{followActions.map(action => <option key={action} value={action}>{actions[action]}</option>)}</select></label>
        </div>
        <label>Chance of A · {Math.round(follow.probability * 100)}%<input type="range" min={0} max={100} step={1} value={follow.probability * 100} onChange={e => setFollow({ probability: e.currentTarget.valueAsNumber / 100 })}/></label>
        <label>Random seed<input type="number" min={0} max={4294967295} step={1} value={follow.seed} onChange={e => {
          const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n >= 0 && n <= 4294967295) setFollow({ seed: n });
        }}/></label>
        <p>Actions affect this track’s connected group of clips; empty cells separate groups. Keep playing ends the follow sequence until the next launch. The same seed and performance order repeat the same choices. Capture the launches to preserve the result in Arrange.</p>
      </>}
      <button type="button" disabled={!value} onClick={() => change(undefined)}>Reset launch settings</button>
    </fieldset>
  </details>;
}
