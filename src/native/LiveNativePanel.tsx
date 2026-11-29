import { useState, useSyncExternalStore } from 'react';
import type { SynthEngine } from '../audio';
import { liveSession } from './live';

export function LiveNativePanel({
  engine,
  kind,
  parameters,
}: {
  engine: SynthEngine;
  kind: 'instrument' | 'effect';
  parameters: Record<string, number>;
}) {
  const live = liveSession(engine),
    state = useSyncExternalStore(live.subscribe, live.read);
  const [buffer, setBuffer] = useState('1024:4'),
    [mpe, setMpe] = useState(false),
    [split, setSplit] = useState(false);
  const [frames, lead] = buffer.split(':').map(Number);
  const running = state.mode === 'running';
  return (
    <details className="native-live">
      <summary>Live native monitoring</summary>
      <p>
        {kind === 'instrument'
          ? 'Play the selected desktop instrument with your controller or virtual keys.'
          : 'Hear the live master through the selected desktop effect and its inserts.'}{' '}
        Choose Record WAV to capture the result. The existing print controls make an offline take.
      </p>
      <fieldset disabled={state.mode !== 'off'} className="native-controls">
        <label>
          Live buffer
          <select value={buffer} onChange={(e) => setBuffer(e.target.value)}>
            <option value="512:3">Responsive · 1,536 frames</option>
            <option value="1024:4">Balanced · 4,096 frames</option>
            <option value="2048:6">Large · 12,288 frames</option>
          </select>
        </label>
        {kind === 'effect' && (
          <label>
            Effect input
            <select
              value={split ? 'played' : 'master'}
              onChange={(e) => setSplit(e.target.value === 'played')}
            >
              <option value="master">Entire master mix</option>
              <option value="played">Played synth only · align backing tracks</option>
            </select>
          </label>
        )}
        {kind === 'instrument' && (
          <label>
            MIDI layout
            <select
              value={mpe ? 'mpe' : 'standard'}
              onChange={(e) => setMpe(e.target.value === 'mpe')}
            >
              <option value="standard">Standard instrument</option>
              <option value="mpe">MPE lower zone · 15 members</option>
            </select>
          </label>
        )}
      </fieldset>
      <button
        type="button"
        onClick={() =>
          state.mode === 'off'
            ? void live.start(kind, frames, lead, mpe, { ...parameters }, split)
            : live.stop()
        }
      >
        {state.mode === 'off'
          ? 'Start live monitoring'
          : state.mode === 'starting'
            ? 'Cancel live startup'
            : 'Stop live monitoring'}
      </button>
      {running && (
        <button
          type="button"
          aria-pressed={state.bypass}
          onClick={() => live.bypass(!state.bypass)}
        >
          {kind === 'instrument' ? 'Mute native instrument' : 'Bypass native effects'}
        </button>
      )}
      {state.message && <p role="status">{state.message}</p>}
      {running && (
        <dl aria-label="Native monitor timing">
          <dt>Aligned monitoring delay</dt>
          <dd>
            {(((state.frames * state.lead + state.latency) * 1000) / state.rate).toFixed(1)} ms
          </dd>
          <dt>Plug-in reported delay</dt>
          <dd>{state.latency} frames</dd>
          <dt>Last block round trip</dt>
          <dd>{state.roundTrip.toFixed(1)} ms</dd>
          <dt>Missed blocks</dt>
          <dd>{state.underruns}</dd>
          <dt>Native peak</dt>
          <dd>{state.peak > 0 ? (20 * Math.log10(state.peak)).toFixed(1) + ' dBFS' : 'Silent'}</dd>
        </dl>
      )}
      <p>
        Live monitoring uses the plug-in settings shown when you start. Choose a larger buffer if
        you hear interruptions. Panic restores the browser mix.
      </p>
    </details>
  );
}
