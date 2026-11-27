import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav } from '../src/audio/wav';
import { emptyTimeline, addTimelineTrack } from '../src/timeline/model';
import { openTimelineAudio } from '../src/timeline/assets';
import { newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { bounceToTimeline, type BounceRequest } from '../src/studio/bounceToTimeline';

const track = newTrack('synth', 'Prism', FACTORY_PRESETS[0]);
const sample = encodeWav([new Float32Array(16000).fill(0.25).buffer], 8000, 'float32');
const request = (ctrl = new AbortController()): BounceRequest => ({
  trackId: track.id,
  tailSeconds: 2,
  signal: ctrl.signal,
  onProgress: () => {},
});
test('isolated stereo float audio becomes one named muted track and comp from beat zero through its complete source duration', async () => {
  const timeline = addTimelineTrack(emptyTimeline(140), 'Prism · bounce');
  const { next, name } = await bounceToTimeline(
    timeline,
    track,
    request(),
    async (options) => {
      assert.equal(options.trackId, track.id);
      assert.equal(options.studioTrackOnlyLength, true);
      assert.equal(options.tailSeconds, 2);
      return sample;
    },
    () => {},
    () => {},
  );
  assert.equal(name, 'Prism · bounce (2)');
  assert.equal(timeline.tracks.length, 1);
  const t = next.tracks[1],
    take = t.takes[0],
    ref = next.assets[0];
  assert.equal(t.mute, true);
  assert.equal(t.solo, false);
  assert.equal(take.startBeat, 0);
  assert.equal(take.warp.at(-1)?.second, 1);
  assert.equal(t.sections[0].endBeat, 140 / 60);
  const reader = await openTimelineAudio(ref);
  assert.equal((await reader.readFrames(2000, 1))[1][0], 0.25);
});
test('cancellation between decoding and storage or a changed session prevents every Timeline edit', async () => {
  for (const stale of [true, false]) {
    const ctrl = new AbortController(),
      r = request(ctrl);
    let current = true,
      edited = false;
    r.onProgress = (p) => {
      if (p > 0.8) {
        if (stale) current = false;
        else ctrl.abort();
      }
    };
    await assert.rejects(
      bounceToTimeline(
        emptyTimeline(),
        track,
        r,
        async () => sample,
        () => {
          if (!current) throw Error('session changed');
        },
        () => {
          edited = true;
        },
      ),
      stale ? /session changed/ : /abort/i,
    );
    assert.equal(edited, false);
  }
});
test('storage failure preserves previous Timeline and does not publish any clip', async (ctx) => {
  const orig = IDBDatabase.prototype.transaction;
  ctx.mock.method(
    IDBDatabase.prototype,
    'transaction',
    function (
      this: IDBDatabase,
      stores: string | string[],
      mode?: IDBTransactionMode,
      options?: IDBTransactionOptions,
    ) {
      if (mode === 'readwrite') throw new DOMException('Storage full', 'QuotaExceededError');
      return orig.call(this, stores, mode, options);
    },
  );
  let edited = false;
  await assert.rejects(
    bounceToTimeline(
      emptyTimeline(),
      track,
      request(),
      async () => sample,
      () => {},
      () => {
        edited = true;
      },
    ),
    /Storage full/,
  );
  assert.equal(edited, false);
});

test('only muted prints from a pristine grid are excluded from the Studio master, preserving explicit session lengths and full stem contents', async () => {
  const { linkedTimelineSeconds } = await import('../src/timeline/dsp');
  const { parseTimeline } = await import('../src/timeline/model');
  const print = async (t: ReturnType<typeof emptyTimeline>) =>
    (
      await bounceToTimeline(
        t,
        track,
        request(),
        async () => sample,
        () => {},
        () => {},
      )
    ).next;
  const first = await print(emptyTimeline(120)),
    second = await print(first);
  assert.equal(first.tracks[0].studioPrint, true);
  assert.equal(second.tracks[1].studioPrint, true);
  const reopened = parseTimeline(JSON.parse(JSON.stringify(second)));
  assert.equal(linkedTimelineSeconds(reopened), 0);
  assert.equal(linkedTimelineSeconds(reopened, true), 1);
  assert.equal(reopened.lengthBeats, 64);
  reopened.tracks[0].mute = false;
  assert.equal(linkedTimelineSeconds(reopened), 32);
  const authored = await print({ ...emptyTimeline(120), lengthBeats: 128 });
  assert.equal(authored.tracks[0].studioPrint, undefined);
  assert.equal(linkedTimelineSeconds(authored), 64);
  assert.throws(
    () => parseTimeline({ ...first, tracks: [{ ...first.tracks[0], studioPrint: 'yes' }] }),
    /print marker/,
  );
});
