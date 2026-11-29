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
  path: 'plugin' | 'render' | 'live/start' | 'live/stop',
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
    const problem = await response.json().catch(() => ({}));
    throw Error(
      typeof problem.error === 'string'
        ? problem.error
        : 'The local companion returned HTTP ' +
            response.status +
            '. Reopen its launcher link and try again.',
    );
  }
  return response;
}
