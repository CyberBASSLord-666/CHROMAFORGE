import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, parseProject, serializeProject, FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { parseMonitorPatch } from '../src/native/monitorPatch';

test('a saved rack restores each native effect configuration without a live connection or local credentials', () => {
  const studio = emptyStudio();
  const track = (name: string, level: number) => {
    const t = newTrack('synth', name, FACTORY_PRESETS[0]);
    t.nativeMonitor = {
      effect: { id: 'desk-1', name: 'Tape', kind: 'effect', parameters: { gain: level }, tail: 0 },
      ...(level > 0.5 ? { bypass: true as const } : {}),
    };
    return t;
  };
  studio.tracks = [track('Strings', 0.3), track('Keys', 0.8)];
  const saved = makeProject(
    'Live channels',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  assert.equal(saved.version, 15);
  const json = serializeProject(saved);
  assert.doesNotMatch(json, /authorization|token|127\.0\.0\.1|sessionKey/i);
  assert.deepEqual(
    parseProject(json).studio.tracks.map((t) => t.nativeMonitor),
    studio.tracks.map((t) => t.nativeMonitor),
  );
  assert.throws(
    () =>
      parseMonitorPatch({
        effect: { ...studio.tracks[0].nativeMonitor!.effect, kind: 'instrument' },
      }),
    /effect/,
  );
  assert.throws(() =>
    parseMonitorPatch({ effect: studio.tracks[0].nativeMonitor!.effect, bypass: 'yes' }),
  );
});
