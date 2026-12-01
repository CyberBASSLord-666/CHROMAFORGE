import type { SynthEngine } from '../audio';
import { localPlugin, openLiveTransport, loadLiveProcessor, reserveNativeMonitor } from './session';
import type { NativeProgram } from './program';

type Mode = 'off' | 'starting' | 'running';
interface Status {
  mode: Mode;
  message: string;
  frames: number;
  rate: number;
  split: boolean;
  mpe: boolean;
  lead: number;
  latency: number;
  bypass: boolean;
  roundTrip: number;
  underruns: number;
  blocks: number;
  edits: number;
  peak: number;
}
const idle: Status = {
  mode: 'off',
  message: '',
  frames: 0,
  rate: 0,
  split: false,
  mpe: false,
  lead: 0,
  latency: 0,
  bypass: false,
  roundTrip: 0,
  underruns: 0,
  blocks: 0,
  edits: 0,
  peak: 0,
};
class LiveNative {
  private state: Status = idle;
  private listeners = new Set<() => void>();
  private controller?: AbortController;
  private route?: () => void;
  private node?: AudioWorkletNode;
  private reservation?: ReturnType<typeof reserveNativeMonitor>;
  private session = '';
  private opening?: Promise<{ id: string; latencyFrames: number }>;
  private closing: Promise<unknown> = Promise.resolve();
  private overrides: Record<string, number> = {};
  private transport?: Worker;
  currentParameters() {
    return this.controller ? { ...this.overrides } : {};
  }
  setControls(next: Record<string, number>, defaults: { id: string; value: number }[]) {
    if (this.state.mode !== 'running') return;
    const delta: Record<string, number> = {};
    for (const control of defaults) {
      const target = next[control.id] ?? control.value;
      if (target !== (this.overrides[control.id] ?? control.value)) delta[control.id] = target;
    }
    if (Object.keys(delta).length) this.transport?.postMessage({ type: 'controls', delta });
    this.overrides = { ...next };
  }
  private stopListener?: () => void;
  constructor(private engine: SynthEngine) {}
  read = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(patch: Partial<Status>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  bypass(value: boolean) {
    if (this.state.mode !== 'running') return;
    this.node?.port.postMessage({ type: 'bypass', value });
    this.update({ bypass: value });
  }
  private release(key: string) {
    return localPlugin('live/stop', {
      method: 'POST',
      headers: { 'X-Chromaforge-Live': key },
      body: '',
      keepalive: true,
    }).catch(() => {});
  }
  stop = (message = 'Live monitoring stopped. The browser mix is restored.') => {
    if (!this.controller) return;
    this.controller.abort();
    this.controller = undefined;
    this.stopListener?.();
    this.stopListener = undefined;
    window.removeEventListener('pagehide', this.pagehide);
    this.route?.();
    this.route = undefined;
    if (this.node) {
      this.node.port.postMessage({ type: 'stop' });
      this.node.port.onmessage = null;
      this.node.port.close();
      this.node.onprocessorerror = null;
      this.node.disconnect();
      this.node = undefined;
    }
    if (this.session) this.closing = this.release(this.session);
    else if (this.opening)
      this.closing = this.opening.then(({ id }) => this.release(id)).catch(() => {});
    this.reservation?.release(this.closing);
    this.reservation = undefined;
    this.opening = undefined;
    this.session = '';
    this.transport?.terminate();
    this.transport = undefined;
    this.overrides = {};
    this.update({ ...idle, message });
  };
  private pagehide = () => this.stop();
  async start(
    kind: 'instrument' | 'effect',
    frames: number,
    lead: number,
    mpe: boolean,
    parameters: Record<string, number>,
    split = false,
    native?: { id: string; program?: NativeProgram },
  ) {
    if (this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    this.update({
      ...idle,
      frames,
      lead,
      split,
      mpe,
      mode: 'starting',
      message: 'Opening the live plug-in…',
    });
    this.stopListener = this.engine.onPanic(() => this.stop('Panic cleared the live plug-in.'));
    window.addEventListener('pagehide', this.pagehide);
    try {
      this.reservation = reserveNativeMonitor(this.engine);
      const previous = this.reservation.previous;
      await this.engine.start();
      controller.signal.throwIfAborted();
      const ctx = this.engine.mixContext;
      const removePanic = this.stopListener;
      const audioState = () => {
        if (ctx.state !== 'running') this.stop('Audio was interrupted. Resume audio and restart the native monitor.');
      };
      ctx.addEventListener('statechange', audioState);
      this.stopListener = () => { removePanic?.(); ctx.removeEventListener('statechange', audioState); };
      await Promise.all([loadLiveProcessor(ctx), previous, this.closing]);
      controller.signal.throwIfAborted();
      // Complete startup even after Cancel so the leased worker can be released before a restart.
      this.opening = localPlugin('live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleRate: ctx.sampleRate, frames, parameters,
          ...(native ? { pluginId: native.id, program: native.program } : {}) }),
      }).then((response) => response.json());
      const { id, latencyFrames: latency } = await this.opening;
      if (controller.signal.aborted) return;
      this.opening = undefined;
      if (
        typeof id !== 'string' ||
        !id ||
        !Number.isSafeInteger(latency) ||
        latency < 0 ||
        latency > 2 * ctx.sampleRate
      )
        throw Error('The desktop returned invalid timing information.');
      this.session = id;
      this.overrides = { ...parameters };
      const instrument = kind === 'instrument';
      const node = new AudioWorkletNode(ctx, 'chromaforge-native-return', {
        numberOfInputs: split ? 2 : 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        processorOptions: { frames, lead, latency, instrument, mpe, split },
      });
      this.node = node;
      // Block transfers run on a dedicated worker so view rendering and WAV dialogs cannot stall them.
      const transport = new Worker(new URL('./live.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.transport = transport;
      const channel = new MessageChannel();
      node.port.postMessage({ type: 'bridge', port: channel.port1 }, [channel.port1]);
      const ready = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => this.stop('The native stream did not connect. Reopen the desktop companion.'), 10000);
        const aborted = () => { clearTimeout(timer); reject(controller.signal.reason); };
        controller.signal.addEventListener('abort', aborted, { once: true });
        transport.onerror = (event) =>
          this.stop(event.message || 'The native audio transport stopped. Restart monitoring.');
        transport.onmessage = ({ data }) => {
          if (controller.signal.aborted) return;
          if (data.type === 'ready') {
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', aborted);
            resolve();
          } else if (data.type === 'status') this.update(data.stats);
          else if (data.type === 'error') this.stop(data.message);
        };
      });
      openLiveTransport(transport, channel.port2, id, frames, lead);
      await ready;
      controller.signal.throwIfAborted();
      node.port.postMessage({ type: 'arm' });
      node.onprocessorerror = () => this.stop('Live audio stopped. Restart monitoring.');
      this.route = this.engine.attachNativeReturn(
        node,
        instrument ? 'instrument' : split ? 'played' : 'master',
        (event, at) => {
          if (instrument)
            node.port.postMessage({ type: 'event', event, at: Math.round(at * ctx.sampleRate) });
        },
      );
      this.update({
        mode: 'running',
        frames,
        lead,
        latency,
        rate: ctx.sampleRate,
        message: instrument
          ? 'Play your controller or the virtual keys. Backing parts are aligned with the native instrument.'
          : split
            ? 'The played synth runs through the native effects. Backing parts are delay-compensated.'
            : 'The live master is running through the native effect chain.',
      });
    } catch (e) {
      if (!controller.signal.aborted)
        this.stop(e instanceof Error ? e.message : 'Could not start live monitoring.');
    }
  }
}
const sessions = new WeakMap<SynthEngine, LiveNative>();
export function liveSession(engine: SynthEngine) {
  let session = sessions.get(engine);
  if (!session) {
    session = new LiveNative(engine);
    sessions.set(engine, session);
  }
  return session;
}
