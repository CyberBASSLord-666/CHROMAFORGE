import { useSyncExternalStore } from 'react';
import type { MidiManager } from '../midi/manager';
import type { StudioTrack } from './model';
import type { MidiDestination } from './midiDestination';
export function TrackMidiPanel({
  track,
  midi,
  change,
}: {
  track: StudioTrack;
  midi: MidiManager;
  change: (route?: MidiDestination) => void;
}) {
  const ports = useSyncExternalStore(midi.output.subscribe, midi.output.snapshot);
  const status = useSyncExternalStore(midi.output.studio.subscribe, midi.output.studio.snapshot)[
    track.id
  ];
  const input = useSyncExternalStore(midi.subscribe, midi.getSnapshot);
  const route = track.midiOut,
    found = ports.available.find((p) => p.id === route?.portId);
  const armed = status?.state === 'armed',
    opening = status?.state === 'opening';
  return (
    <details className="track-midi-panel">
      <summary>Hardware MIDI output{armed ? ' · armed' : ''}</summary>
      <p>
        Send this phrase to an external instrument during Arrange playback. The local synth keeps
        playing. Set its Mixer level to 0% to hear just the hardware. Record the hardware’s audio return into Timeline for a WAV export.
      </p>
      <div className="studio-actions">
        <label>
          Track MIDI destination
          <select
            aria-label="Track MIDI destination"
            value={route?.portId ?? ''}
            onChange={(e) => {
              const dest = ports.available.find((p) => p.id === e.currentTarget.value);
              change(
                dest
                  ? { portId: dest.id, portName: dest.name, channel: route?.channel ?? 1, ...(route?.mpe ? {mpe:true} : {}) }
                  : undefined,
              );
            }}
          >
            <option value="">No external output</option>
            {route && !found && (
              <option value={route.portId}>{route.portName} · unavailable</option>
            )}
            {ports.available.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {route && (
          <label>
            Track MIDI channel
            <select
              aria-label="Track MIDI channel"
              value={route.mpe ? 'mpe' : route.channel}
              onChange={(e) => {
                const mode = e.currentTarget.value;
                change({ ...route, mpe: mode === 'mpe', channel: mode === 'mpe' ? 1 : Number(mode) });
              }}
            >
              <option value="mpe">MPE lower zone · entire port</option>
              {Array.from({ length: 16 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {!ports.available.length && (
          <button onClick={() => void midi.connect()}>Find MIDI outputs</button>
        )}
        {route && (
          <button
            disabled={!found && !armed && !opening}
            aria-pressed={armed}
            onClick={() =>
              armed || opening
                ? midi.output.studio.disarm(track.id)
                : void midi.output.studio.arm(track.id)
            }
          >
            {armed
              ? 'Disarm external track'
              : opening
                ? 'Cancel arming external track'
                : 'Arm external track'}
          </button>
        )}
      </div>
      <small role="status">
        {!ports.available.length
          ? input.status === 'requesting'
            ? 'Requesting MIDI access…'
            : ['denied', 'unsupported', 'insecure', 'blocked', 'error'].includes(input.status)
              ? input.message
              : status?.message.includes('disconnected')
                ? status.message
                : 'No MIDI output available. Connect MIDI and check the device.'
          : (status?.message ?? 'Choose a device and arm this track when you want to send.')}
      </small>
      {route && (
        <small>
          Arm again after reopening a project or reconnecting a device. Each hardware track needs
          its own output channel. Choose MPE lower zone for independent pitch, pressure and slide on up to 15 simultaneous notes. Dedicate the entire output port to this track.
        </small>
      )}
    </details>
  );
}
