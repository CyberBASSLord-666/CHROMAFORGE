import test from 'node:test';
import assert from 'node:assert/strict';
import {
  draftEntry,
  DraftChanged,
  initialDraftSessionId,
  listDrafts,
  readDraft,
  rememberDraftSession,
  removeDraft,
  writeDraft,
  writeLocalDraft,
} from '../src/ui/draftStorage';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

class MemoryStorage {
  records = new Map<string, string>();
  key(i: number) {
    return [...this.records.keys()][i] ?? null;
  }
  get length() {
    return this.records.size;
  }
  getItem(key: string) {
    return this.records.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.records.set(key, value);
  }
  removeItem(key: string) {
    this.records.delete(key);
  }
}
test('fallback drafts remain tied to independent writer and session IDs; stale revisions cannot replace or delete the latest', async () => {
  const store = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: new MemoryStorage(),
    configurable: true,
  });
  const p = makeProject('Dark stage', FACTORY_PRESETS[1], emptyPhrase(), defaultMidiSettings());
  const raw = JSON.stringify(p);
  const a = draftEntry('song', 'tab-a', p.name),
    b = draftEntry('song', 'tab-b', p.name),
    c = draftEntry('other', 'tab-a', p.name);
  const old = await writeDraft(a, raw);
  const latest = await writeDraft(
    draftEntry('song', 'tab-a', p.name + ' edit'),
    JSON.stringify({ ...p, name: p.name + ' edit' }),
  );
  await Promise.all([writeDraft(b, raw), writeDraft(c, raw)]);
  writeLocalDraft(a, raw);
  assert.equal((await readDraft(latest)).name, 'Dark stage edit');
  await assert.rejects(() => readDraft(old), DraftChanged);
  await assert.rejects(() => removeDraft(old), DraftChanged);
  const { entries, backend } = await listDrafts();
  assert.equal(backend, 'local');
  assert.deepEqual(entries.map((e) => e.key).sort(), [a.key, b.key, c.key].sort());
  await removeDraft(latest);
  assert.equal((await listDrafts()).entries.length, 2);
  assert.equal(store.getItem('chromaforge.last-session'), null);
  rememberDraftSession(c.sessionId);
  assert.equal(initialDraftSessionId(), 'other');
  assert.throws(() => writeLocalDraft(c, 'a'.repeat(1024 * 1024 + 1)), /IndexedDB/);
  for (const key of ['localStorage', 'sessionStorage']) Reflect.deleteProperty(globalThis, key);
});
