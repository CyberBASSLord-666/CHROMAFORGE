import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import { neutralChannel } from '../src/studio/channelSettings';
import { defaultTrackEffect, updateTrackEffect, setEffectParameter } from '../src/studio/trackEffects';
import { effectAddresses, mixBase, mixAddressLabel } from '../src/studio/mixTargets';
import { editMixPoint, mixKey, mixEffectSampler, pruneDeviceAutomation } from '../src/studio/mixAutomation';
import { MixCapture, applyMixTake, sameMixStructure } from '../src/studio/mixCapture';
import { makeProject, parseProject } from '../src/model/project';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { defaultControllerSettings } from '../src/model/controller';

function fixture() {
  const studio = emptyStudio(), track = newTrack('synth', 'Lead', FACTORY_PRESETS[0]);
  const rack = defaultTrackEffect('rack', 'rack');
  rack.chains[0].id = 'a'; rack.chains[1].id = 'b';
  rack.chains[0].effects = [defaultTrackEffect('filter', 'cutoff')];
  rack.chains[1].effects = [defaultTrackEffect('delay', 'echo')];
  track.id = 'lead'; track.devices = { ...neutralChannel, effects: [rack] };
  studio.tracks = [track];
  return studio;
}
const frequency = { target: 'effect/filter/frequency', trackId: 'lead', effectId: 'cutoff' } as const;
const point = (beat: number, value: number) => ({ beat, value, curve: 'linear' as const });

test('nested device envelopes follow immutable identities through reordering and project reload', () => {
  let studio = editMixPoint(fixture(), frequency, null, point(0, 200));
  studio = editMixPoint(studio, frequency, null, point(8, 10000));
  const track = studio.tracks[0], rack = track.devices!.effects![0];
  assert.equal(rack.kind, 'rack');
  if (rack.kind !== 'rack') return;
  const reordered = parseStudio({ ...studio, tracks: [{ ...track,
    devices: { ...track.devices, effects: [{ ...rack, chains: [...rack.chains].reverse() }] } }] });
  assert.equal(mixEffectSampler(reordered, track.id)!('cutoff', 'frequency', 4), 5100);
  assert.match(mixAddressLabel(reordered, frequency), /Lead.*Chain A.*Filter frequency/);
  const project = makeProject('Rack', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), defaultControllerSettings(), studio);
  assert.equal(project.version, 18);
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).studio.automation, studio.automation);
});

test('effect automation rejects dangling, wrong-kind and extra identities; deletion prunes only its own lanes', () => {
  const studio = editMixPoint(fixture(), frequency, null, point(0, 800));
  assert.throws(() => parseStudio({ ...studio, automation: [{ ...studio.automation![0], effectId: 'missing' }] }), /device|parameter/i);
  assert.throws(() => parseStudio({ ...studio, automation: [{ ...studio.automation![0], target: 'effect/delay/time' }] }), /device|parameter/i);
  assert.throws(() => parseStudio({ ...studio, automation: [{ target: 'gain', trackId: 'lead', effectId: 'cutoff', points: [point(0, 0.5)] }] }), /device|identity/i);
  const removed = { ...studio, tracks: studio.tracks.map(track => ({ ...track, devices: { ...neutralChannel } })) };
  assert.throws(() => parseStudio(removed), /device|parameter/i);
  assert.equal(parseStudio(pruneDeviceAutomation(removed)).automation, undefined);
  assert.equal(studio.automation!.length, 1);
});

test('Latch captures nested numeric controls in one pass, preserves identity and restores the original value after its range', () => {
  const original = fixture(), recorder = new MixCapture();
  recorder.start(original, 1, 'arrangement', { mode: 'latch' });
  const moved = { ...original, tracks: original.tracks.map(track => ({ ...track,
    devices: { ...track.devices!, effects: updateTrackEffect(track.devices!.effects!, 'cutoff',
      effect => setEffectParameter(effect, 'frequency', 1200)) } })) };
  assert.equal(sameMixStructure(original, moved), true);
  recorder.edit(moved, 2);
  recorder.finish(6);
  const result = applyMixTake(original, recorder.getSnapshot().take!);
  const lane = result.automation!.find(lane => mixKey(lane) === mixKey(frequency))!;
  assert.equal(lane.effectId, 'cutoff');
  const sample = mixEffectSampler(result, 'lead')!;
  assert.equal(sample('cutoff', 'frequency', 1), 4000);
  assert.equal(sample('cutoff', 'frequency', 4), 1200);
  assert.equal(sample('cutoff', 'frequency', 6), 4000);
  assert.equal(sample.points!('cutoff', 'frequency'), lane.points);
  assert.equal(mixBase(original, frequency), 4000);
  const switched = { ...moved, tracks: moved.tracks.map(track => ({ ...track,
    devices: { ...track.devices!, enabled: false } })) };
  assert.equal(sameMixStructure(original, switched), false);
});

test('device and branch controls enumerate only existing numeric targets and never alias repeated kinds', () => {
  const studio = fixture(), track = studio.tracks[0];
  const addresses = effectAddresses(track.id, track.devices!.effects);
  assert.equal(new Set(addresses.map(mixKey)).size, addresses.length);
  assert.ok(addresses.some(address => address.effectId === 'a' && address.target === 'effect/chain/gain'));
  assert.ok(addresses.some(address => address.effectId === 'echo' && address.target === 'effect/delay/feedback'));
  assert.ok(addresses.every(address => Number.isFinite(mixBase(studio, address))));
});
