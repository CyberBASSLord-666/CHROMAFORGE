/** AudioWorklet module fetches need an actual same-origin document in WebKit.
 * Loading, failure and cancellation all dispose their listeners synchronously. */
export function loadRenderDocument(
  frame: HTMLIFrameElement,
  signal?: AbortSignal,
): Promise<typeof OfflineAudioContext | undefined> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const address = new URL('offline-renderer.html', document.baseURI);
    const finish = (Context?: typeof OfflineAudioContext, aborted = false) => {
      clearTimeout(timer);
      frame.removeEventListener('load', loaded);
      frame.removeEventListener('error', denied);
      signal?.removeEventListener('abort', cancel);
      if (aborted) reject(new DOMException('Render cancelled.', 'AbortError'));
      else resolve(Context);
    };
    const loaded = () => {
      try {
        const owner = frame.contentWindow as (Window & typeof globalThis) | null;
        if (owner?.location.href === 'about:blank') return;
        if (
          owner?.location.origin === address.origin &&
          owner.document.querySelector('meta[name="chromaforge-offline-renderer"][content="1"]')
        ) {
          finish(owner.OfflineAudioContext);
          return;
        }
      } catch {
        /* A hosting policy isolated the frame from the instrument. */
      }
      finish();
    };
    const denied = () => finish();
    const cancel = () => finish(undefined, true);
    const timer = setTimeout(denied, 4500);
    frame.addEventListener('load', loaded);
    frame.addEventListener('error', denied);
    signal?.addEventListener('abort', cancel, { once: true });
    frame.src = address.href;
    document.body.append(frame);
  });
}
