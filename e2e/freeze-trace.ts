import type { Page } from '@playwright/test';

export interface FreezeTraceEvent {
  sequence: number;
  operation: string;
  phase: 'installed' | 'call' | 'resolve' | 'reject' | 'throw' | 'event';
  frameId: number;
  frameUrl: string;
  wallTimeMs: number;
  contextId?: number;
  contextType?: string;
  contextFrames?: number;
  contextState?: AudioContextState;
  audioTime?: number;
  sampleRate?: number;
  sourceId?: number;
  argumentCount?: number;
  requestedTime?: number;
  offset?: number;
  duration?: number;
  bufferFrames?: number;
  bufferRate?: number;
  bufferChannels?: number;
  error?: string;
}

export interface FreezeTraceSnapshot {
  installed: boolean;
  limit: number;
  totalEvents: number;
  dropped: number;
  events: FreezeTraceEvent[];
}

interface TraceStore {
  limit: number;
  totalEvents: number;
  dropped: number;
  nextFrame: number;
  nextContext: number;
  nextSource: number;
  contexts: WeakMap<BaseAudioContext, number>;
  sources: WeakMap<AudioBufferSourceNode, number>;
  events: FreezeTraceEvent[];
}
type TraceWindow = Window & {
  __chromaforgeFreezeTrace?: TraceStore;
  __chromaforgeFreezeTraceInstalled?: boolean;
};

/** Optional diagnostic only. Call before navigation; the returned reader also
 * retains events from render documents that the application has removed. */
export async function attachFreezeTrace(page: Page): Promise<() => Promise<FreezeTraceSnapshot>> {
  const limit = 8192;
  await page.addInitScript(({ limit }) => {
    const local = window as TraceWindow;
    if (local.__chromaforgeFreezeTraceInstalled) return;
    let top: TraceWindow;
    try {
      top = (window.top ?? window) as TraceWindow;
      // Access must succeed before observing a child; unrelated cross-origin
      // frames are outside this diagnostic and must remain untouched.
      void top.location.href;
    } catch { return; }
    local.__chromaforgeFreezeTraceInstalled = true;
    const store = top.__chromaforgeFreezeTrace ??= {
      limit, totalEvents: 0, dropped: 0, nextFrame: 1, nextContext: 1, nextSource: 1,
      contexts: new WeakMap(), sources: new WeakMap(), events: [],
    };
    const frameId = store.nextFrame++, frameUrl = location.href.slice(0, 1024);
    const record = (operation: string, phase: FreezeTraceEvent['phase'], context?: BaseAudioContext,
      source?: AudioBufferSourceNode, args?: unknown[], error?: unknown) => {
      // Observation must never replace an application's native result or error.
      try {
        const sequence = store.totalEvents++;
        if (store.events.length >= store.limit) { store.dropped++; return; }
        context ??= source?.context;
        let contextId: number | undefined;
        if (context) {
          contextId = store.contexts.get(context);
          if (contextId === undefined) {
            contextId = store.nextContext++;
            store.contexts.set(context, contextId);
          }
        }
        let sourceId: number | undefined;
        if (source) {
          sourceId = store.sources.get(source);
          if (sourceId === undefined) {
            sourceId = store.nextSource++;
            store.sources.set(source, sourceId);
            source.addEventListener('ended', () => record('source.ended', 'event', undefined, source), { once: true });
          }
        }
        const buffer = source?.buffer;
        store.events.push({
          sequence, operation, phase, frameId, frameUrl,
          wallTimeMs: performance.timeOrigin + performance.now(),
          ...(context ? { contextId, contextType: context.constructor.name,
            ...('length' in context ? { contextFrames: (context as OfflineAudioContext).length } : {}),
            contextState: context.state, audioTime: context.currentTime, sampleRate: context.sampleRate } : {}),
          ...(source ? { sourceId } : {}),
          ...(args ? { argumentCount: args.length,
            ...(typeof args[0] === 'number' && operation !== 'source.disconnect' ? { requestedTime: args[0] } : {}),
            ...(operation === 'source.start' && typeof args[1] === 'number' ? { offset: args[1] } : {}),
            ...(operation === 'source.start' && typeof args[2] === 'number' ? { duration: args[2] } : {}) } : {}),
          ...(buffer ? { bufferFrames: buffer.length, bufferRate: buffer.sampleRate,
            bufferChannels: buffer.numberOfChannels } : {}),
          ...(error === undefined ? {} : { error: String(error).slice(0, 512) }),
        });
      } catch { store.dropped++; }
    };
    type NativeMethod = (this: object, ...args: unknown[]) => unknown;
    const replace = (prototype: object, name: string, wrap: (native: NativeMethod) => NativeMethod) => {
      const native = Reflect.get(prototype, name) as NativeMethod | undefined;
      if (typeof native !== 'function') return;
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      try {
        Object.defineProperty(prototype, name, {
          configurable: descriptor?.configurable ?? true,
          enumerable: descriptor?.enumerable ?? false,
          writable: descriptor?.writable ?? true,
          value: wrap(native),
        });
      } catch (error) { record('install.' + name, 'throw', undefined, undefined, undefined, error); }
    };
    if (typeof AudioBufferSourceNode !== 'undefined') {
      for (const method of ['start', 'stop'] as const)
        replace(AudioBufferSourceNode.prototype, method, native => function (...args) {
          const source = this as AudioBufferSourceNode;
          record('source.' + method, 'call', undefined, source, args);
          try { return Reflect.apply(native, this, args); }
          catch (error) { record('source.' + method, 'throw', undefined, source, args, error); throw error; }
        });
      replace(AudioNode.prototype, 'disconnect', native => function (...args) {
        const source = this instanceof AudioBufferSourceNode ? this : undefined;
        if (source) record('source.disconnect', 'call', undefined, source, args);
        try { return Reflect.apply(native, this, args); }
        catch (error) {
          if (source) record('source.disconnect', 'throw', undefined, source, args, error);
          throw error;
        }
      });
    }
    if (typeof OfflineAudioContext !== 'undefined') {
      for (const method of ['suspend', 'resume', 'startRendering'] as const)
        replace(OfflineAudioContext.prototype, method, native => function (...args) {
          const context = this as OfflineAudioContext, operation = 'offline.' + method;
          record(operation, 'call', context, undefined, args);
          let result: unknown;
          try { result = Reflect.apply(native, this, args); }
          catch (error) { record(operation, 'throw', context, undefined, args, error); throw error; }
          // Observe settlement without returning a chained promise to the app.
          // Both callbacks swallow only their own diagnostic work, never the
          // original promise's value or rejection seen by its existing callers.
          try {
            if (result && typeof (result as Promise<unknown>).then === 'function')
              void (result as Promise<unknown>).then(
                () => record(operation, 'resolve', context, undefined, args),
                error => record(operation, 'reject', context, undefined, args, error),
              );
          } catch (error) { record(operation + '.observe', 'throw', context, undefined, args, error); }
          return result;
        });
    }
    record('frame', 'installed');
  }, { limit });
  return () => page.evaluate(({ limit }): FreezeTraceSnapshot => {
    const store = (window as TraceWindow).__chromaforgeFreezeTrace;
    return { installed: !!store, limit: store?.limit ?? limit, totalEvents: store?.totalEvents ?? 0,
      dropped: store?.dropped ?? 0, events: store?.events ?? [] };
  }, { limit });
}
