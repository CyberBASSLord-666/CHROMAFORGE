import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyURL } from '../e2e/legacy-url.mjs';

test('legacy QA navigation retains the requested origin, path, query and fragment', () => {
  const url = new URL(legacyURL('https://example.test/player/?session=quiet%20bridge#section=chorus'));
  assert.equal(url.origin, 'https://example.test');
  assert.equal(url.pathname, '/player/');
  assert.equal(url.searchParams.get('session'), 'quiet bridge');
  assert.equal(url.searchParams.get('workspace'), 'legacy');
  assert.equal(url.hash, '#section=chorus');
});

test('legacy QA native entry preserves the launcher fragment without moving it into a query', () => {
  const token = 'fixture_only_native_credential';
  const url = new URL(legacyURL('http://127.0.0.1:49152/#native=' + token));
  assert.equal(url.origin, 'http://127.0.0.1:49152');
  assert.equal(url.hash, '#native=' + token);
  assert.equal(url.searchParams.get('native'), null);
  assert.equal(url.search, '?workspace=legacy');
});

test('legacy QA navigation resolves relative entries and replaces a prior workspace exactly once', () => {
  const url = legacyURL('./?workspace=focused&retained=1', 'https://example.test/player/');
  assert.equal(url, 'https://example.test/player/?workspace=legacy&retained=1');
  assert.equal(legacyURL(url), url);
});
