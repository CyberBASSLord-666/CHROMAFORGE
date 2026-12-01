import { useId } from 'react';
import { reportLearnAction } from '../learn/model';
import { defaultClipFollow, defaultClipLaunch, followActions, launchGrids, type ClipLaunch, type ClipFollow, type LaunchGrid } from './clipLaunch';
import './clip-launch.css';

const actions = { none: 'Keep playing', stop: 'Stop', retrigger: 'Retrigger', next: 'Next in group', previous: 'Previous in group', first: 'First in group', last: 'Last in group', random: 'Any clip in group', other: 'Another clip in group', jump: 'Jump to a clip' };
const sceneActions = { ...actions, next: 'Next scene', previous: 'Previous scene', first: 'First scene', last: 'Last scene', random: 'Any scene', other: 'Another scene', jump: 'Jump to a scene', stop: 'Stop all clips' };
const gridNames = ['Immediately', '1/16 note', '1/8 note', '1 beat', '2 beats', '4 beats', '8 beats', '16 beats'];
export type FollowTarget = { id: string; name: string };
export function FollowActionFields({ value, targets, change, scene = false }: {
  value: ClipFollow; targets: readonly FollowTarget[]; change: (value: ClipFollow) => void; scene?: boolean;
}) {
  const prefix = scene ? 'Scene ' : '', names = scene ? sceneActions : actions;
  const update = (part: Partial<ClipFollow>) => {
    change({ ...value, ...part });
    if (!scene && (part.action === 'jump' || part.alternative === 'jump' || part.targetSceneId || part.alternativeTargetSceneId))
      reportLearnAction('clip-jump-configured');
  };
  const choice = (alternative: boolean) => {
    const actionKey = alternative ? 'alternative' : 'action', targetKey = alternative ? 'alternativeTargetSceneId' : 'targetSceneId';
    const label = alternative ? 'B' : 'A';
    return <div>
      <label>{prefix}Action {label}<select value={value[actionKey]} onChange={e => {
        const action = e.target.value as ClipFollow['action'];
        update({ [actionKey]: action, ...(action === 'jump' ? { [targetKey]: value[targetKey] ?? targets[0]?.id } : {}) });
      }}>{followActions.map(action => <option key={action} value={action} disabled={action === 'jump' && !targets.length}>{names[action]}</option>)}</select></label>
      {value[actionKey] === 'jump' && <label>{prefix}Jump target {label}<select value={value[targetKey] ?? ''} onChange={e => update({ [targetKey]: e.target.value })}>
        {targets.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
      </select></label>}
    </div>;
  };
  return <>
    <div className="studio-field-row">
      <label>{prefix}After beats<input type="number" min={1} max={128} step={0.25} value={value.afterBeats} onChange={e => {
        const n = e.currentTarget.valueAsNumber; if (Number.isFinite(n) && n >= 1 && n <= 128) update({ afterBeats: n });
      }}/></label>
      {choice(false)}{choice(true)}
    </div>
    <label>{prefix}Chance of A · {Math.round(value.probability * 100)}%<input type="range" min={0} max={100} step={1} value={value.probability * 100} onChange={e => update({ probability: e.currentTarget.valueAsNumber / 100 })}/></label>
    <label>{prefix}Random seed<input type="number" min={0} max={4294967295} step={1} value={value.seed} onChange={e => {
      const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n >= 0 && n <= 4294967295) update({ seed: n });
    }}/></label>
  </>;
}
export function ClipLaunchPanel({ name, value, targets, change, disabled = false }: {
  name: string; value?: ClipLaunch; change: (value?: ClipLaunch) => void; disabled?: boolean;
  targets: readonly FollowTarget[];
}) {
  const id = useId(), state = value ?? defaultClipLaunch;
  const follow = state.follow;
  return <details className="clip-launch-settings clip-launch-preferences">
    <summary>Clip launch &amp; follow actions</summary>
    <fieldset disabled={disabled}>
      <legend>{name}</legend>
      <div className="studio-field-row">
        <label htmlFor={id + '-mode'}>Launch mode<select id={id + '-mode'} value={state.mode} onChange={e => {
          const mode = e.target.value as ClipLaunch['mode']; change({ ...state, mode });
          if (mode === 'repeat') reportLearnAction('clip-repeat-configured');
        }}>
          <option value="trigger">Trigger / retrigger</option><option value="toggle">Toggle on / off</option><option value="gate">Gate while held</option><option value="repeat">Repeat while held</option>
        </select></label>
        <label htmlFor={id + '-grid'}>Launch grid<select id={id + '-grid'} value={state.quantize} onChange={e => change({ ...state, quantize: Number(e.target.value) as LaunchGrid })}>
          {launchGrids.map((grid, i) => <option key={grid} value={grid}>{gridNames[i]}</option>)}
        </select></label>
      </div>
      <label className="clip-launch-switch"><input type="checkbox" checked={state.legato} onChange={e => change({ ...state, legato: e.target.checked })}/> Legato: retain the previous clip’s position</label>
      {state.mode === 'gate' && <p>Hold the clip’s Play button with a pointer, Space or Enter. Releasing stops on its launch grid; releasing before the start cancels it.</p>}
      {state.mode === 'repeat' && <p>Hold Play with a pointer, Space or Enter to restart on each launch-grid interval. Releasing ends the repeats and lets the current pass continue. Immediately uses a one-beat repeat interval. Repeats restart from the beginning even with Legato enabled.</p>}
      <label className="clip-launch-switch"><input type="checkbox" checked={!!follow} onChange={e => change({ ...state, follow: e.target.checked ? { ...defaultClipFollow } : undefined })}/> Follow actions</label>
      {follow && <>
        <FollowActionFields value={follow} targets={targets} change={follow => change({ ...state, follow })}/>
        <p>Actions affect this track’s connected group of clips; empty cells separate groups. Jump can reach any populated clip on this track. Keep playing ends the follow sequence until the next launch. The same seed and performance order repeat the same choices. Capture the launches to preserve the result in Arrange.</p>
      </>}
      <button type="button" disabled={!value} onClick={() => change(undefined)}>Reset launch settings</button>
    </fieldset>
  </details>;
}
