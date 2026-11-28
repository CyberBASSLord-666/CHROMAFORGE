import test from 'node:test';
import assert from 'node:assert/strict';
import { nativePerformance } from '../src/native/performance';
import { parseNativePrint } from '../src/native/print';
import { Track, finishMidi, PPQ } from '../src/loop/smf';

test('native instrument renders tempo changes, pressure, sustain and bend at their musical times', () => {
  const conductor = new Track(),
    part = new Track();
  conductor.meta(0, 0x51, [7, 161, 32]); // 500000 us/beat
  conductor.meta(PPQ, 0x51, [15, 66, 64]); // 1000000 us/beat
  part.event(0, [0x92, 60, 86]);
  part.event(PPQ, [0xb2, 64, 127]);
  part.event(PPQ, [0xd2, 71]);
  part.event(PPQ, [0xe2, 0, 96]);
  part.event(2 * PPQ, [0x82, 60, 0]);
  part.event(3 * PPQ, [0xb2, 64, 0]);
  const data = nativePerformance(
    finishMidi([conductor.finish(PPQ * 3), part.finish(PPQ * 3)]),
    0.25,
  );
  assert.deepEqual(
    data.midi.map((e) => e.time),
    [0, 0.5, 0.5, 0.5, 1.5, 2.5],
  );
  assert.deepEqual(data.midi[2].bytes, [0xd2, 71]);
  assert.equal(data.duration, 2.75);
});
test('native print settings survive JSON; malformed parameters and tails are rejected', () => {
  const p = { id: 'room', name: 'Plate', kind: 'effect', parameters: { wet: 0.7 }, tail: 2 };
  assert.deepEqual(parseNativePrint(JSON.parse(JSON.stringify(p))), p);
  for (const bad of [{ parameters: { wet: 1.1 } }, { tail: -1 }, { id: '' }, { kind: 'audio' }])
    assert.throws(() => parseNativePrint({ ...p, ...bad }));
});
