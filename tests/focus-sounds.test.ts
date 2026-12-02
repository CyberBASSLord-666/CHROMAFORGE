import assert from 'node:assert/strict';
import test from 'node:test';
import { FACTORY_ENTRIES, libraryEntry, searchLibrary } from '../src/model/banks/search';
import { clonePatch } from '../src/model/userInstrument';
import {
  FOCUS_SELECTED_SOUNDS,
  FOCUS_SOUND_ROLES,
  focusSoundResults,
  type FocusSoundScope,
} from '../src/focus/sounds';

const defaults = { scope: 'selected' as FocusSoundScope, role: '' as const, query: '', favorites: new Set<string>() };

test('the focused selection references fifteen distinct existing factory sounds without changing patches', () => {
  const before = JSON.stringify(FACTORY_ENTRIES.map((entry) => entry.patch));
  const selected = focusSoundResults(FACTORY_ENTRIES, defaults);
  assert.equal(FOCUS_SELECTED_SOUNDS.length, 15);
  assert.equal(new Set(FOCUS_SELECTED_SOUNDS.map((sound) => sound.id)).size, 15);
  assert.deepEqual(selected.map((entry) => entry.patch.id), FOCUS_SELECTED_SOUNDS.map((sound) => sound.id));
  for (const entry of selected)
    assert.equal(entry.patch, FACTORY_ENTRIES.find((candidate) => candidate.patch.id === entry.patch.id)?.patch);
  assert.equal(JSON.stringify(FACTORY_ENTRIES.map((entry) => entry.patch)), before);
  assert.ok(selected.some((entry) => entry.patch.recordedBank));
  assert.ok(selected.some((entry) => entry.patch.osc1 === 'string'));
  assert.ok(selected.some((entry) => entry.patch.osc1 === 'fm'));
  assert.ok(selected.some((entry) => entry.patch.osc1 === 'wavetable'));
});

test('each focused role retains three usable starting points, including key plucks and recorded instruments', () => {
  for (const { id } of FOCUS_SOUND_ROLES) {
    const matches = focusSoundResults(FACTORY_ENTRIES, { ...defaults, role: id });
    assert.equal(matches.length, 3, id);
    assert.deepEqual(matches.map((entry) => entry.patch.id), FOCUS_SELECTED_SOUNDS.filter((sound) => sound.role === id).map((sound) => sound.id));
  }
  const keys = focusSoundResults(FACTORY_ENTRIES, { ...defaults, role: 'keys' });
  assert.ok(keys.some((entry) => entry.patch.id === 'factory-glass-orchard'));
  const organic = focusSoundResults(FACTORY_ENTRIES, { ...defaults, role: 'organic' });
  assert.ok(organic.every((entry) => !!entry.patch.recordedBank || entry.patch.osc1 === 'string'));
});

test('full-library search keeps the existing ranking and reaches sounds outside the starter collection', () => {
  const query = 'Studio Room Kit';
  assert.equal(focusSoundResults(FACTORY_ENTRIES, { ...defaults, query }).length, 0);
  const all = focusSoundResults(FACTORY_ENTRIES, { ...defaults, scope: 'all', query });
  assert.deepEqual(all, searchLibrary(FACTORY_ENTRIES, query, '', ''));
  assert.equal(all[0]?.patch.id, 'factory-recorded-studio-room-kit');
  const organic = focusSoundResults(FACTORY_ENTRIES, { ...defaults, scope: 'all', role: 'organic', query: 'Room Upright' });
  assert.equal(organic[0]?.patch.id, 'factory-recorded-room-upright');
  assert.equal(focusSoundResults(FACTORY_ENTRIES, { ...defaults, scope: 'all', role: 'lead', query }).length, 0);
  assert.equal(focusSoundResults(FACTORY_ENTRIES, { ...defaults, scope: 'all' }).length, FACTORY_ENTRIES.length);
});

test('favorites include uncurated and user sounds, intersect filters, and ignore missing IDs', () => {
  const user = { ...clonePatch(FACTORY_ENTRIES[0].patch), id: 'user-focus-test', name: 'Café Clouds', category: 'Pad' };
  const entries = [...FACTORY_ENTRIES, libraryEntry(user)];
  const favorites = new Set(['factory-recorded-studio-room-kit', user.id, 'missing-factory-id']);
  const matches = focusSoundResults(entries, { ...defaults, scope: 'favorites', favorites });
  assert.deepEqual(matches.map((entry) => entry.patch.id), ['factory-recorded-studio-room-kit', user.id]);
  const searched = focusSoundResults(entries, { ...defaults, scope: 'favorites', favorites, query: 'cafe' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].patch, user);
  assert.equal(focusSoundResults(entries, { ...defaults, scope: 'favorites', favorites, role: 'bass' }).length, 0);
  assert.deepEqual([...favorites], ['factory-recorded-studio-room-kit', user.id, 'missing-factory-id']);
});
