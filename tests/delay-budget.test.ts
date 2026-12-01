import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudgetedDelay, DELAY_STORAGE_BUDGET_BYTES, delayStorageBytes, delayStorageUsage,
  reserveDelayStorage, type DelayStorageLease } from '../src/audio/delayBudget';
import { TrackEffects } from '../src/audio/trackEffects';
import { DrumPadDevices } from '../src/audio/drumPadDevices';
import { neutralChannel } from '../src/studio/channelSettings';
import { newTrackEffect } from '../src/studio/trackEffects';

class Parameter {
  value = 0;
  setValueAtTime(value: number) { this.value = value; return this; }
  setTargetAtTime(value: number) { this.value = value; return this; }
  linearRampToValueAtTime(value: number) { this.value = value; return this; }
  cancelAndHoldAtTime() { return this; }
  cancelScheduledValues() { return this; }
}
class Node {
  readonly outputs = new Set<Node>();
  gain = new Parameter(); frequency = new Parameter(); Q = new Parameter(); pan = new Parameter(); delayTime = new Parameter();
  threshold = new Parameter(); ratio = new Parameter(); knee = new Parameter(); attack = new Parameter(); release = new Parameter();
  connect(output: Node) { this.outputs.add(output); return output; }
  disconnect(output?: Node) {
    if (output) { if (!this.outputs.delete(output)) throw Error('Not connected.'); }
    else this.outputs.clear();
  }
}
function probe(state: 'running' | 'suspended' = 'suspended') {
  const nodes: Node[] = [];
  const create = () => { const node = new Node(); nodes.push(node); return node; };
  const ctx = { sampleRate: 48000, currentTime: 0, state, createGain: create, createDelay: create,
    createBiquadFilter: create, createStereoPanner: create, createChannelSplitter: create,
    createChannelMerger: create, createDynamicsCompressor: create } as unknown as BaseAudioContext;
  return { ctx, nodes, create };
}
function leaveOneLongDelay(ctx: BaseAudioContext) {
  const bytes = delayStorageBytes(ctx.sampleRate, 32), leases: DelayStorageLease[] = [];
  while (delayStorageUsage(ctx).usedBytes + 2 * bytes <= DELAY_STORAGE_BUDGET_BYTES)
    leases.push(reserveDelayStorage(ctx, 32));
  return leases;
}

test('delay storage has an exact context-wide boundary, isolated contexts and idempotent release', () => {
  const { ctx } = probe(), other = probe().ctx;
  const bytes = DELAY_STORAGE_BUDGET_BYTES / 16;
  const seconds = (bytes / 8 - 256) / ctx.sampleRate;
  assert.equal(delayStorageBytes(ctx.sampleRate, seconds), bytes);
  const leases = Array.from({ length: 16 }, () => reserveDelayStorage(ctx, seconds));
  assert.equal(delayStorageUsage(ctx).usedBytes, DELAY_STORAGE_BUDGET_BYTES);
  assert.throws(() => reserveDelayStorage(ctx, 0.001), /Audio delay memory is full/);
  assert.equal(delayStorageUsage(ctx).usedBytes, DELAY_STORAGE_BUDGET_BYTES);
  const independent = reserveDelayStorage(other, 32);
  for (const lease of leases) { lease.release(); lease.release(); }
  assert.equal(delayStorageUsage(ctx).usedBytes, 0);
  assert.equal(delayStorageUsage(other).usedBytes, independent.bytes); independent.release();
  for (const invalid of [NaN, Infinity, -1, 0]) assert.throws(() => delayStorageBytes(48000, invalid), /capacity/);
});

test('native delay allocation failures release their reservation and disposal releases exactly once', () => {
  const { ctx } = probe(), original = ctx.createDelay;
  ctx.createDelay = () => { throw Error('Native allocation failure'); };
  assert.throws(() => createBudgetedDelay(ctx, 32), /Native allocation failure/);
  assert.equal(delayStorageUsage(ctx).usedBytes, 0);
  ctx.createDelay = original;
  const delay = createBudgetedDelay(ctx, 0.1);
  assert.equal(delayStorageUsage(ctx).usedBytes, delay.bytes);
  delay.dispose(); delay.dispose(); assert.equal(delayStorageUsage(ctx).usedBytes, 0);
});

test('partial serial and nested graph failures retain the old graph and release all new leases', () => {
  for (const nested of [false, true]) {
    const { ctx, nodes, create } = probe(), source = create(), destination = create();
    const graph = new TrackEffects(ctx, source as unknown as AudioNode, destination as unknown as AudioNode);
    const rack = newTrackEffect('rack');
    const original = nested ? [rack] : [newTrackEffect('filter')]; graph.set(original, true);
    const oldConnections = [...source.outputs];
    const delays = [newTrackEffect('delay'), newTrackEffect('delay')];
    const next = nested ? [{ ...rack, chains: rack.chains.map((chain, i) => i ? chain : { ...chain, effects: delays }) }] : delays;
    const leases = leaveOneLongDelay(ctx), used = delayStorageUsage(ctx).usedBytes;
    const start = nodes.length;
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.throws(() => graph.set(next, true), /Audio delay memory is full/);
      assert.deepEqual([...source.outputs], oldConnections);
      assert.equal(delayStorageUsage(ctx).usedBytes, used);
      assert(nodes.slice(start).every(node => node.outputs.size === 0), 'failed graph nodes must be disconnected');
    }
    for (const lease of leases) lease.release();
    graph.set(next, true); // Same object retries successfully; a failed set cannot commit its identity.
    assert.equal(delayStorageUsage(ctx).usedBytes, 2 * delayStorageBytes(ctx.sampleRate, 32));
    graph.dispose(); assert.equal(delayStorageUsage(ctx).usedBytes, 0);
  }
});

test('retiring crossfades retain their leases until actual disposal', async () => {
  const { ctx, create } = probe('running');
  const graph = new TrackEffects(ctx, create() as unknown as AudioNode, create() as unknown as AudioNode);
  const bytes = delayStorageBytes(ctx.sampleRate, 32);
  graph.set([newTrackEffect('delay')], true); assert.equal(delayStorageUsage(ctx).usedBytes, bytes);
  graph.set([newTrackEffect('delay')]); assert.equal(delayStorageUsage(ctx).usedBytes, 2 * bytes);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(delayStorageUsage(ctx).usedBytes, bytes);
  graph.dispose(); assert.equal(delayStorageUsage(ctx).usedBytes, 0);
});

test('a failed pad rack replacement retains existing pad inputs and does not leak capacity', () => {
  const { ctx, create } = probe(), graph = new DrumPadDevices(ctx, create() as unknown as AudioNode);
  const pad = { note: 36, assetId: 'source', gain: 1,
    devices: { ...neutralChannel, effects: [newTrackEffect('filter')] } };
  graph.set([pad], true); const input = graph.input(36);
  const next = [{ ...pad, devices: { ...neutralChannel, effects: [newTrackEffect('delay'), newTrackEffect('delay')] } }];
  const leases = leaveOneLongDelay(ctx), used = delayStorageUsage(ctx).usedBytes;
  assert.throws(() => graph.set(next), /Audio delay memory is full/);
  assert.equal(graph.input(36), input); assert.equal(delayStorageUsage(ctx).usedBytes, used);
  for (const lease of leases) lease.release();
  graph.set(next); assert.notEqual(graph.input(36), input);
  graph.dispose(); assert.equal(delayStorageUsage(ctx).usedBytes, 0);
});
