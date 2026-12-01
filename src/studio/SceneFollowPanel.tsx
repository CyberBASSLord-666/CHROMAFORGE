import { reportLearnAction } from '../learn/model';
import { defaultClipFollow, type ClipFollow } from './clipLaunch';
import { FollowActionFields, type FollowTarget } from './ClipLaunchPanel';

export function SceneFollowPanel({ name, value, targets, change, disabled }: {
  name: string; value?: ClipFollow; targets: readonly FollowTarget[];
  change: (value?: ClipFollow) => void; disabled?: boolean;
}) {
  const edit = (next?: ClipFollow) => { change(next); reportLearnAction('scene-follow-edited'); };
  return <details className="clip-launch-settings scene-follow-settings">
    <summary>Scene follow actions</summary>
    <fieldset disabled={disabled}>
      <legend>{name}</legend>
      <label className="clip-launch-switch"><input type="checkbox" checked={!!value} onChange={e => edit(e.target.checked ? { ...defaultClipFollow } : undefined)}/> Enable scene follow actions</label>
      {value && <FollowActionFields scene value={value} targets={targets} change={edit}/>}
      <p>A whole-scene launch starts this timer once. Its action replaces the complete band and takes priority over clip follows at the same beat. Empty scenes provide silence. Keep playing ends the scene’s follow sequence; Stop all clips leaves the clock running. Capture the performance to keep each actual decision.</p>
    </fieldset>
  </details>;
}
