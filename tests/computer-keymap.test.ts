import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignComputerKey,
  bindingFor,
  DEFAULT_KEYMAP,
  keycap,
  parseComputerKeymap,
} from '../src/model/keymap';
import { defaultControllerSettings, parseControllerSettings } from '../src/model/controller';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';

test('physical assignments move uniquely between note, chord and pedal and retain learned layout glyphs', () => {
  const original = structuredClone(DEFAULT_KEYMAP);
  let map = assignComputerKey(DEFAULT_KEYMAP, { kind: 'notes', index: 36 }, 'Digit1', '&');
  assert.equal(map.pads[0], null);
  assert.equal(map.notes[36], 'Digit1');
  assert.equal(keycap('Digit1', map), '&');
  map = assignComputerKey(map, { kind: 'pads', index: 2 }, 'KeyA', 'ä');
  assert.equal(map.notes[0], null);
  assert.equal(keycap('KeyA', map), 'Ä');
  map = assignComputerKey(map, { kind: 'sustain' }, 'KeyA', 'ä');
  assert.equal(map.pads[2], null);
  assert.deepEqual(bindingFor(map, 'KeyA'), { kind: 'sustain' });
  map = assignComputerKey(map, { kind: 'notes', index: 36 }, null);
  assert.ok(!map.labels?.Digit1);
  assert.deepEqual(parseComputerKeymap(JSON.parse(JSON.stringify(map))), map);
  assert.deepEqual(DEFAULT_KEYMAP, original);
  for (const code of ['Escape', 'Tab', 'Space', 'ArrowUp', 'F4', 'ControlLeft', '__proto__'])
    assert.throws(() => assignComputerKey(map, { kind: 'sustain' }, code));
  assert.throws(() => parseComputerKeymap({ ...map, sustain: map.notes[1] }), /one note/);
  assert.throws(() => parseComputerKeymap({ ...map, labels: { Escape: 'Q' } }));
  assert.throws(() => parseComputerKeymap({ ...map, notes: [...map.notes, 'KeyZ'] }));
});
test('custom computer layout survives complete project transfer and reset restores the legacy schema', () => {
  const plain = defaultControllerSettings(),
    changed = {
      ...plain,
      keymap: assignComputerKey(DEFAULT_KEYMAP, { kind: 'pads', index: 7 }, 'Numpad0'),
    };
  const project = (settings: typeof plain) =>
    makeProject('Mapped keys', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), settings);
  assert.deepEqual(parseControllerSettings(plain), plain);
  assert.equal(project(plain).version, 4);
  const p = project(changed);
  assert.equal(p.version, 7);
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(p))).controller, changed);
});
