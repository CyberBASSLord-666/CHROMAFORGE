import { useState, useSyncExternalStore } from 'react';
import { reportLearnAction } from '../learn/model';
import { mixControls } from './mixTargets';
import { mixKey } from './mixAutomation';
import { applyMixTake, mixAddresses, type MixWriteMode } from './mixCapture';
import type { StudioState } from './model';
import type { StudioPlayback } from './playback';
import './mix-capture.css';

const number = (n: number) => Number(n.toFixed(3));
export function MixCapturePanel({ studio, player, commit }: {
  studio: StudioState;
  player: StudioPlayback;
  commit: (state: StudioState) => void;
}) {
  const recorder = player.mixCapture;
  const state = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot);
  const transport = useSyncExternalStore(player.subscribe, () => player.getSnapshot().mode);
  const sceneMode = useSyncExternalStore(player.sceneCapture.subscribe,
    () => player.sceneCapture.getSnapshot().mode);
  const [mode, setMode] = useState<MixWriteMode>('latch');
  const [selected, select] = useState('all');
  const [notice, setNotice] = useState('');
  const addresses = mixAddresses(studio);
  const chosen = addresses.find((address) => mixKey(address) === selected);
  const label = (address: (typeof addresses)[number]) =>
    (address.trackId ? (studio.tracks.find((track) => track.id === address.trackId)?.name ?? 'Track') + ' · ' : '') +
    mixControls[address.target].label;
  const canStart = transport === 'arrangement' || (transport === 'scene' && sceneMode === 'recording');
  const session = state.transport === 'scene';
  return <details className="mix-capture">
    <summary>Record mixer gestures {state.mode !== 'idle' &&
      <strong>{state.mode === 'review' ? 'Take ready' : 'Recording'}</strong>}</summary>
    <p>Move the mixer’s level, pan, send, return, crossfader or channel controls during playback.
      Latch starts a lane on its first movement and holds it until you finish.
      Write records the selected lane immediately. Your original mix remains available until you apply the take.</p>
    <div className="mix-capture-controls">
      <label>Recording mode
        <select aria-label="Mixer capture mode" value={mode} disabled={state.mode !== 'idle'}
          onChange={(event) => {
            const next = event.target.value as MixWriteMode;
            setMode(next);
            if (next === 'write' && selected === 'all') select('masterGain/');
          }}>
          <option value="latch">Latch · start when moved</option>
          <option value="write">Write · start immediately</option>
        </select>
      </label>
      <label>Record controls
        <select aria-label="Mixer capture controls" value={selected}
          disabled={state.mode !== 'idle'} onChange={(event) => select(event.target.value)}>
          {mode === 'latch' && <option value="all">All moved controls</option>}
          {addresses.map((address) => <option key={mixKey(address)} value={mixKey(address)}>
            {label(address)}</option>)}
        </select>
      </label>
    </div>
    <div className="studio-actions">
      {state.mode === 'idle' && <button disabled={!canStart || (selected !== 'all' && !chosen)}
        onClick={() => {
          setNotice('');
          try { player.startMixCapture({ mode, ...(chosen ? { addresses: [chosen] } : {}) }); }
          catch (error) { setNotice((error as Error).message); }
        }}>Start mixer capture</button>}
      {state.mode === 'recording' && <button onClick={() => {
        if (session) player.stop();
        else player.finishMixCapture();
      }}>{session ? 'Finish scene and mixer capture' : 'Finish mixer capture'}</button>}
      {state.mode === 'review' && !session && <button onClick={() => {
        setNotice('');
        try {
          if (recorder.source !== studio) throw Error('The song changed. Discard this take and record again.');
          const next = applyMixTake(studio, state.take!);
          player.stop();
          commit(next);
          recorder.discard();
          reportLearnAction('mix-capture-applied');
          setNotice('Mixer take applied. Play the arrangement to hear it. Undo Studio edit removes this entire pass.');
        } catch (error) { setNotice((error as Error).message); }
      }}>Apply mixer take</button>}
      {state.mode !== 'idle' && <button onClick={() => {
        player.discardMixCapture();
        setNotice('Mixer take discarded. The original mix is restored.');
      }}>Discard mixer take</button>}
    </div>
    {state.mode === 'idle' && !canStart && <small>
      Play Arrange to record an existing song. For a Session performance, arm scene capture while stopped,
      launch a scene or clip, then start mixer capture. Both takes will append together.
    </small>}
    {state.mode === 'recording' && <small>
      {state.lanes} {state.lanes === 1 ? 'lane' : 'lanes'} recording.
      {' '}Existing envelopes on these lanes yield to your controls. Configure instruments, effects and routing before the pass.
    </small>}
    {state.mode === 'review' && state.take && <>
      <p>Recorded from beat {number(state.take.start)} to {number(state.take.end)} · {state.lanes}
        {' '}{state.lanes === 1 ? 'lane' : 'lanes'} · {state.points} points.
        {' '}Automation outside each recorded interval is preserved.</p>
      <ul className="mix-capture-lanes">
        {state.take.lanes.map((lane) => <li key={mixKey(lane)}>
          <strong>{label(lane)}</strong>
          <span>Beat {number(lane.points[0].beat)}–{number(state.take!.end)} · {lane.points.length} points</span>
        </li>)}
      </ul>
      {session && <p>Use <strong>Append captured take</strong> in scene capture to add these gestures
        and the clip launches to Arrange as one undoable edit.</p>}
    </>}
    <p role="status">{notice || state.message || (state.mode === 'recording' ? 'Recording mixer gestures.' : '')}</p>
  </details>;
}
