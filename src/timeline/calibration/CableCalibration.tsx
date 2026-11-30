import { useEffect, useRef, useState } from 'react';
import {
  measureCable,
  selectOutput,
  sink,
  storeCalibration,
  type Calibration,
  type RoutedContext,
} from './route';
interface Props {
  input: string;
  outputs: MediaDeviceInfo[];
  available: boolean;
  playing: boolean;
  context: () => Promise<AudioContext>;
  destination: () => AudioNode | undefined;
  active?: { ctx: RoutedContext; id: string };
  saved?: Calibration;
  onRoute: (ctx: RoutedContext, id: string) => void;
  onBusy: (busy: boolean) => void;
  onSaved: (value: Calibration) => void;
  refresh: () => Promise<void>;
  onPanic?: (cb: () => void) => () => void;
}
function explainRouteError(error: unknown) {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Audio device permission denied. Allow microphone and output access for this site in a standalone tab, then retry.';
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'The selected interface is unavailable. Reconnect it, refresh the devices and choose its named input and output.';
      case 'NotReadableError':
        return 'The interface could not be opened. Check the cable and close other applications using the input before retrying.';
      case 'QuotaExceededError':
        return 'The measurement could not be saved because browser storage is full. Free some space and retry.';
    }
  }
  return error instanceof Error ? error.message : String(error);
}
export function CableCalibration(p: Props) {
  const [output, setOutput] = useState(''),
    [inputChannel, setInputChannel] = useState(0),
    [outputChannel, setOutputChannel] = useState(0);
  const [granted, setGranted] = useState<MediaDeviceInfo>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const controller = useRef<AbortController | null>(null),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => p.onPanic?.(() => controller.current?.abort()), [p.onPanic]);
  useEffect(() => {
    const cancel = () => {
      if (document.hidden) controller.current?.abort();
    };
    document.addEventListener('visibilitychange', cancel);
    const leave = () => controller.current?.abort();
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', cancel);
      window.removeEventListener('pagehide', leave);
    };
  }, []);
  async function run(action: (signal: AbortSignal) => Promise<string>) {
    if (controller.current || !p.available || p.playing) return;
    const c = new AbortController();
    controller.current = c;
    setBusy(true);
    p.onBusy(true);
    setMessage('');
    try {
      const msg = await action(c.signal);
      c.signal.throwIfAborted();
      if (mounted.current) setMessage(msg);
    } catch (e) {
      if (mounted.current)
        setMessage(c.signal.aborted ? 'Calibration cancelled.' : explainRouteError(e));
    } finally {
      controller.current = null;
      if (mounted.current) {
        setBusy(false);
        p.onBusy(false);
      }
    }
  }
  const outputs =
    granted && !p.outputs.some((d) => d.deviceId === granted.deviceId)
      ? [...p.outputs, granted]
      : p.outputs;
  const selected = outputs.find((d) => d.deviceId === output);
  const ready = !!p.active && p.active.id === output && sink(p.active.ctx) === output && !!output;
  const blocked = busy || !p.available || p.playing;
  const choose = async (signal: AbortSignal) => {
    const media = navigator.mediaDevices as MediaDevices & {
      selectAudioOutput?: () => Promise<MediaDeviceInfo>;
    };
    if (!media?.selectAudioOutput) {
      await p.refresh();
      return 'Output list refreshed. Enable and release the microphone input if device names are hidden.';
    }
    const device = await media.selectAudioOutput();
    signal.throwIfAborted();
    setGranted(device);
    setOutput(device.deviceId);
    await p.refresh();
    return 'Output chosen. Activate it to route playback.';
  };
  return (
    <details className="cable-calibration">
      <summary>Calibrate hardware recording delay</summary>
      <p>
        Connect a spare line output to a separate line input with an audio cable. Turn off hardware
        and software input monitoring, lower the output level, and select the named input above.
        Stop playback and release the input before measuring.
      </p>
      <label>
        Calibration playback output
        <select
          value={output}
          disabled={blocked}
          onChange={(e) => {
            setOutput(e.target.value);
            setMessage('');
          }}
        >
          <option value="">System default</option>
          {outputs.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || 'Output ' + (i + 1)}
            </option>
          ))}
        </select>
      </label>
      <div className="studio-actions">
        <button disabled={blocked} onClick={() => void run(choose)}>
          Choose or refresh outputs
        </button>
        <button
          disabled={blocked}
          onClick={() =>
            void run(async (signal) => {
              const ctx = (await p.context()) as RoutedContext;
              signal.throwIfAborted();
              if (output) await selectOutput(ctx, output);
              else {
                if (!ctx.setSinkId) throw Error('Output selection is unavailable in this browser.');
                await ctx.setSinkId('');
              }
              signal.throwIfAborted();
              p.onRoute(ctx, output);
              return output
                ? 'Playback routed to ' + (selected?.label || 'selected interface') + '.'
                : 'Playback uses the system default.';
            })
          }
        >
          Activate playback output
        </button>
      </div>
      <label>
        Physical return input channel
        <select
          value={inputChannel}
          disabled={blocked}
          onChange={(e) => setInputChannel(Number(e.target.value))}
        >
          {Array.from({ length: 8 }, (_, i) => (
            <option key={i} value={i}>
              Input {i + 1}
            </option>
          ))}
        </select>
      </label>
      <label>
        Physical send output channel
        <select
          value={outputChannel}
          disabled={blocked}
          onChange={(e) => setOutputChannel(Number(e.target.value))}
        >
          <option value={0}>Output 1 · left</option>
          <option value={1}>Output 2 · right</option>
        </select>
      </label>
      <p>
        Measure sends three short bursts generated below −30 dBFS to the selected side. The input is
        never played back. After measuring, reconnect your instrument and keep the same interface
        and driver buffer settings.
      </p>
      <div className="studio-actions">
        <button
          disabled={blocked || !p.input || !ready}
          onClick={() =>
            void run(async (signal) => {
              const destination = p.destination();
              if (!destination)
                throw Error(
                  'Stop native monitoring and output recording before calibrating through the Timeline master.',
                );
              const c = await measureCable(
                p.active!.ctx,
                p.input,
                output,
                inputChannel,
                outputChannel,
                signal,
                destination,
              );
              signal.throwIfAborted();
              if (p.destination() !== destination)
                throw Error(
                  'The master route changed during measurement. Restore the Timeline master route and retry.',
                );
              storeCalibration(c);
              p.onSaved(c);
              return (
                'Measured and saved ' +
                c.frames +
                ' samples at ' +
                c.rate +
                ' Hz · ' +
                ((c.frames * 1000) / c.rate).toFixed(2) +
                ' ms · three-return spread ' +
                c.spread +
                ' samples.'
              );
            })
          }
        >
          Measure cable round trip
        </button>
        {busy && <button onClick={() => controller.current?.abort()}>Cancel calibration</button>}
      </div>
      <small>
        {p.saved
          ? 'Saved pair · ' + p.saved.frames + ' samples at ' + p.saved.rate + ' Hz.'
          : 'A named input and activated output are required to save a device-pair measurement.'}
      </small>
      <p role="status">{busy ? 'Working on the selected audio route…' : message}</p>
    </details>
  );
}
