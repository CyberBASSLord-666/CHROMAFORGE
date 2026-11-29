import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ControllerCheck } from '../src/midi/controllerCheck';
import { decodeMidi } from '../src/midi/protocol';

test('controller report pairs repeated notes per channel and excludes other inputs and released sessions', () => {
  const check = new ControllerCheck();
  const send = (id: string, bytes: number[]) => check.receive(id, decodeMidi(bytes)!);
  assert.equal(check.report(), undefined);
  check.start('private-os-id', 'USB Keys', 'virtual-or-simulated');
  send('other', [0x90, 55, 127]);
  for (const m of [
    [0x90, 60, 11],
    [0x90, 60, 119],
    [0x91, 60, 79],
    [0x90, 60, 0],
    [0x80, 60, 10],
    [0x80, 60, 0],
    [0xb0, 74, 99],
    [0xb0, 64, 127],
    [0xb0, 64, 0],
    [0xe0, 0, 64],
    [0xd0, 75],
    [0xa0, 60, 44],
  ])
    send('private-os-id', m);
  check.connection('private-os-id', false);
  check.connection('private-os-id', false);
  send('private-os-id', [0x90, 61, 80]);
  check.connection('other', true);
  check.connection('private-os-id', true);
  check.connection('private-os-id', true);
  send('private-os-id', [0x92, 74, 44]);
  send('private-os-id', [0x92, 74, 0]);
  check.stop();
  send('private-os-id', [0x90, 55, 127]);
  const r = check.report()!;
  assert.equal(r.status, 'finished');
  assert.equal(r.messages, 14);
  assert.deepEqual(r.channels, [1, 2, 3]);
  assert.deepEqual(r.notes, {
    on: 4,
    off: 4,
    paired: 3,
    stillHeld: 0,
    interruptedByDisconnect: 1,
    unmatchedOff: 1,
    velocityRange: [11, 119],
  });
  assert.deepEqual(r.controls, {
    numbers: [64, 74],
    sustainDown: true,
    sustainUp: true,
    pitchBendMessages: 1,
    channelPressureMessages: 1,
    polyPressureMessages: 1,
  });
  assert.deepEqual(r.connection, { disconnects: 1, reconnects: 1, messagesAfterReconnect: 2 });
  assert.equal(r.physicalTransportIndependentlyVerified, false);
  assert.equal(r.sourceReportedByMusician, 'virtual-or-simulated');
  assert.doesNotMatch(JSON.stringify(r), /private-os-id/);
  check.start('other', 'New device', 'external-controller');
  assert.equal(check.report()!.notes.velocityRange, null);
  assert.equal(check.report()!.messages, 0);
});
