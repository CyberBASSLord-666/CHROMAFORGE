import { recordedControl } from '../model/recordedPatch';
import { useState, useSyncExternalStore } from 'react';
import { Cable, Radio, Trash2 } from 'lucide-react';
import { ControllerCheckPanel } from './ControllerCheckPanel';
import { ReturnPathPanel } from './ReturnPathPanel';
import { MpeFingerboard } from './MpeFingerboard';
import { CONTROL_LABELS, CONTROL_TARGETS, type ControlTarget } from '../model/types';
import { type MidiManager, type MidiStatus } from './manager';
import { workspaceRecoveryURL } from '../workspace';
import './midi.css';

const STATUS: Record<MidiStatus, string> = {
  idle: 'Disconnected',
  requesting: 'Requesting permission',
  opening: 'Opening input',
  connected: 'Connected',
  empty: 'No devices detected',
  missing: 'Device disconnected',
  denied: 'Permission denied',
  blocked: 'MIDI blocked',
  unsupported: 'Browser unsupported',
  insecure: 'Secure context required',
  error: 'Connection failed',
};

export function MidiPanel({
  manager,
  recorded = false,
}: {
  manager: MidiManager;
  recorded?: boolean;
}) {
  const s = useSyncExternalStore(manager.subscribe, manager.getSnapshot);
  const out = useSyncExternalStore(manager.output.subscribe, manager.output.snapshot);
  const timing = useSyncExternalStore(manager.inputClock.subscribe, manager.inputClock.snapshot);
  const [target, setTarget] = useState<ControlTarget>('heat');
  const blocked =
    s.status === 'blocked' ||
    s.status === 'denied' ||
    s.status === 'insecure' ||
    s.status === 'unsupported';
  const busy = s.status === 'requesting' || s.status === 'opening';
  return (
    <div className="midi-panel">
      <section className="midi-status-box">
        <div className="midi-status-title">
          <Cable size={18} aria-hidden="true" />
          <strong>
            {s.status === 'empty' && out.available.length
              ? 'No input devices detected'
              : STATUS[s.status]}
          </strong>
          <span
            className={'midi-pulse' + (s.activity ? ' active' : '')}
            title="Incoming MIDI activity"
            aria-hidden="true"
          />
          {s.status === 'connected' && (
            <small>{s.received ? 'INPUT ACTIVE' : 'WAITING FOR INPUT'}</small>
          )}
        </div>
        <p role="status">{s.message}</p>
        {s.status !== 'connected' && (
          <button
            type="button"
            className="midi-connect"
            disabled={busy}
            onClick={() => void manager.connect()}
          >
            <Cable size={15} />
            {busy
              ? 'Connecting…'
              : ['idle', 'empty', 'missing'].includes(s.status)
                ? 'Connect MIDI'
                : 'Retry connection'}
          </button>
        )}
        {blocked && window.self !== window.top && (
          <a href={workspaceRecoveryURL(window.location.href)} target="_blank" rel="noopener noreferrer">
            Open instrument in a new tab ↗
          </a>
        )}
      </section>
      <div className="midi-routing">
        <label>
          Input device
          <select
            value={s.selectedId ?? ''}
            disabled={!s.inputs.length}
            onChange={(e) => manager.selectInput(e.target.value)}
          >
            {!s.selectedId && <option value="">Choose an input</option>}
            {s.selectedId && !s.inputs.some((p) => p.id === s.selectedId) && (
              <option value={s.selectedId}>{s.deviceName || 'Saved input'} (offline)</option>
            )}
            {s.inputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Listen on
          <select
            disabled={s.mpe.mode !== 'standard'}
            value={s.channel}
            onChange={(e) => manager.setChannel(Number(e.target.value))}
          >
            <option value={0}>All channels</option>
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i} value={i + 1}>
                Channel {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="midi-output">
        <summary>Per-note expression (MPE)</summary>
        <p>
          For a regular keyboard, leave Standard MIDI selected. If your controller supports MPE,
          enable MPE on it and choose the matching zone here. Hold two notes, then slide or press
          one finger.
        </p>
        <div className="midi-routing">
          <label>
            Expression mode
            <select
              value={s.mpe.mode}
              disabled={!s.selectedId}
              onChange={(e) => manager.setMpe({ mode: e.target.value as typeof s.mpe.mode })}
            >
              <option value="standard">Standard MIDI</option>
              <option value="lower">Lower zone · manager channel 1</option>
              <option value="upper">Upper zone · manager channel 16</option>
              <option value="auto">Follow controller zone messages</option>
            </select>
          </label>
          {(s.mpe.mode === 'lower' || s.mpe.mode === 'upper') && (
            <>
              <label>
                Member channels
                <select
                  value={s.mpe.members}
                  onChange={(e) => manager.setMpe({ members: Number(e.target.value) })}
                >
                  {Array.from({ length: 15 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              {(['memberRange', 'managerRange'] as const).map((key) => (
                <label key={key}>
                  {key === 'memberRange' ? 'Finger' : 'Manager'} bend range
                  <select
                    value={s.mpe[key]}
                    onChange={(e) => manager.setMpe({ [key]: Number(e.target.value) })}
                  >
                    {Array.from({ length: 97 }, (_, i) => (
                      <option key={i} value={i}>
                        {i} semitones
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </>
          )}
        </div>
        {s.mpe.mode !== 'standard' && (
          <p role="status">
            {s.zones.length
              ? s.zones
                  .map(
                    (z) =>
                      (z.side === 'lower' ? 'Lower' : 'Upper') +
                      ' zone · ' +
                      z.members +
                      ' members · finger ±' +
                      z.memberRange +
                      ' / manager ±' +
                      z.managerRange +
                      ' semitones',
                  )
                  .join(' | ')
              : 'Waiting for your controller to announce an MPE zone. Choose Lower or Upper for a manual setup.'}
          </p>
        )}
        <p>
          Finger pitch bends one note. Pressure opens its filter. Slide (CC74) changes its
          brightness. Record or overdub the phrase to keep those movements. Manager-channel sustain
          affects the full zone. Each input remembers its setup.
        </p>
        <MpeFingerboard manager={manager} />
      </details>
      {s.mpe.mode === 'standard' &&
      s.received &&
      s.channel &&
      s.lastChannel &&
      s.channel !== s.lastChannel ? (
        <p className="midi-notice">
          Incoming messages are on channel {s.lastChannel}. Choose that channel or All channels to
          hear them.
        </p>
      ) : null}
      <details className="midi-output">
        <summary>External MIDI output</summary>
        <p>
          Start audio and choose an output to play an external instrument from the onscreen keys,
          computer keyboard and chord pads. The port receives your original key gestures, sustain,
          bend, modulation and pressure. Hardware input, arpeggiator steps and song playback stay
          local.
        </p>
        <div className="midi-routing">
          <label>
            Send local keys to
            <select
              aria-label="Send local keys to"
              value={out.selected}
              disabled={!out.available.length}
              onChange={(e) => void manager.output.select(e.target.value)}
            >
              <option value="">Off</option>
              {out.available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Output channel
            <select
              value={out.channel}
              onChange={(e) => manager.output.setChannel(Number(e.target.value))}
            >
              {Array.from({ length: 16 }, (_, i) => (
                <option key={i} value={i + 1}>
                  Channel {i + 1}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p role="status">
          {!out.available.length && out.message === 'Output is off.'
            ? s.status === 'connected' || s.status === 'empty' || s.status === 'missing'
              ? 'No system MIDI outputs detected.'
              : 'Connect MIDI to list available system outputs.'
            : out.message}
        </p>
        <label className="clock-checkbox">
          <input
            type="checkbox"
            disabled={!out.selected || out.opening}
            checked={out.sendClock}
            onChange={(e) => manager.setSendClock(e.target.checked)}
          />
          Send Studio arrangement clock
        </label>
        <p>
          Send 24 timing pulses per quarter note with Start, section-position Continue and Stop.
          Clock follows the arrangement tempo map. Audio renders, scene launches and incoming clocks
          stay local.
        </p>
      </details>
      <details className="midi-output">
        <summary>Incoming clock and remote transport</summary>
        <p>
          {timing.active ? 'Timing pulses arriving' : 'Waiting for timing pulses'} ·{' '}
          {timing.bpm === null ? 'Tempo unmeasured' : timing.bpm.toFixed(2) + ' BPM'} ·{' '}
          {timing.jitterMs === null
            ? 'Jitter unmeasured'
            : timing.jitterMs.toFixed(2) + ' ms RMS jitter'}{' '}
          · {timing.rejected} rejected interval{timing.rejected === 1 ? '' : 's'}.
        </p>
        <p>
          {timing.running ? 'External transport running' : 'External transport stopped'} · beat{' '}
          {Number(timing.beat.toFixed(2))}
        </p>
        <label className="clock-checkbox">
          <input
            type="checkbox"
            disabled={s.status !== 'connected'}
            checked={timing.follow}
            onChange={(e) => manager.setRemoteTransport(e.target.checked)}
          />
          Remote-control Studio transport
        </label>
        <p>
          Start audio first. Accept Start, Stop and Continue at an arrangement section start from
          the selected input. Studio keeps its own tempo map. Enabling remote control turns off
          outgoing clock.
        </p>
        {timing.notice && <p role="status">{timing.notice}</p>}
      </details>
      <ControllerCheckPanel manager={manager} connected={s.status === 'connected'} />
      <ReturnPathPanel manager={manager} />
      <section className="midi-learn">
        <h3>MIDI Learn</h3>
        <p>Choose a sound control, press Learn, then move a knob or fader on your controller.</p>
        <div className="midi-learn-actions">
          <label>
            Sound control
            <select
              value={target}
              onChange={(e) => {
                setTarget(e.target.value as ControlTarget);
                manager.learn(null);
              }}
            >
              {CONTROL_TARGETS.filter((k) => !recorded || recordedControl(k)).map((k) => (
                <option key={k} value={k}>
                  {CONTROL_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={s.status !== 'connected'}
            aria-pressed={s.learning !== null}
            onClick={() => manager.learn(s.learning ? null : target)}
          >
            <Radio size={15} />
            {s.learning ? 'Cancel learn' : 'Learn'}
          </button>
        </div>
        <p role="status">
          {s.learning
            ? 'Waiting for a controller movement to assign ' + CONTROL_LABELS[s.learning] + '…'
            : s.waitingForPickup
              ? 'Move through the current ' +
                CONTROL_LABELS[s.waitingForPickup] +
                ' value for pickup.'
              : ''}
        </p>
      </section>
      {s.bindings.length > 0 && (
        <section className="midi-bindings" aria-label="Device assignments">
          <h3>Device assignments</h3>
          {s.bindings.map((b) => (
            <div key={b.target} className="midi-binding">
              <div className="midi-binding-head">
                <strong>
                  {CONTROL_LABELS[b.target]}
                  {recorded && !recordedControl(b.target) ? ' · synth only' : ''}
                </strong>
                <span>
                  CC {b.cc} · Ch {b.channel}
                </span>
                <button
                  type="button"
                  aria-label={'Clear ' + CONTROL_LABELS[b.target] + ' assignment'}
                  title="Clear assignment"
                  onClick={() => manager.clearBinding(b.target)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div className="midi-binding-opts">
                <label>
                  Min %
                  <input
                    type="number"
                    min={0}
                    max={Math.round(100 * b.max) - 1}
                    step={1}
                    aria-label={CONTROL_LABELS[b.target] + ' minimum percent'}
                    value={Math.round(100 * b.min)}
                    onChange={(e) => {
                      if (e.target.value)
                        manager.updateBinding(b.target, { min: e.target.valueAsNumber / 100 });
                    }}
                  />
                </label>
                <label>
                  Max %
                  <input
                    type="number"
                    min={Math.round(100 * b.min) + 1}
                    max={100}
                    step={1}
                    aria-label={CONTROL_LABELS[b.target] + ' maximum percent'}
                    value={Math.round(100 * b.max)}
                    onChange={(e) => {
                      if (e.target.value)
                        manager.updateBinding(b.target, { max: e.target.valueAsNumber / 100 });
                    }}
                  />
                </label>
                <label className="midi-check">
                  <input
                    type="checkbox"
                    checked={b.inverted}
                    onChange={(e) =>
                      manager.updateBinding(b.target, { inverted: e.target.checked })
                    }
                  />
                  Invert
                </label>
                <label
                  className="midi-check"
                  title="Wait until the physical control reaches the current software value."
                >
                  <input
                    type="checkbox"
                    checked={b.pickup}
                    onChange={(e) => manager.updateBinding(b.target, { pickup: e.target.checked })}
                  />
                  Pickup
                </label>
              </div>
            </div>
          ))}
        </section>
      )}
      {s.storageWarning && (
        <p className="midi-notice" role="status">
          {s.storageWarning}
        </p>
      )}
    </div>
  );
}
