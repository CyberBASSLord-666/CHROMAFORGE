// The launcher grants access only to its own origin. Never persist the bearer in a project or URL.
let bearer = '';
export function claimNativeSession() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const value = fragment.get('native');
  if (value === null) return;
  fragment.delete('native');
  const remainder = fragment.toString();
  history.replaceState(
    history.state,
    '',
    location.pathname + location.search + (remainder ? '#' + remainder : ''),
  );
  if (
    location.protocol === 'http:' &&
    location.hostname === '127.0.0.1' &&
    /^[A-Za-z0-9_-]{20,160}$/.test(value)
  )
    bearer = value;
}
export const hasNativeSession = () => Boolean(bearer);
export function openLiveTransport(
  worker: Worker,
  port: MessagePort,
  id: string,
  frames: number,
  lead: number,
) {
  worker.postMessage({ type: 'open', port, id, frames, lead, authorization: bearer }, [port]);
}
export async function localPlugin(
  path: 'plugin' | 'plugins' | 'render' | 'live/start' | 'live/stop' | 'live/rack/start' | 'live/rack/stop',
  options: RequestInit,
): Promise<Response> {
  if (!bearer) throw Error('Open the local address printed by the desktop companion.');
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + bearer);
  const response = await fetch('/native/v1/' + path, {
    ...options,
    headers,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    mode: 'same-origin',
    // The companion validates the Origin on writes. Share only the origin with this loopback host.
    referrerPolicy: 'strict-origin',
  });
  if (!response.ok) {
    if (path === 'live/rack/start' && response.status === 404)
      throw Error(
        'This desktop companion has no live track rack. Launch the companion bundled with this version of CHROMAFORGE.',
      );
    const problem = await response.json().catch(() => ({}));
    throw Object.assign(Error(
      typeof problem.error === 'string'
        ? problem.error
        : 'The local companion returned HTTP ' +
            response.status +
            '. Reopen its launcher link and try again.',
    ), { status: response.status });
  }
  return response;
}

const processorModules = new WeakMap<AudioContext, Promise<void>>();
export function loadLiveProcessor(ctx: AudioContext) {
  let module = processorModules.get(ctx);
  if (!module) {
    module = ctx.audioWorklet.addModule(new URL('./live-processor.js', import.meta.url).href);
    processorModules.set(ctx, module);
    module.catch(() => processorModules.delete(ctx));
  }
  return module;
}
const monitors = new WeakMap<object, { owner?: symbol; closing: Promise<unknown> }>();
/** Protect both native graph types through startup and wait for any preceding
 * desktop lease to drain before either type can open its replacement. */
export function reserveNativeMonitor(engine: object) {
  const state = monitors.get(engine) ?? { closing: Promise.resolve() };
  if (state.owner) throw Error('Stop the current native monitor before starting another.');
  const owner = Symbol('native-monitor');
  state.owner = owner;
  monitors.set(engine, state);
  return {
    previous: state.closing,
    release: (closing: Promise<unknown>) => {
      if (state.owner !== owner) return;
      state.owner = undefined;
      state.closing = Promise.allSettled([state.closing, closing]).then(() => undefined);
    },
  };
}
