import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeWorkspaceURL, workspaceMode, workspaceRecoveryURL, workspaceURL } from '../src/workspace';

test('the default route opens the instrument while explicit legacy and native launch routes retain compatibility', () => {
  for (const address of ['https://example.test/', 'https://example.test/?workspace=instrument', 'https://example.test/?workspace=unknown'])
    assert.equal(workspaceMode(new URL(address)), 'instrument');
  for (const address of [
    'https://example.test/?workspace=legacy',
    'http://127.0.0.1:49152/#native=fixture_native_session_contracts',
    'http://127.0.0.1:49152/?workspace=instrument#panel=print&native=fixture_native_session_contracts',
  ]) assert.equal(workspaceMode(new URL(address)), 'legacy');
  assert.equal(workspaceMode(new URL('https://example.test/#native-preview=1')), 'instrument');
});

test('claiming a native launcher token leaves a reloadable legacy route and retains unrelated query/hash state', async () => {
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const originalHistory = Object.getOwnPropertyDescriptor(globalThis, 'history');
  const address = new URL(nativeWorkspaceURL('http://127.0.0.1:49152/?session=quiet%20bridge#panel=print&native=fixture_native_session_contracts'));
  const state = { retained: 'navigation state' };
  try {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: address });
    Object.defineProperty(globalThis, 'history', { configurable: true, value: {
      state,
      replaceState(next: unknown, _unused: string, nextAddress: string) {
        assert.equal(next, state);
        address.href = new URL(nextAddress, address).href;
      },
    } });
    const { claimNativeSession, hasNativeSession } = await import('../src/native/session');
    claimNativeSession();
    assert.equal(hasNativeSession(), true);
    assert.equal(address.searchParams.get('workspace'), 'legacy');
    assert.equal(address.searchParams.get('session'), 'quiet bridge');
    assert.equal(address.hash, '#panel=print');
    assert.equal(workspaceMode(address), 'legacy');
    // The bearer has not been persisted into either query or surviving fragment.
    assert.equal(address.href.includes('fixture_native_session_contracts'), false);
  } finally {
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else Reflect.deleteProperty(globalThis, 'location');
    if (originalHistory) Object.defineProperty(globalThis, 'history', originalHistory);
    else Reflect.deleteProperty(globalThis, 'history');
  }
});

test('WAV and MIDI recovery targets preserve the active workspace and strip launcher fragments', () => {
  const legacy = new URL(workspaceRecoveryURL('https://example.test/player/?workspace=legacy&session=keep#anchor'));
  assert.equal(legacy.pathname, '/player/');
  assert.equal(legacy.searchParams.get('workspace'), 'legacy');
  assert.equal(legacy.searchParams.get('session'), 'keep');
  assert.equal(legacy.hash, '');
  assert.equal(workspaceMode(new URL(workspaceRecoveryURL('https://example.test/'))), 'instrument');
  const native = new URL(workspaceRecoveryURL('http://127.0.0.1:49152/#native=fixture_native_session_contracts'));
  assert.equal(native.search, '?workspace=legacy');
  assert.equal(native.hash, '');
});

test('explicit workspace switches do not carry native credentials and ordinary addresses remain unchanged before claim', () => {
  const address = 'https://example.test/player/?workspace=legacy&session=keep#anchor';
  assert.equal(nativeWorkspaceURL(address), address);
  const switched = new URL(workspaceURL('http://127.0.0.1:49152/?session=keep#native=fixture_native_session_contracts', 'instrument'));
  assert.equal(switched.searchParams.get('workspace'), 'instrument');
  assert.equal(switched.searchParams.get('session'), 'keep');
  assert.equal(switched.hash, '');
  assert.equal(workspaceMode(switched), 'instrument');
});
