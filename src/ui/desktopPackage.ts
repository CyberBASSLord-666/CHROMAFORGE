export const desktopReleases = 'https://github.com/CyberBASSLord-666/CHROMAFORGE/releases';

// The recorded editions remain available from the release that first shipped them.
export const studioSessionsDownload = desktopReleases + '/download/v1.15.0/';

/** Extracted packages intentionally omit a second copy of their own ZIP. Some local
 * installs keep it in dist, exactly as the hosted build does. Prefer it when served. */
export async function desktopPackageAvailable(url: string, signal: AbortSignal, request = fetch) {
  const options: RequestInit = {
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    signal,
  };
  try {
    const headers = await request(url, { ...options, method: 'HEAD' });
    if (headers.ok) {
      const type = headers.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (type === 'application/zip' || type === 'application/x-zip-compressed') return true;
      if (type && type !== 'application/octet-stream') return false;
    } else if (headers.status !== 405 && headers.status !== 501) return false;
    // A generic file host may omit MIME or HEAD. Stop after four signature bytes
    // even when its HTTP server ignores the requested byte range.
    const response = await request(url, { ...options, headers: { Range: 'bytes=0-3' } });
    const reader = response.body?.getReader();
    if (!reader) return false;
    try {
      if (!response.ok) return false;
      const signature = new Uint8Array(4);
      let used = 0;
      while (used < 4) {
        const { done, value } = await reader.read();
        if (done) return false;
        const count = Math.min(value.length, 4 - used);
        signature.set(value.subarray(0, count), used);
        used += count;
      }
      return (
        signature[0] === 0x50 && signature[1] === 0x4b && signature[2] === 3 && signature[3] === 4
      );
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return false;
  }
}
