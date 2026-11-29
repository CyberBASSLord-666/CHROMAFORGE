import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav } from '../src/audio/wav';
import { FACTORY_PRESETS } from '../src/model/presets';
import {
  addTimelineTrack,
  beatToSeconds,
  emptyTimeline,
  parseTimeline,
} from '../src/timeline/model';
import { openTimelineAudio } from '../src/timeline/assets';
import { emptyStudio, newTrack } from '../src/studio/model';
import { consolidateRange, type ConsolidateRequest } from '../src/studio/consolidateRange';

function session() {
  const studio = emptyStudio();
  studio.scenes = [{ id: 'A', name: 'Verse', bars: 2 }];
  studio.arrangement = [{ id: 'one', sceneId: 'A', repeats: 1 }];
  studio.conductor = {
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 2, bpm: 60 },
    ],
    meter: [],
  };
  const source = newTrack('drums', 'Beat', FACTORY_PRESETS[0]);
  source.clips.A = { kind: 'drums', beats: 8, hits: [{ beat: 1.25, velocity: 100, note: 36 }] };
  studio.tracks = [source];
  const timeline = addTimelineTrack(emptyTimeline(90), 'Mic');
  timeline.tempo = [...timeline.tempo, { beat: 2, bpm: 150 }];
  const request: ConsolidateRequest = {
    range: { start: 1.25, end: 2.75 },
    lanes: ['studio/' + source.id, 'audio/' + timeline.tracks[0].id],
    signal: new AbortController().signal,
    onProgress: () => {},
  };
  const startFrame = Math.round(0.625 * 44100),
    endFrame = Math.round(1.75 * 44100);
  function wav(level: number) {
    return encodeWav(
      [new Float32Array((endFrame - startFrame) * 2).fill(level).buffer],
      44100,
      'float32',
    );
  }
  return { studio, timeline, request, wav };
}
test('fractional multitrack prints align across independent tempo clocks, survive parsing, batch undo, and remain individually identifiable on repeat', async () => {
  const { studio, timeline, request, wav } = session();
  let publishes = 0;
  const render = async (options: import('../src/studio/playback').RenderOptions) => {
    assert.deepEqual(options.range, request.range);
    assert.equal(options.timelineClip, true);
    assert.equal(options.tailSeconds, 0);
    return wav(options.trackId ? 0.275 : -0.375);
  };
  const { next, trackIds } = await consolidateRange(
    studio,
    timeline,
    120,
    request,
    render,
    () => {},
    () => {
      publishes++;
    },
  );
  assert.equal(publishes, 1);
  assert.equal(studio.tracks.length, 1);
  assert.equal(timeline.tracks.length, 1);
  assert.deepEqual(next.tracks[0], timeline.tracks[0]);
  assert.equal(new Set(trackIds).size, 2);
  const parsed = parseTimeline(JSON.parse(JSON.stringify(next)));
  for (const [index, track] of parsed.tracks.slice(1).entries()) {
    assert.equal(track.mute, true);
    assert.equal(track.sections.length, 1);
    const { startBeat, endBeat } = track.sections[0];
    assert.ok(Math.abs(beatToSeconds(startBeat, next.tempo) - 0.625) < 1e-10);
    assert.ok(
      Math.abs(beatToSeconds(endBeat, next.tempo) - 1.75) <= 1 / 44100,
      JSON.stringify({
        endBeat,
        time: beatToSeconds(endBeat, next.tempo),
        duration: parsed.assets[0].duration,
        tempo: next.tempo,
      }),
    );
    assert.equal(track.takes[0].warp.length, 3);
    const ref = parsed.assets.find((a) => a.id === track.takes[0].assetId)!;
    const reader = await openTimelineAudio(ref);
    assert.equal((await reader.readFrames(5000, 1))[0][0], Math.fround(index ? -0.375 : 0.275));
  }
  const again = await consolidateRange(
    studio,
    next,
    120,
    request,
    render,
    () => {},
    () => {},
  );
  assert.deepEqual(
    again.next.tracks.slice(3).map((t) => t.name),
    ['Beat · consolidated (2)', 'Mic · consolidated (2)'],
  );
  assert.equal(again.next.assets.length, 2);
});
test('no partial tracks publish when a later stem fails, when storage fails, when cancelled, or when the project changes', async (ctx) => {
  const { studio, timeline, request, wav } = session();
  for (const failure of ['render', 'abort', 'stale', 'frames', 'quota'] as const) {
    const abort = new AbortController();
    let count = 0,
      stale = false,
      committed = false;
    const original = IDBDatabase.prototype.transaction;
    const quota =
      failure === 'quota' &&
      ctx.mock.method(
        IDBDatabase.prototype,
        'transaction',
        function (
          this: IDBDatabase,
          names: string | string[],
          mode?: IDBTransactionMode,
          options?: IDBTransactionOptions,
        ) {
          if (mode === 'readwrite') throw new DOMException('Storage full', 'QuotaExceededError');
          return original.call(this, names, mode, options);
        },
      );
    try {
      await assert.rejects(
        consolidateRange(
          studio,
          timeline,
          120,
          { ...request, signal: abort.signal },
          async () => {
            if (++count === 2) {
              if (failure === 'render') throw Error('second stem failed');
              if (failure === 'abort') abort.abort();
              if (failure === 'stale') stale = true;
              if (failure === 'frames')
                return encodeWav([new Float32Array(88200).buffer], 44100, 'float32');
            }
            return wav(0.325);
          },
          () => {
            if (stale) throw Error('Song changed');
          },
          () => {
            committed = true;
          },
        ),
        {
          render: /second stem/,
          abort: /abort/i,
          stale: /Song changed/,
          frames: /did not match/,
          quota: /Storage full/,
        }[failure],
      );
      assert.equal(committed, false);
      assert.equal(timeline.tracks.length, 1);
    } finally {
      if (quota) quota.mock.restore();
    }
  }
});
