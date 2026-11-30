import { collectNotes, noteName, updateNotes } from '../editor/sequence';
import { eachKeyPressure } from '../editor/keyPressure';
import { MAX_EVENTS, type Layer, type TimedEvent } from '../loop/phrase';
import type { StudioState } from './model';
import { newId } from '../model/types';
import { phraseFingerprint, type SynthClip } from './continuity';

export interface BatchNoteEdit {
  semitones: number;
  velocityPercent: number;
  lowPitch: number;
  highPitch: number;
  fromBeat: number;
  toBeat: number;
}
export const defaultBatchEdit: BatchNoteEdit = {
  semitones: 0,
  velocityPercent: 100,
  lowPitch: 0,
  highPitch: 127,
  fromBeat: 0,
  toBeat: 32,
};
export interface ClipAddress {
  trackId: string;
  sceneId: string;
}
export const slotKey = ({ trackId, sceneId }: ClipAddress) => JSON.stringify([trackId, sceneId]);

function validate(edit: BatchNoteEdit) {
  if (!Number.isInteger(edit.semitones) || Math.abs(edit.semitones) > 48)
    throw Error('Choose a transpose amount from −48 to +48 whole semitones.');
  if (
    !Number.isFinite(edit.velocityPercent) ||
    edit.velocityPercent < 1 ||
    edit.velocityPercent > 200
  )
    throw Error('Choose a velocity from 1% to 200%.');
  if (
    !Number.isInteger(edit.lowPitch) ||
    !Number.isInteger(edit.highPitch) ||
    edit.lowPitch < 0 ||
    edit.highPitch > 127 ||
    edit.highPitch < edit.lowPitch
  )
    throw Error('Choose an ascending MIDI pitch range from 0 to 127.');
  if (
    !Number.isFinite(edit.fromBeat) ||
    !Number.isFinite(edit.toBeat) ||
    edit.fromBeat < 0 ||
    edit.toBeat > 32 ||
    edit.toBeat <= edit.fromBeat
  )
    throw Error('Choose a clip-local start and end between 0 and 32 beats.');
}

function editLayer(layer: Layer, beats: number, op: BatchNoteEdit) {
  const notes = collectNotes(layer);
  const selected = notes.filter(
    (n) =>
      n.pitch >= op.lowPitch &&
      n.pitch <= op.highPitch &&
      n.start >= op.fromBeat &&
      n.start < op.toBeat,
  );
  let changed = 0;
  const offsets = new Map<number, number>();
  const affected = new Set<string>();
  const pitchKey = (source: string, pitch: number) => JSON.stringify([source, pitch]);
  let next = updateNotes(
    layer,
    selected,
    (n) => {
      const pitch = n.pitch + op.semitones;
      if (pitch < 0 || pitch > 127)
        throw Error(
          noteName(n.pitch) +
            ' would fall outside MIDI 0–127. Narrow the pitch selection or transpose fewer semitones.',
        );
      const velocity =
        op.velocityPercent === 100
          ? n.velocity
          : Math.min(1, (n.velocity * op.velocityPercent) / 100);
      if (pitch !== n.pitch) {
        affected.add(pitchKey(n.source, n.pitch));
        affected.add(pitchKey(n.source, pitch));
        offsets.set(n.on, pitch);
      }
      if (pitch !== n.pitch || velocity !== n.velocity) changed++;
      return { ...n, pitch, velocity };
    },
    beats,
  );
  if (
    affected.size &&
    layer.events.some(({ event }) => event.type === 'pressure' && event.note !== undefined)
  ) {
    // Bind affected poly-pressure lanes to their original voices so two keys
    // transposed into a unison keep their own performance, including pedal tails.
    const soundingAfter = new Set<number>();
    eachKeyPressure(next, collectNotes(next), (index, owners) => {
      if (owners.size) soundingAfter.add(index);
    });
    const replacements = new Map<number, TimedEvent[]>();
    let eventCount = next.events.length;
    eachKeyPressure(layer, notes, (index, owners) => {
      const { beat, event } = layer.events[index];
      if (
        event.type !== 'pressure' ||
        event.note === undefined ||
        !affected.has(pitchKey(event.source, event.note))
      )
        return;
      if (!owners.size && !soundingAfter.has(index)) return;
      eventCount += owners.size - 1;
      if (eventCount > MAX_EVENTS)
        throw Error('The edited polyphonic pressure would exceed the phrase event limit.');
      replacements.set(
        index,
        [...owners].map((n) => ({
          beat,
          event: {
            type: 'noteExpression',
            source: n.source,
            id: n.id,
            note: offsets.get(n.on) ?? n.pitch,
            dimension: 'pressure',
            value: event.value,
          },
        })),
      );
    });
    if (replacements.size)
      next = {
        ...next,
        events: next.events.flatMap((item, index) => replacements.get(index) ?? [item]),
      };
  }
  return { layer: next, matched: selected.length, changed };
}

/** Edit Session source slots once, independent of their arrangement occurrence count. */
export function batchEditNotes(
  studio: StudioState,
  slots: readonly ClipAddress[],
  op: BatchNoteEdit,
) {
  validate(op);
  const remaining = new Set(slots.map(slotKey));
  let matched = 0,
    notesChanged = 0,
    clipsChanged = 0;
  const tracks = studio.tracks.map((track) => {
    let clips = track.clips;
    const linked = new Map<string, { sceneId: string; original: SynthClip }[]>();
    for (const [sceneId, clip] of Object.entries(track.clips)) {
      if (!remaining.delete(slotKey({ trackId: track.id, sceneId }))) continue;
      if (clip.kind !== 'synth') throw Error('Select melodic MIDI clip sources.');
      let changed = 0,
        eventCount = 0;
      const layers = clip.phrase.layers.map((layer) => {
        const r = editLayer(layer, clip.phrase.bars * 4, op);
        matched += r.matched;
        changed += r.changed;
        eventCount += r.layer.events.length;
        if (eventCount > MAX_EVENTS)
          throw Error('The edited clip would exceed the phrase event limit.');
        return r.layer;
      });
      const boundary = clip.continuity;
      // Uniform edits have the same meaning for every carried attack and release.
      // Partial beat selections or expanded pressure events need standalone boundaries.
      if (
        boundary &&
        op.fromBeat === 0 &&
        op.toBeat >= clip.phrase.bars * 4 &&
        boundary.fingerprint === phraseFingerprint(clip.phrase) &&
        !clip.phrase.layers[0].events.some(
          ({ event }) => event.type === 'pressure' && event.note !== undefined,
        )
      ) {
        const group = linked.get(boundary.chain) ?? [];
        group.push({ sceneId, original: clip });
        linked.set(boundary.chain, group);
      }
      if (!changed) continue;
      clipsChanged++;
      notesChanged += changed;
      if (clips === track.clips) clips = { ...clips };
      clips[sceneId] = { kind: 'synth', phrase: { ...clip.phrase, layers },
        ...(clip.launch ? { launch: clip.launch } : {}) };
    }
    for (const group of linked.values()) {
      if (!group.some(({ sceneId, original }) => clips[sceneId] !== original)) continue;
      const chain = newId();
      for (const { sceneId, original } of group) {
        const current = clips[sceneId] as SynthClip;
        const boundary = original.continuity!;
        clips[sceneId] = {
          ...current,
          continuity: {
            ...boundary,
            chain,
            fingerprint: phraseFingerprint(current.phrase),
            releases: boundary.releases.map((r) => {
              if (!op.semitones || r.event.note < op.lowPitch || r.event.note > op.highPitch)
                return r;
              const note = r.event.note + op.semitones;
              if (note < 0 || note > 127)
                throw Error('A carried note would exceed MIDI 0–127. Narrow the pitch selection.');
              return { ...r, event: { ...r.event, note } };
            }),
          },
        };
      }
    }
    return clips === track.clips ? track : { ...track, clips };
  });
  if (remaining.size) throw Error('A selected clip was removed. Select the current sources again.');
  return {
    studio: clipsChanged ? { ...studio, tracks } : studio,
    matched,
    notesChanged,
    clipsChanged,
  };
}
