import type { SynthEngine } from '../audio';
import { LiveTrackGraph } from '../audio/liveTrackGraph';
import type { StudioPlayback } from '../studio/playback';
import type { StudioTrack } from '../studio/model';
import { localPlugin, loadLiveProcessor, openLiveTransport, reserveNativeMonitor } from './session';
import type { NativeProgram } from './program';
import { compileNativeAutomation } from './automation';

interface Channel {
  trackId: string;
  latencyFrames: number;
  bypass: boolean;
  roundTrip: number;
  underruns: number;
  blocks: number;
  edits: number;
  peak: number;
}
interface Status {
  mode: 'off' | 'starting' | 'running';
  message: string;
  frames: number;
  lead: number;
  rate: number;
  totalFrames: number;
  channels: Channel[];
}
interface Assignment {
  trackId: string;
  parameters: Record<string, number>;
  pluginId?: string;
  program?: NativeProgram;
  defaults?: readonly { id: string; value: number }[];
}
interface Lease {
  id: string;
  maxLatencyFrames: number;
  channels: { id: string; trackId: string; pluginId?: string; latencyFrames: number }[];
}
interface Stream {
  node: AudioWorkletNode;
  worker: Worker;
  parameters: Record<string, number>;
  defaults: readonly { id: string; value: number }[];
  automation: string;
  automatedParameters: string[];
}
const idle: Status = {
  mode: 'off',
  message: '',
  frames: 0,
  lead: 0,
  rate: 0,
  totalFrames: 0,
  channels: [],
};
export function checkRackLease(raw: Lease, requested: readonly Assignment[], rate: number) {
  const ids = new Set(requested.map((t) => t.trackId));
  if (
    !raw ||
    typeof raw.id !== 'string' ||
    !raw.id ||
    !Array.isArray(raw.channels) ||
    raw.channels.length !== requested.length ||
    new Set(raw.channels.map((c) => c?.id)).size !== requested.length ||
    !raw.channels.every(
      (c) =>
        c &&
        typeof c.id === 'string' &&
        c.id.length > 0 &&
        ids.delete(c.trackId) &&
        (!c.pluginId || !requested.find((r) => r.trackId === c.trackId)?.pluginId ||
          c.pluginId === requested.find((r) => r.trackId === c.trackId)?.pluginId) &&
        Number.isInteger(c.latencyFrames) &&
        c.latencyFrames >= 0 &&
        c.latencyFrames <= rate * 2,
    ) ||
    raw.maxLatencyFrames !== Math.max(...raw.channels.map((c) => c.latencyFrames))
  )
    throw Error('The desktop returned invalid rack timing. Reopen the matching companion.');
}

class LiveTrackRack {
  private state: Status = idle;
  private listeners = new Set<() => void>();
  private controller?: AbortController;
  private opening?: Promise<Lease>;
  private reservation?: ReturnType<typeof reserveNativeMonitor>;
  private lease = '';
  private streams = new Map<string, Stream>();
  private releaseGraph?: () => void;
  private releaseClock?: () => void;
  private silent?: GainNode;
  private removeHooks?: () => void;
  private tracks: readonly StudioTrack[] = [];
  constructor(
    private engine: SynthEngine,
    private player: StudioPlayback,
  ) {}
  read = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(next: Status) {
    this.state = next;
    this.listeners.forEach((f) => f());
  }
  private channel(id: string, patch: Partial<Channel>) {
    this.update({
      ...this.state,
      channels: this.state.channels.map((c) => (c.trackId === id ? { ...c, ...patch } : c)),
    });
  }
  bypass(id: string, value: boolean) {
    if (this.state.mode === 'off') return;
    const stream = this.streams.get(id);
    if (!stream || this.state.channels.find((c) => c.trackId === id)?.bypass === value) return;
    stream.node.port.postMessage({ type: 'bypass', value });
    this.channel(id, { bypass: value });
  }
  setControls(
    id: string,
    next: Record<string, number>,
    defaults: readonly { id: string; value: number }[],
  ) {
    if (this.state.mode === 'off') return;
    const stream = this.streams.get(id);
    if (!stream) return;
    const delta: Record<string, number> = {};
    for (const p of defaults) {
      const value = next[p.id] ?? p.value;
      if (
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1 &&
        value !== (stream.parameters[p.id] ?? p.value)
      )
        delta[p.id] = value;
    }
    if (Object.keys(delta).length) stream.worker.postMessage({ type: 'controls', delta });
    stream.parameters = { ...next };
  }
  private scheduleAutomation() {
    if (!this.controller || !this.streams.size) return;
    const position = this.player.nativeRackPosition();
    for (const track of this.tracks) {
      const stream = this.streams.get(track.id), effect = track.nativeMonitor?.effect;
      if (!stream || !effect) continue;
      const defaults = { ...Object.fromEntries(stream.defaults.map((p) => [p.id, p.value])), ...effect.parameters };
      // Pad inserts precede the native input. Controls must reach this track's
      // input on the same frame as its audio; downstream native lead stays out.
      const atBeat = position.trackTimeAtBeat
        ? (beat: number) => position.trackTimeAtBeat(track.id, beat) : position.timeAtBeat;
      const value = position.mode === 'arrangement' && effect.automation?.length
        ? compileNativeAutomation(effect.automation, atBeat, this.state.rate, defaults)
        : { origin: 0, lanes: [] };
      const signature = value.lanes.length ? JSON.stringify(value) : '';
      if (signature === stream.automation) continue;
      // Source-frame activation keeps queued pre-seek audio on its original curve.
      // A newer generation replaces future plans without rescheduling older PCM.
      const at = Math.round(this.engine.now * this.state.rate);
      const restore = Object.fromEntries(stream.automatedParameters.map((parameter) => [parameter, defaults[parameter]]));
      stream.worker.postMessage({ type: 'automation', value, at, restore });
      stream.automation = signature;
      stream.automatedParameters = value.lanes.map((lane) => lane.parameter);
    }
  }
  private release(id: string) {
    return localPlugin('live/rack/stop', {
      method: 'POST',
      headers: { 'X-Chromaforge-Live': id },
      body: '',
      keepalive: true,
    }).catch(() => {});
  }
  stop = (message = 'Track monitoring stopped. The original mix is restored.') => {
    if (!this.controller) return;
    this.controller.abort();
    this.controller = undefined;
    // Request intentional shutdown before closing sockets; either signal may reach the desktop first.
    const closing = this.lease
      ? this.release(this.lease)
      : this.opening?.then((l) => this.release(l.id)).catch(() => {});
    this.removeHooks?.();
    this.removeHooks = undefined;
    this.releaseGraph?.();
    this.releaseGraph = undefined;
    this.releaseClock?.();
    this.releaseClock = undefined;
    for (const { node, worker } of this.streams.values()) {
      node.onprocessorerror = null;
      worker.onerror = null;
      worker.onmessage = null;
      const finish = () => {
        node.port.postMessage({ type: 'stop' });
        node.port.close();
      };
      // Let queued wet samples finish the strip's four-millisecond fade to dry.
      if (this.state.mode === 'running' && node.context.state === 'running') setTimeout(finish, 12);
      else finish();
      // The stem owns its individual output edge.
      if (this.silent) node.disconnect(this.silent);
      worker.terminate();
    }
    this.streams.clear();
    this.tracks = [];
    this.silent?.disconnect();
    this.silent = undefined;
    this.reservation?.release(closing ?? Promise.resolve());
    this.reservation = undefined;
    this.lease = '';
    this.opening = undefined;
    this.update({ ...idle, message });
  };
  async start(
    pluginId: string | Readonly<Record<string, string>>,
    channels: Assignment[],
    frames: number,
    lead: number,
    defaults: readonly { id: string; value: number }[] = [],
  ) {
    if (this.controller) return;
    const ids = channels.map((c) => c.trackId);
    const controller = new AbortController();
    this.controller = controller;
    this.update({ ...idle, mode: 'starting', message: 'Opening the track effects…', frames, lead });
    const current = () => this.controller === controller;
    if (!current()) return;
    const stop = (reason: string) => {
      if (current()) this.stop(reason);
    };
    const leave = () => stop('Studio closed. The original mix is restored.');
    const panic = this.engine.onPanic(() => stop('Panic cleared the live track effects.'));
    window.addEventListener('pagehide', leave);
    let removeContext = () => {};
    let unwatch = () => {};
    const unsubscribe = this.player.subscribe(() => {
      if (!current()) return;
      try { this.scheduleAutomation(); }
      catch (error) { stop(error instanceof Error ? error.message : 'Native automation could not follow the song clock.'); }
    });
    this.removeHooks = () => {
      panic();
      window.removeEventListener('pagehide', leave);
      removeContext();
      unwatch();
      unsubscribe();
    };
    try {
      if (
        !pluginId ||
        !channels.length ||
        channels.length > 4 ||
        new Set(ids).size !== channels.length ||
        ![256, 512, 1024, 2048].includes(frames) ||
        !Number.isInteger(lead) ||
        lead < 2 ||
        lead > 8
      )
        throw Error('Choose one to four distinct tracks and a supported live buffer.');
      this.player.checkLiveRack(ids, pluginId);
      this.reservation = reserveNativeMonitor(this.engine);
      unwatch = this.player.watchPendingRack(ids, pluginId, stop);
      const previous = this.reservation.previous;
      await this.engine.start();
      controller.signal.throwIfAborted();
      const ctx = this.engine.mixContext;
      const stateChanged = () => {
        if (ctx.state !== 'running')
          stop('Audio was interrupted. Resume audio and restart the track effects.');
      };
      ctx.addEventListener('statechange', stateChanged);
      removeContext = () => ctx.removeEventListener('statechange', stateChanged);
      await Promise.all([previous, loadLiveProcessor(ctx)]);
      controller.signal.throwIfAborted();
      this.opening = localPlugin('live/rack/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(typeof pluginId === 'string' ? { pluginId } : {}),
          sampleRate: ctx.sampleRate, frames,
          channels: channels.map(({ defaults: _defaults, ...channel }) => channel) }),
      }).then((r) => r.json());
      const lease = await this.opening;
      if (!current()) return;
      if (typeof lease?.id === 'string') this.lease = lease.id;
      this.opening = undefined;
      checkRackLease(lease, channels, ctx.sampleRate);
      // Keep all worklet streams ticking while transport stops or individual stems come and go.
      this.silent = ctx.createGain();
      this.silent.gain.value = 0;
      this.silent.connect(this.engine.masterMixInput);
      const status = lease.channels.map((c) => ({
        trackId: c.trackId,
        latencyFrames: c.latencyFrames,
        bypass: false,
        roundTrip: 0,
        underruns: 0,
        blocks: 0,
        edits: 0,
        peak: 0,
      }));
      this.update({ ...this.state, channels: status, rate: ctx.sampleRate });
      controller.signal.throwIfAborted();
      await Promise.all(
        lease.channels.map(async (c) => {
          const node = new AudioWorkletNode(ctx, 'chromaforge-native-return', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
            processorOptions: { frames, lead, latency: c.latencyFrames, instrument: false },
          });
          let worker: Worker;
          try {
            worker = new Worker(new URL('./live.worker.ts', import.meta.url), { type: 'module' });
          } catch (error) {
            node.port.postMessage({ type: 'stop' });
            node.port.close();
            throw error;
          }
          node.connect(this.silent!);
          const stream = {
            node,
            worker,
            parameters: { ...channels.find((t) => t.trackId === c.trackId)!.parameters },
            defaults: channels.find((t) => t.trackId === c.trackId)!.defaults ?? defaults,
            automation: '',
            automatedParameters: [] as string[],
          };
          this.streams.set(c.trackId, stream);
          node.onprocessorerror = () =>
            stop('A track effect stopped. The original mix is restored.');
          const bridge = new MessageChannel();
          node.port.postMessage({ type: 'bridge', port: bridge.port1 }, [bridge.port1]);
          await new Promise<void>((resolve, reject) => {
            const aborted = () => {
              clearTimeout(timer);
              reject(controller.signal.reason);
            };
            const timer = setTimeout(
              () => stop('The track effect did not connect. Reopen the desktop companion.'),
              10000,
            );
            controller.signal.addEventListener('abort', aborted, { once: true });
            worker.onerror = (e) =>
              stop(
                e.message || 'The track effect stream disconnected. The original mix is restored.',
              );
            worker.onmessage = ({ data }) => {
              if (!current()) return;
              if (data.type === 'ready') {
                clearTimeout(timer);
                controller.signal.removeEventListener('abort', aborted);
                resolve();
              } else if (data.type === 'status') this.channel(c.trackId, data.stats);
              else if (data.type === 'error')
                stop(data.message || 'The native rack disconnected. The original mix is restored.');
            };
            openLiveTransport(worker, bridge.port2, c.id, frames, lead);
          });
        }),
      );
      controller.signal.throwIfAborted();
      this.player.checkLiveRack(ids, pluginId);
      const clock = this.engine.attachStudioRackClock(frames * lead + lease.maxLatencyFrames);
      this.releaseClock = clock.close;
      const graph = new LiveTrackGraph(
        ctx,
        clock.alignedOutput,
        frames,
        lead,
        lease.channels.map((c) => ({ ...c, node: this.streams.get(c.trackId)!.node })),
      );
      unwatch();
      const release = this.player.setLiveRack(graph, pluginId, stop, (tracks) => {
        this.tracks = tracks;
        for (const t of tracks) {
          if (!t.nativeMonitor || !this.streams.has(t.id)) continue;
          this.setControls(t.id, t.nativeMonitor.effect.parameters, this.streams.get(t.id)!.defaults);
          this.bypass(t.id, t.nativeMonitor.bypass === true);
        }
        this.scheduleAutomation();
      });
      if (!current()) {
        release();
        return;
      }
      this.releaseGraph = release;
      this.player.syncLiveRack();
      controller.signal.throwIfAborted();
      for (const stream of this.streams.values()) stream.node.port.postMessage({ type: 'arm' });
      this.update({
        ...this.state,
        mode: 'running',
        totalFrames: graph.totalFrames,
        message:
          'Track effects are live. Parallel Studio tracks and backing audio are delay-compensated.',
      });
    } catch (error) {
      if (current())
        this.stop(
          error instanceof Error ? error.message : 'The desktop track rack could not start.',
        );
    }
  }
}
const racks = new WeakMap<StudioPlayback, LiveTrackRack>();
export function liveTrackRack(engine: SynthEngine, player: StudioPlayback) {
  let rack = racks.get(player);
  if (!rack) {
    rack = new LiveTrackRack(engine, player);
    racks.set(player, rack);
  }
  return rack;
}
