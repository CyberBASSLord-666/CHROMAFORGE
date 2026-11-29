import { useEffect, useState } from 'react';
import { CONTROL_LABELS } from '../model/types';
import { download } from '../ui/Sessions';
import type { ControllerOrigin } from './controllerCheck';
import type { MidiManager } from './manager';

export function ControllerCheckPanel({
  manager,
  connected,
}: {
  manager: MidiManager;
  connected: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<ControllerOrigin>(
    () => manager.controllerCheck.report()?.sourceReportedByMusician ?? 'unspecified',
  );
  const [, refresh] = useState(0);
  const [notice, setNotice] = useState('');
  const check = manager.controllerCheck;
  const running = check.running;
  useEffect(() => {
    if (!open || !running) return;
    const timer = window.setInterval(() => refresh((value) => value + 1), 250);
    return () => window.clearInterval(timer);
  }, [open, running]);
  const report = open ? check.report() : undefined;
  return (
    <details className="midi-output" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Controller check{running ? ' · listening' : ''}</summary>
      <p>
        Check what the selected input sends. Play softly and firmly, release each key, and try the
        pedal and wheels your controller has. You can close the MIDI panel while playing.
      </p>
      <label>
        Input source for this check
        <select
          value={origin}
          disabled={running}
          onChange={(e) => setOrigin(e.target.value as ControllerOrigin)}
        >
          <option value="unspecified">Unspecified</option>
          <option value="external-controller">I am using an external controller</option>
          <option value="virtual-or-simulated">I am using a virtual or simulated input</option>
        </select>
      </label>
      <div className="midi-check-actions">
        <button
          type="button"
          disabled={running || !connected}
          onClick={() => {
            if (manager.startControllerCheck(origin)) {
              setNotice('');
              refresh((value) => value + 1);
            }
          }}
        >
          {report ? 'Start a new controller check' : 'Start controller check'}
        </button>
        {running && (
          <button
            type="button"
            onClick={() => {
              check.stop();
              refresh((value) => value + 1);
            }}
          >
            Finish controller check
          </button>
        )}
      </div>
      {!connected && !report && <p>Connect and select an input to start.</p>}
      {report && (
        <>
          <p>
            <strong>{report.inputName}</strong> ·{' '}
            {report.status === 'running' ? 'Listening' : 'Finished'} · {report.messages} channel
            messages
          </p>
          <ul className="midi-check-readings" aria-label="Observed controller messages">
            <li>
              {report.notes.on} note attacks · {report.notes.paired} paired releases ·{' '}
              {report.notes.stillHeld} awaiting release
            </li>
            <li>
              Velocity {report.notes.velocityRange?.join('–') ?? 'unobserved'} · Channels{' '}
              {report.channels.join(', ') || 'unobserved'}
            </li>
            <li>
              Pedal down {report.controls.sustainDown ? 'observed' : 'unobserved'} · Pedal up{' '}
              {report.controls.sustainUp ? 'observed' : 'unobserved'}
            </li>
            <li>
              CC numbers {report.controls.numbers.join(', ') || 'unobserved'} · Pitch bend{' '}
              {report.controls.pitchBendMessages} · Channel pressure{' '}
              {report.controls.channelPressureMessages} · Poly pressure{' '}
              {report.controls.polyPressureMessages}
            </li>
            <li>
              Learned controls{' '}
              {report.midiLearn.learned.map((item) => CONTROL_LABELS[item.target]).join(', ') ||
                'none'}{' '}
              · Mapped controls moved{' '}
              {report.midiLearn.moved.map((target) => CONTROL_LABELS[target]).join(', ') || 'none'}
            </li>
            <li>
              {report.connection.disconnects} disconnects · {report.connection.reconnects}{' '}
              reconnects · {report.connection.messagesAfterReconnect} messages after reconnect
            </li>
          </ul>
          {running && (
            <p>
              To check reconnection, release your notes, disconnect the controller, reconnect the
              same input and play again.
            </p>
          )}
          {!running && (
            <>
              <p>
                {report.endReason}. The report contains counts and the input name supplied by your
                browser. Your source selection identifies how you connected it.
              </p>
              <button
                type="button"
                onClick={() => {
                  try {
                    download(
                      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
                      'CHROMAFORGE-controller-check-' + report.startedAt.slice(0, 10) + '.json',
                    );
                    setNotice('The controller report is ready in your browser downloads.');
                  } catch {
                    setNotice(
                      'The browser could not prepare the controller report. Try downloading it again.',
                    );
                  }
                }}
              >
                Download controller report
              </button>
            </>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
