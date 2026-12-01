import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { RenderStream, TimelinePlayer } from '../src/timeline/render';
import { emptyTimeline } from '../src/timeline/model';

class WorkerProbe {
  static instances: WorkerProbe[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string; preventDefault(): void }) => void;
  onmessageerror?: () => void;
  requests: Record<string, unknown>[] = [];
  stopped = false;
  constructor() { WorkerProbe.instances.push(this); }
  postMessage(data: Record<string, unknown>) { this.requests.push(data); }
  terminate() { this.stopped = true; }
  reply(data: unknown = {}) { this.onmessage?.({ data }); }
}
function fixture() {
  const timeline = emptyTimeline(60);
  timeline.lengthBeats = 1;
  timeline.tracks = [{ id: 'audio', name: 'Recording', gain: 1, pan: 0, mute: false, solo: false,
    takes: [], sections: [{ id: 'section', takeId: 'take', startBeat: 0, endBeat: 1 }] }];
  return timeline;
}
function install(t: TestContext) {
  WorkerProbe.instances = [];
  const original = globalThis.Worker;
  globalThis.Worker = WorkerProbe as unknown as typeof Worker;
  t.after(() => { globalThis.Worker = original; });
}

test('Timeline workers use the requested output clock for window lengths and retain source metadata', async t => {
  install(t);
  const timeline = fixture(), stream = new RenderStream(timeline, undefined, 48000);
  const worker = WorkerProbe.instances[0];
  assert.equal(stream.total, 48000);
  assert.equal(worker.requests[0].sampleRate, 48000);
  assert.equal(worker.requests[0].timeline, timeline);
  worker.reply();
  const request = stream.readTracks(41001, 6999);
  await setImmediate();
  assert.deepEqual(worker.requests[1], { start: 41001, count: 6999, separate: true });
  const pcm = { audio: [new Float32Array(6999), new Float32Array(6999)] };
  worker.reply({ pcm });
  assert.equal(await request, pcm);
  stream.close();
  assert.equal(worker.stopped, true);
});

test('closing or failing before the first worker read retains the error without an unhandled startup rejection', async t => {
  install(t);
  for (const failure of ['closed', 'decode'] as const) {
    const stream = new RenderStream(fixture()), worker = WorkerProbe.instances.at(-1)!;
    if (failure === 'closed') stream.close();
    else worker.reply({ error: 'The source could not be decoded.' });
    // Node's test runner also fails this test if ready leaks an unhandled
    // rejection during calibration, before a consumer has requested PCM.
    await setImmediate();
    await assert.rejects(stream.read(0, 128), failure === 'closed'
      ? { name: 'AbortError' } : /source could not be decoded/);
    assert.equal(worker.stopped, true);
  }
});

test('a replaced preparation cannot publish or retain an old worker after the newer Timeline is ready', async t => {
  install(t);
  const engine = { state: 'running', now: 0, mixContext: { sampleRate: 48000 } as BaseAudioContext,
    masterMixInput: {} as AudioNode, start: async () => {}, onPanic: () => () => {} };
  const player = new TimelinePlayer(engine);
  t.after(() => player.dispose());
  const first = player.prepare(fixture());
  // Attach immediately, before the second preparation cancels this worker.
  const cancelled = assert.rejects(first, { name: 'AbortError' });
  await setImmediate();
  const oldWorker = WorkerProbe.instances[0];
  const nextTimeline = fixture();
  nextTimeline.lengthBeats = 2;
  const next = player.prepare(nextTimeline, 1);
  await setImmediate();
  const current = WorkerProbe.instances.at(-1)!;
  assert.notEqual(current, oldWorker);
  assert.equal(oldWorker.stopped, true);
  current.reply();
  await setImmediate();
  assert.deepEqual(current.requests[1], { start: 48000, count: 32768 });
  current.reply({ pcm: [new Float32Array(32768), new Float32Array(32768)] });
  await next;
  await cancelled;
  oldWorker.reply({ error: 'Obsolete source error' });
  assert.deepEqual(player.getSnapshot(), { state: 'preparing', error: null });
  assert.equal(player.getBeat(), 1);
  assert.equal(player.latencyFrames, 0);
  player.stop();
  assert.equal(current.stopped, true);
});
