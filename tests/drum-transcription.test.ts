import test from 'node:test';
import assert from 'node:assert/strict';
import { transcribeDrums } from '../src/studio/drumAnalysis';
import { encodeWav } from '../src/audio/wav';
import { acousticDrumFixture, referenceHits } from './drum-take-fixture';

test('detects off-grid attacks and classifies independent acoustic kick, snare and hat performances', async (t) => {
  for (const inverted of [false, true]) {
    const offset = .237;
    const result = await transcribeDrums(await acousticDrumFixture(offset,inverted),120,8,offset);
    const unmatched = new Set(result.clip.hits);
    const matches = referenceHits.flatMap(([second,note]) => {
      const hit = [...unmatched].sort((a,b) => Math.abs(a.beat/2-second)-Math.abs(b.beat/2-second))[0];
      if (!hit || Math.abs(hit.beat/2-second)>.025) return [];
      unmatched.delete(hit);
      return [{errorMs: Math.abs(hit.beat/2-second)*1000,correct:hit.note===note}];
    });
    const correct=matches.filter(m=>m.correct).length;
    const maximum=Math.max(...matches.map(m=>m.errorMs));
    t.diagnostic(JSON.stringify({stereo:inverted?'opposite polarity':'panned',expected:referenceHits.length,
      detected:result.clip.hits.length,matched:matches.length,correctClasses:correct,
      extra:unmatched.size,maxOnsetErrorMs:Number(maximum.toFixed(2))}));
    assert(matches.length>=19 && unmatched.size<=1);
    assert(correct>=18 && maximum<=20);
    assert(result.clip.hits.some(h=>Math.abs(h.beat*4-Math.round(h.beat*4))>.1),'unsnapped groove');
    assert(new Set(result.clip.hits.map(h=>h.velocity)).size>8);
    assert(result.clip.hits.every(h=>Number.isInteger(h.velocity)&&h.velocity>=1&&h.velocity<=127));
  }
});

test('rejects silent or missing excerpts and bounds detection to the selected scene', async () => {
  const empty=encodeWav([new Int16Array(16000*2).buffer],16000);
  await assert.rejects(transcribeDrums(empty,120,4,0),/No clear drum attacks/);
  await assert.rejects(transcribeDrums(empty,120,4,4),/40 ms/);
  await assert.rejects(transcribeDrums(empty,0,4,0),/tempo/);
  const cropped=await transcribeDrums(await acousticDrumFixture(),120,4,0);
  assert.equal(cropped.seconds,2);
  assert(cropped.clip.hits.every(hit=>hit.beat<4));
});
