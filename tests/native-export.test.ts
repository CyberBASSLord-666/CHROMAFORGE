import { strict as assert } from 'node:assert';
import test from 'node:test';
import type { NativePrint } from '../src/native/print';
import { freezeSourceKey, type FrozenTrack } from '../src/studio/freeze';
import { demoStudio, type StudioState, type StudioTrack } from '../src/studio/model';
import { nativeExportEffects } from '../src/studio/nativeExport';

const bpm = 120;
const effect: NativePrint = {
  id: 'two-stage-tape',
  name: 'Tape and echo',
  kind: 'effect',
  parameters: { '1/drive': 0.42, '2/mix': 0.25 },
  tail: 0,
};

function portablePrint(studio: StudioState, track: StudioTrack, plugin: NativePrint): FrozenTrack {
  const frames = 44100;
  return {
    sourceKey: freezeSourceKey(studio, track, bpm),
    bpm,
    asset: {
      id: 'a'.repeat(64),
      name: 'track-print.wav',
      channels: 2,
      sampleRate: 44100,
      frames,
      duration: 1,
      bytes: 58 + 8 * frames,
    },
    nativeInsert: { plugin, latencyFrames: 37, bypass: false },
  };
}

test('offline export identifies changed controls, a different chain, an outdated source and a bypassed print', () => {
  const studio = demoStudio();
  const track = studio.tracks.find((item) => item.kind === 'synth')!;
  track.nativeMonitor = { effect };
  const state = (item: StudioTrack) => nativeExportEffects(studio, bpm, [item]).map((row) => row.state);
  assert.deepEqual(state(track), ['live-only']);

  // A saved program's parameter names may reappear in a different JSON key order.
  const sameEffect = { ...effect, parameters: { '2/mix': 0.25, '1/drive': 0.42 } };
  const print = portablePrint(studio, track, sameEffect);
  const printed = { ...track, frozen: print };
  assert.deepEqual(state(printed), []);
  const otherChain = { ...effect, id: 'other-chain' };
  const otherControls = { ...effect, parameters: { ...effect.parameters, '1/drive': 0.1 } };
  assert.deepEqual(state({ ...printed, nativeMonitor: { effect: otherChain } }), ['different-print']);
  assert.deepEqual(state({ ...printed, nativeMonitor: { effect: otherControls } }), ['different-print']);
  assert.deepEqual(state({ ...printed, patch: { ...printed.patch, cutoff: 800 } }), ['stale-print']);
  const bypassed = { ...print, nativeInsert: { ...print.nativeInsert!, bypass: true } };
  assert.deepEqual(state({ ...printed, frozen: bypassed }), ['bypassed-print']);
});

test('rack export guidance only includes selected internal tracks whose live effect is enabled', () => {
  const studio = demoStudio();
  const [drums, bass, keys] = studio.tracks;
  for (const track of studio.tracks) track.nativeMonitor = { effect };
  drums.route = { group: 'rhythm', echo: 0, room: 0 };
  bass.route = { group: 'rhythm', echo: 0, room: 0 };
  const names = (selection: StudioTrack[]) =>
    nativeExportEffects(studio, bpm, selection).map((row) => row.track.name);
  assert.deepEqual(names([keys]), [keys.name]);
  const rhythm = studio.tracks.filter((track) => track.route?.group === 'rhythm');
  assert.deepEqual(names(rhythm), [drums.name, bass.name]);
  assert.deepEqual(names([]), []);

  bass.nativeMonitor = { effect, bypass: true };
  keys.midiOut = { portId: 'keys-out', portName: 'Hardware synth', channel: 1 };
  assert.deepEqual(names(studio.tracks), [drums.name]);
  delete drums.nativeMonitor;
  assert.deepEqual(names(studio.tracks), []);
});

test('a drum track can be printed and an overlength arrangement explains the live-recording fallback', () => {
  const studio = demoStudio();
  const [drums, bass] = studio.tracks;
  drums.nativeMonitor = { effect };
  bass.nativeMonitor = { effect };
  const guidance = (session: StudioState, track: StudioTrack) => nativeExportEffects(session, bpm, [track])[0];
  assert.equal(guidance(studio, drums).state, 'live-only');
  assert.equal(guidance(studio, drums).printReason, '');
  assert.equal(guidance(studio, bass).printReason, '');
  const long = { ...studio, arrangement: studio.arrangement.map((step) => ({ ...step, repeats: 32 })) };
  assert.match(guidance(long, bass).printReason, /108 seconds/);
  assert.match(guidance(long, drums).printReason, /108 seconds/);
});
