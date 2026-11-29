import type { SynthEngine } from '../audio';
import { localPlugin } from './session';

type Mode = 'off' | 'starting' | 'running';
interface Status {
  mode: Mode;
  message: string;
  frames: number;
  rate: number;
  lead: number;
  latency: number;
  bypass: boolean;
  roundTrip: number;
  underruns: number;
  peak: number;
}
const idle: Status = {
  mode: 'off',
  message: '',
  frames: 0,
  rate: 0,
  lead: 0,
  latency: 0,
  bypass: false,
  roundTrip: 0,
  underruns: 0,
  peak: 0,
};
const modules = new WeakMap<AudioContext, Promise<void>>();
type Block = { sequence: number; packet: ArrayBuffer; underruns: number };
class LiveNative {
  private state: Status = idle;
  private listeners = new Set<() => void>();
  private controller?: AbortController;
  private route?: () => void;
  private node?: AudioWorkletNode;
  private session = '';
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
    if (this.session) void this.release(this.session);
    this.session = '';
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
  ) {
    if (this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    this.update({ ...idle, mode: 'starting', message: 'Opening the live plug-in…' });
    this.stopListener = this.engine.onPanic(() => this.stop('Panic cleared the live plug-in.'));
    window.addEventListener('pagehide', this.pagehide);
    try {
      await this.engine.start();
      const ctx = this.engine.mixContext;
      let module = modules.get(ctx);
      if (!module) {
        module = ctx.audioWorklet.addModule(new URL('./live-processor.js', import.meta.url).href);
        modules.set(ctx, module);
        module.catch(() => modules.delete(ctx));
      }
      await module;
      controller.signal.throwIfAborted();
      // An aborted browser request cannot learn the server ID. The desktop also expires idle sessions.
      const start = await localPlugin('live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sampleRate: ctx.sampleRate, frames, parameters }),
        signal: controller.signal,
      });
      const { id, latencyFrames: latency } = await start.json();
      if (
        typeof id !== 'string' ||
        !id ||
        !Number.isSafeInteger(latency) ||
        latency < 0 ||
        latency > 2 * ctx.sampleRate
      )
        throw Error('The desktop returned invalid timing information.');
      if (controller.signal.aborted) {
        void this.release(id);
        return;
      }
      this.session = id;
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
      let active = false,
        last = 0,
        recentPeak = 0;
      const queue: Block[] = [];
      const send = async () => {
        if (active) return;
        active = true;
        try {
          while (queue.length && !controller.signal.aborted) {
            const block = queue.shift()!;
            const began = performance.now();
            const response = await localPlugin('live/block', {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream', 'X-Chromaforge-Live': id },
              body: block.packet,
              signal: controller.signal,
            });
            const raw = await response.arrayBuffer();
            if (controller.signal.aborted) return;
            if (
              raw.byteLength !== 4 + frames * 8 ||
              new DataView(raw).getUint32(0, true) !== block.sequence
            )
              throw Error('The native return lost synchronization.');
            const pcm = raw.slice(4);
            for (const sample of new Float32Array(pcm))
              recentPeak = Math.max(recentPeak, Math.abs(sample));
            node.port.postMessage({ type: 'audio', pcm, sequence: block.sequence }, [pcm]);
            const now = performance.now();
            if (now - last > 250) {
              this.update({ roundTrip: now - began, underruns: block.underruns, peak: recentPeak });
              last = now;
              recentPeak = 0;
            }
          }
        } catch (e) {
          if (!controller.signal.aborted)
            this.stop(e instanceof Error ? e.message : 'The live connection ended.');
        } finally {
          active = false;
        }
      };
      node.port.onmessage = ({ data }) => {
        if (controller.signal.aborted) return;
        if (data.type === 'failure' || queue.length >= lead + 2) {
          this.stop(
            'Live processing missed its audio deadline. Try a larger buffer or a lighter plug-in.',
          );
          return;
        }
        if (data.type === 'block') {
          queue.push(data);
          void send();
        }
      };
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
