import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SynthEngine } from '../audio';
import { liveSession } from './live';
import { nativeProgramId, type NativeProgram } from './program';

export function LiveNativePanel({
  engine,
  kind,
  parameters,
  native,
}: {
  engine: SynthEngine;
  kind: 'instrument' | 'effect';
  parameters: Record<string, number>;
  native?: { id: string; program?: NativeProgram; supported: boolean };
}) {
  const live = liveSession(engine),
    state = useSyncExternalStore(live.subscribe, live.read);
  const [buffer, setBuffer] = useState('512:3'),
    [mpe, setMpe] = useState(false),
    [split, setSplit] = useState(false);
  const [frames, lead] = buffer.split(':').map(Number);
  const running = state.mode === 'running';
  const identity = native ? native.id + (native.program ? nativeProgramId(native.program) : '') : '';
  const previous = useRef(identity);
  useEffect(() => {
    if (previous.current !== identity) live.stop('The native program changed. Restart monitoring to hear it.');
    previous.current = identity;
  }, [identity, live]);
  const unsupportedProgram = !!native?.program && !native.supported;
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
          <select
            value={state.mode === 'off' ? buffer : state.frames + ':' + state.lead}
            onChange={(e) => setBuffer(e.target.value)}
          >
            <option value="256:3">Low latency · 768 frames</option>
            <option value="512:3">Responsive · 1,536 frames</option>
            <option value="1024:4">Balanced · 4,096 frames</option>
            <option value="2048:6">Large · 12,288 frames</option>
          </select>
        </label>
        {kind === 'effect' && (
          <label>
            Effect input
            <select
              value={(state.mode === 'off' ? split : state.split) ? 'played' : 'master'}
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
              value={(state.mode === 'off' ? mpe : state.mpe) ? 'mpe' : 'standard'}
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
        disabled={state.mode === 'off' && unsupportedProgram}
        onClick={() =>
          state.mode === 'off'
            ? void live.start(kind, frames, lead, mpe, { ...parameters }, split, native)
            : live.stop()
        }
      >
        {state.mode === 'off'
          ? 'Start live monitoring'
          : state.mode === 'starting'
            ? 'Cancel live startup'
            : 'Stop live monitoring'}
      </button>
      {unsupportedProgram && <p role="status">Launch the current desktop companion to restore this saved native program.</p>}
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
          <dt>Processed blocks</dt>
          <dd data-live-blocks>{state.blocks}</dd>
          <dt>Control updates applied</dt>
          <dd data-live-edits>{state.edits}</dd>
          <dt>Native peak</dt>
          <dd>{state.peak > 0 ? (20 * Math.log10(state.peak)).toFixed(1) + ' dBFS' : 'Silent'}</dd>
        </dl>
      )}
      <p>
        Adjust the plug-in parameters below while you play. Choose a larger buffer if you hear
        interruptions. Panic restores the browser mix.
      </p>
    </details>
  );
}
