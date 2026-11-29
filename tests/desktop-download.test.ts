import assert from 'node:assert/strict';
import test from 'node:test';
import { desktopPackageAvailable, desktopReleases } from '../src/ui/desktopPackage';
const path = '/studio/CHROMAFORGE-1.12.0.zip';
test('hosted and local ZIPs download directly; an extracted or SPA-only copy falls back to the private release index', async () => {
  const signal = new AbortController().signal;
  const serve = (fixture: Response) => async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(url, path);
    assert.equal(init?.method, 'HEAD');
    assert.equal(init?.mode, 'same-origin');
    assert.equal(init?.redirect, 'error');
    return fixture;
  };
  for (const [mime, expected] of [
    ['application/zip', true],
    ['application/x-zip-compressed', true],
    ['text/html', false],
  ] as const)
    assert.equal(
      await desktopPackageAvailable(
        path,
        signal,
        serve(new Response(null, { headers: { 'content-type': mime } })),
      ),
      expected,
    );
  assert.equal(
    await desktopPackageAvailable(path, signal, serve(new Response(null, { status: 404 }))),
    false,
  );
  assert.equal(desktopReleases, 'https://github.com/CyberBASSLord-666/CHROMAFORGE/releases');
});
test('generic static hosts and HEAD-restricted hosts require a local ZIP signature', async () => {
  const signal = new AbortController().signal;
  for (const first of [200, 405]) {
    for (const [signature, expected] of [
      [new Uint8Array([80, 75, 3, 4]), true],
      [new TextEncoder().encode('<!doctype'), false],
    ] as const) {
      const calls: string[] = [];
      const ok = await desktopPackageAvailable(path, signal, async (url, init) => {
        calls.push(String(url));
        if (init?.method === 'HEAD')
          return new Response(null, {
            status: first,
            headers: { 'content-type': 'application/octet-stream' },
          });
        assert.equal(new Headers(init?.headers).get('range'), 'bytes=0-3');
        return new Response(signature);
      });
      assert.equal(ok, expected);
      assert.deepEqual(calls, [path, path]);
    }
  }
  assert.equal(
    await desktopPackageAvailable(path, signal, async () => {
      throw Error('offline');
    }),
    false,
  );
});
