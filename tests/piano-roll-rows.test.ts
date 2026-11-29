import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROW_SCALES,
  type RowScale,
  availablePitchRows,
  draggedPitch,
  inRowScale,
  MIDI_PITCHES,
  nearestRowIndex,
} from '../src/editor/pitchRowLayout';

test('folded note rows deduplicate and sort across MIDI registers; an empty source offers a chromatic starting grid', () => {
  assert.deepEqual(availablePitchRows('fold', new Set([127, 0, 62, 62]), 0, 'Major'), [0, 62, 127]);
  assert.deepEqual(availablePitchRows('fold', new Set(), 0, 'Major'), MIDI_PITCHES);
  assert.deepEqual(availablePitchRows('chromatic', new Set([42]), 0, 'Major'), MIDI_PITCHES);
  assert.equal(draggedPitch([0, 62, 127], 62, -1, false), 127);
  assert.equal(draggedPitch([0, 62, 127], 62, 1, false), 0);
  assert.equal(draggedPitch([0, 62, 127], 62, 12, false), 0);
  assert.equal(draggedPitch([61, 62, 63], 62, -2, true), 64);
});
test('scale pages cover the entire MIDI range, retain written chromatic tones and resolve equidistant blank pitches down', () => {
  const used = new Set([0, 3, 66, 127]);
  for (const scale of Object.keys(ROW_SCALES) as RowScale[])
    for (let root = 0; root < 12; root++) {
      const rows = availablePitchRows('scale', used, root, scale);
      assert.deepEqual(
        rows,
        MIDI_PITCHES.filter((p) => used.has(p) || inRowScale(p, root, scale)),
      );
      for (const p of used) assert.ok(rows.includes(p));
    }
  assert.equal(nearestRowIndex([52, 55, 61], 58), 1);
});
