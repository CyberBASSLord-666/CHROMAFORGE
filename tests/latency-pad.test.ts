import test from 'node:test';
import assert from 'node:assert/strict';
import { LatencyPad } from '../src/audio/latencyPad';
import { DELAY_STORAGE_BUDGET_BYTES, delayStorageUsage, reserveDelayStorage } from '../src/audio/delayBudget';

function rig() {
  class Node {
    outputs = new Set<Node>();
    connect(node: Node) { this.outputs.add(node); return node; }
    disconnect() { this.outputs.clear(); }
  }
  const delays: (Node & { seconds: number; values: number[] })[] = [];
  const context = { sampleRate: 48000, currentTime: 0, createGain: () => new Node(),
    createDelay(seconds: number) {
      const node = Object.assign(new Node(), { seconds, values: [] as number[],
        delayTime: { setValueAtTime(value: number) { node.values.push(value); } } });
      delays.push(node); return node;
    } };
  const output = new Node();
  return { context: context as unknown as BaseAudioContext, output: output as unknown as AudioNode, delays };
}

test('a full 32-track, 16-pad alignment graph reserves short buffers instead of seconds per path', () => {
  const { context, output, delays } = rig();
  const pads = Array.from({ length: 32 * 16 }, () => new LatencyPad(context, output));
  for (const pad of pads) pad.setFrames(192);
  const stereoBytes = delays.reduce((sum, delay) => sum + Math.ceil(delay.seconds * context.sampleRate) * 2 * 4, 0);
  assert.ok(stereoBytes < 4 * 1024 * 1024, `Alignment allocated ${stereoBytes} bytes for short pad latency.`);
  assert.ok(delays.every(delay => delay.seconds >= 192 / context.sampleRate));
  for (const pad of pads) pad.dispose();
  assert.ok(delays.every(delay => delay.outputs.size === 0));
  assert.equal(delayStorageUsage(context).usedBytes, 0);
});

test('zero alignment keeps the direct path and capacity is reused until the requested delay exceeds it', () => {
  const { context, output, delays } = rig(), pad = new LatencyPad(context, output);
  const input = pad.input as unknown as { outputs: Set<unknown> };
  pad.setFrames(0);
  assert.equal(delays.length, 0);
  assert.deepEqual([...input.outputs], [output]);
  pad.setFrames(192);
  const capacity = Math.round(delays[0].seconds * context.sampleRate);
  pad.setFrames(capacity);
  assert.equal(delays.length, 1);
  assert.equal(delays[0].values.at(-1), capacity / context.sampleRate);
  pad.setFrames(capacity + 1);
  assert.equal(delays.length, 2);
  assert.equal(delays[0].outputs.size, 0);
  pad.setFrames(0);
  assert.deepEqual([...input.outputs], [output]);
  assert.ok(delays.every(delay => delay.outputs.size === 0));
  assert.equal(delayStorageUsage(context).usedBytes, 0);
  assert.throws(() => pad.setFrames(.5), /Invalid insert latency/);
  assert.throws(() => pad.setFrames(context.sampleRate * 11), /Invalid insert latency/);
  assert.deepEqual([...input.outputs], [output]);
});

test('failed growth retains the current audio path and a successful retry retires its old reservation', () => {
  const { context, output, delays } = rig(), pad = new LatencyPad(context, output);
  const input = pad.input as unknown as { outputs: Set<unknown> };
  pad.setFrames(192);
  const original = delays[0], used = delayStorageUsage(context).usedBytes;
  const availableFrames = (DELAY_STORAGE_BUDGET_BYTES - used) / 8 - 256;
  const pressure = reserveDelayStorage(context, availableFrames / context.sampleRate);
  assert.throws(() => pad.setFrames(1024), /Audio delay memory is full/);
  assert.equal(delays.length, 1, 'budget rejection occurs before native allocation');
  assert.deepEqual([...input.outputs], [original]);
  assert.deepEqual([...original.outputs], [output]);
  assert.equal(original.values.at(-1), 192 / context.sampleRate);
  pressure.release();
  assert.equal(delayStorageUsage(context).usedBytes, used);
  const create = context.createDelay.bind(context);
  context.createDelay = () => { throw Error('native allocation failed'); };
  assert.throws(() => pad.setFrames(1024), /native allocation failed/);
  assert.equal(delayStorageUsage(context).usedBytes, used);
  assert.deepEqual([...input.outputs], [original]);
  context.createDelay = create;
  pad.setFrames(1024);
  assert.equal(delays.length, 2);
  assert.equal(original.outputs.size, 0);
  assert.ok(delayStorageUsage(context).usedBytes > used);
  pad.dispose(); pad.dispose();
  assert.equal(delayStorageUsage(context).usedBytes, 0);
});
