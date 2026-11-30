import type { MidiPart, readMidi } from './midiImport';
import { previewParsedSong } from './songImport';
import { nodes, path, readLiveXml, value, type LiveNode } from './liveXml';

const MAX_BEATS = 1024;
const MAX_STRIKES = 32000;
const EPSILON = 1e-9;
function number(raw: string | undefined, label: string, fallback?: number): number {
  if (raw === undefined && fallback !== undefined) return fallback;
  if (raw === undefined || !raw.trim() || !Number.isFinite(Number(raw)))
    throw Error('Invalid Live ' + label + '.');
  return Number(raw);
}
function flag(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw Error('Invalid Live enabled/disabled flag.');
}
function slotClips(track: LiveNode, tag: string) {
  const slots = path(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList');
  return nodes(slots, 'ClipSlot').flatMap((slot) => nodes(path(slot, 'ClipSlot', 'Value'), tag));
}
function arrangementClips(track: LiveNode, tag: string) {
  const sequencer = path(track, 'DeviceChain', 'MainSequencer');
  return nodes(
    path(sequencer, tag === 'MidiClip' ? 'ClipTimeable' : 'Sample', 'ArrangerAutomation', 'Events'),
    tag,
  );
}
function setting(master: LiveNode | undefined, parameter: string, event: string, fallback: number) {
  const knob = path(master, 'DeviceChain', 'Mixer', parameter);
  const manual = number(value(knob, 'Manual'), parameter, fallback);
  const target = path(knob, 'AutomationTarget')?.attrs.Id;
  const env =
    target === undefined
      ? undefined
      : nodes(path(master, 'AutomationEnvelopes', 'Envelopes'), 'AutomationEnvelope').find(
          (e) => value(e, 'EnvelopeTarget', 'PointeeId') === target,
        );
  const events = nodes(path(env, 'Automation', 'Events'), event);
  // Two values at the same beat encode an instantaneous jump. Preserve both faces
  // until we have distinguished that jump from a ramp into a later point.
  const points = new Map<number, { first: number; last: number }>([
    [0, { first: manual, last: manual }],
  ]);
  for (const point of events) {
    const beat = Math.max(0, number(point.attrs.Time, parameter + ' position'));
    const current = number(point.attrs.Value, parameter);
    const previous = points.get(beat);
    points.set(beat, { first: previous?.first ?? current, last: current });
  }
  const ordered = [...points].sort((a, b) => a[0] - b[0]);
  return {
    points: ordered.map(([beat, p]) => [beat, p.last] as const),
    ramps: ordered.flatMap(([beat, p], i) =>
      i && Math.abs(p.first - ordered[i - 1][1].last) > 1e-8 ? [ordered[i - 1][0]] : [],
    ),
  };
}

interface ImportStats {
  count: number;
  work: number;
  clipped: number;
  chance: number;
  expression: number;
  groove: number;
  disabled: number;
}
function arrangementStart(clip: LiveNode) {
  const start = number(value(clip, 'CurrentStart') ?? clip.attrs.Time, 'arrangement start');
  if (
    clip.attrs.Time !== undefined &&
    Math.abs(number(clip.attrs.Time, 'clip position') - start) > 1e-7
  )
    throw Error(
      'The Live clip has conflicting arrangement positions. Consolidate the affected clip in Live before importing.',
    );
  return start;
}

function addClip(clip: LiveNode, part: MidiPart, clipFile: boolean, stats: ImportStats) {
  if (flag(value(clip, 'Disabled'), false)) {
    stats.disabled++;
    return 0;
  }
  const loop = path(clip, 'Loop');
  if (!loop) throw Error('The Live MIDI clip has no playback bounds.');
  const loopStart = number(value(loop, 'LoopStart'), 'loop start');
  const loopEnd = number(value(loop, 'LoopEnd'), 'loop end');
  const on = flag(value(loop, 'LoopOn'), false);
  const period = loopEnd - loopStart;
  if (on && period < 1 / 96000)
    throw Error('The Live loop is empty or too short to expand reliably.');
  let first = loopStart + (on ? number(value(loop, 'StartRelative'), 'start offset', 0) : 0);
  if (on && first >= loopEnd) first = loopStart + ((first - loopStart) % period);
  const start = clipFile ? 0 : arrangementStart(clip);
  const stop = clipFile
    ? on
      ? period + Math.max(0, loopStart - first)
      : number(value(loop, 'OutMarker'), 'clip end', loopEnd) - first
    : number(value(clip, 'CurrentEnd'), 'arrangement end');
  if (start < 0 || stop <= start || stop > MAX_BEATS)
    throw Error(
      'Choose Live MIDI clips inside the first 256 four-beat bars with a positive duration.',
    );
  const length = stop - start;
  const out = number(value(loop, 'OutMarker'), 'clip out marker', loopEnd);
  const firstLength = Math.min(length, Math.max(0, (on ? loopEnd : out) - first));
  const cycles = on ? Math.ceil(Math.max(0, length - firstLength - EPSILON) / period) : 0;
  if (cycles > MAX_STRIKES) throw Error('This Live clip repeats too many times.');
  if (
    path(clip, 'Notes', 'PerNoteEventStore', 'EventLists')?.children.length ||
    path(clip, 'Envelopes')?.children.length
  )
    stats.expression++;
  if (number(value(clip, 'GrooveSettings', 'GrooveId'), 'groove', -1) >= 0) stats.groove++;
  const notes = path(clip, 'Notes', 'KeyTracks');
  for (const lane of nodes(notes, 'KeyTrack')) {
    const pitch = number(value(lane, 'MidiKey'), 'note pitch');
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127)
      throw Error('Live MIDI pitches must be integers from 0 to 127.');
    for (const n of nodes(path(lane, 'Notes'), 'MidiNoteEvent')) {
      if (!flag(n.attrs.IsEnabled, true)) {
        stats.disabled++;
        continue;
      }
      const probability = number(n.attrs.Probability, 'note probability', 1);
      if (probability === 0) {
        stats.disabled++;
        continue;
      }
      if (probability !== 1 || number(n.attrs.VelocityDeviation, 'velocity deviation', 0) !== 0)
        stats.chance++;
      const time = number(n.attrs.Time, 'note start'),
        duration = number(n.attrs.Duration, 'note duration');
      const velocity = number(n.attrs.Velocity, 'note velocity');
      if (duration < 0 || velocity < 0 || velocity > 127 || probability < 0 || probability > 1)
        throw Error('Invalid Live note duration, probability or velocity.');
      if (duration <= EPSILON || velocity === 0) continue;
      const end = time + duration;
      function emit(
        sourceStart: number,
        span: number,
        destination: number,
        repeats: number,
        stride: number,
        chase: boolean,
      ) {
        if (
          time >= sourceStart + span - EPSILON ||
          end <= sourceStart + EPSILON ||
          (!chase && time < sourceStart - EPSILON)
        )
          return;
        for (let k = 0; k < repeats; k++) {
          if (++stats.work > 128000)
            throw Error(
              'The expanded Live loop exceeds the processing budget. Export a shorter excerpt.',
            );
          const base = destination + k * stride;
          const attack = base + Math.max(0, time - sourceStart);
          const release = Math.min(stop, base + span, base + end - sourceStart);
          if (release <= attack + EPSILON) continue;
          if (++stats.count > MAX_STRIKES)
            throw Error(
              'The expanded Live arrangement exceeds 32,000 notes. Export a shorter excerpt.',
            );
          if (time < sourceStart - EPSILON || end > sourceStart + span + EPSILON) stats.clipped++;
          const id = 'live-' + stats.count;
          const source = 'live-' + part.index;
          part.messages.push(
            { beat: attack, channel: 0, kind: 9, a: pitch, b: Math.max(1, Math.round(velocity)) },
            { beat: release, channel: 0, kind: 8, a: pitch, b: 0 },
          );
          part.identifiedNotes!.push(
            {
              beat: attack,
              event: { type: 'noteOn', note: pitch, velocity: velocity / 127, source, id },
            },
            { beat: release, event: { type: 'noteOff', note: pitch, source, id } },
          );
        }
      }
      emit(first, firstLength, start, 1, 0, true);
      if (cycles) emit(loopStart, period, start + firstLength, cycles, period, false);
    }
  }
  return stop;
}

export async function previewLiveSong(bytes: Uint8Array<ArrayBuffer>, clipFile: boolean) {
  const root = await readLiveXml(bytes);
  const creator = root.attrs.Creator ?? '';
  if (!/^Ableton Live (11|12)\./.test(creator))
    throw Error('This importer supports Live 11 and 12 Set and Clip documents.');
  const set = path(root, 'LiveSet'),
    tracks = path(set, 'Tracks');
  if (!tracks) throw Error('The Live document does not contain a supported track list.');
  const midiTracks = nodes(tracks, 'MidiTrack');
  const groups = new Map(nodes(tracks, 'GroupTrack').map((g) => [g.attrs.Id, g]));
  const active = (t: LiveNode) => flag(value(t, 'DeviceChain', 'Mixer', 'Speaker', 'Manual'), true);
  function audible(t: LiveNode) {
    const seen = new Set<string>();
    let track: LiveNode | undefined = t;
    while (track) {
      if (!active(track)) return false;
      const group = value(track, 'TrackGroupId');
      if (!group || group === '-1') break;
      if (seen.has(group)) throw Error('Invalid Live track group nesting.');
      seen.add(group);
      track = groups.get(group);
    }
    return true;
  }
  const master = path(set, 'MainTrack') ?? path(set, 'MasterTrack');
  const tempos = setting(master, 'Tempo', 'FloatEvent', 120);
  const meter = setting(master, 'TimeSignature', 'EnumEvent', 201).points.map(([beat, code]) => {
    if (!Number.isInteger(code) || code < 0 || code >= 99 * 7)
      throw Error('Unsupported Live time signature.');
    return { beat, numerator: (code % 99) + 1, denominator: 2 ** Math.floor(code / 99) };
  });
  const stats: ImportStats = {
    count: 0,
    work: 0,
    clipped: 0,
    chance: 0,
    expression: 0,
    groove: 0,
    disabled: 0,
  };
  const parts: MidiPart[] = [];
  let end = 0,
    clipCount = 0,
    ignoredSlots = 0,
    muted = 0;
  const audioSlots = nodes(tracks, 'AudioTrack').flatMap((t) => slotClips(t, 'AudioClip'));
  if (clipFile && audioSlots.length)
    throw Error('This Live Clip contains audio. Import its source WAV into Studio instead.');
  if (clipFile && midiTracks.reduce((n, t) => n + slotClips(t, 'MidiClip').length, 0) !== 1)
    throw Error('A supported .alc must contain exactly one MIDI clip in a clip slot.');
  for (const [index, t] of midiTracks.entries()) {
    const slots = slotClips(t, 'MidiClip');
    const clips = clipFile ? slots : arrangementClips(t, 'MidiClip');
    if (!clipFile) ignoredSlots += slots.length;
    if (!clips.length) continue;
    if (!clipFile && !audible(t)) {
      muted++;
      continue;
    }
    const name =
      (clipFile ? value(clips[0], 'Name') : undefined) ||
      value(t, 'Name', 'UserName') ||
      value(t, 'Name', 'EffectiveName') ||
      'Live MIDI ' + (index + 1);
    const drumKit = !!path(t, 'DeviceChain', 'DeviceChain', 'Devices', 'DrumGroupDevice');
    const part: MidiPart = { index, name, drumKit, messages: [], identifiedNotes: [] };
    let previousEnd = -Infinity;
    const ordered = clipFile
      ? clips
      : clips.slice().sort((a, b) => arrangementStart(a) - arrangementStart(b));
    for (const clip of ordered) {
      if (!clipFile && !flag(value(clip, 'Disabled'), false)) {
        if (arrangementStart(clip) < previousEnd - 1e-7)
          throw Error(
            'Two enabled clips overlap on one Live arrangement lane. Consolidate that section in Live before importing.',
          );
        previousEnd = number(value(clip, 'CurrentEnd'), 'arrangement end');
      }
      end = Math.max(end, addClip(clip, part, clipFile, stats));
      clipCount++;
    }
    if (!part.messages.length) continue;
    part.messages.sort((a, b) => a.beat - b.beat || a.kind - b.kind);
    part.identifiedNotes!.sort(
      (a, b) =>
        a.beat - b.beat || Number(a.event.type === 'noteOn') - Number(b.event.type === 'noteOn'),
    );
    parts.push(part);
  }
  if (!parts.length) {
    if (ignoredSlots)
      throw Error(
        'This Live Set has Session clips and no playable MIDI arrangement. Record them into Arrangement View or save an individual MIDI clip as .alc.',
      );
    throw Error(
      'This Live file contains no enabled MIDI notes on an audible arrangement track or standalone MIDI clip.',
    );
  }
  const locators = (clipFile ? [] : nodes(path(set, 'Locators', 'Locators'), 'Locator')).flatMap(
    (node) => {
      const beat = number(value(node, 'Time'), 'locator position');
      const name = value(node, 'Name')?.trim().slice(0, 80);
      return name && beat >= 0 && beat <= end ? [{ beat, name }] : [];
    },
  );
  const movingTempo = tempos.ramps.some((beat) => beat < end);
  const song: ReturnType<typeof readMidi> = {
    parts,
    ppq: 960,
    tempos: tempos.points.filter(([beat]) => beat <= end).map(([beat, bpm]) => ({ beat, bpm })),
    meters: meter.filter((m) => m.beat <= end),
    varyingMeter: meter.some((m) => m.numerator !== 4 || m.denominator !== 4),
    beats: end,
    loopEnd: null,
    locators: locators.slice(0, 512),
    locatorOverflow: locators.length > 512,
  };
  const preview = previewParsedSong(song, creator);
  // The SMF reader uses integer ticks. Native Live events above retain the original floating-point beats.
  delete preview.conductor.sourcePpq;
  preview.warnings.unshift(
    creator +
      ' · ' +
      (clipFile
        ? 'One MIDI clip pass from its launch marker.'
        : clipCount + ' arrangement clips inspected.'),
    'Choose Studio sounds for the imported tracks. Live devices, audio, alternate takes, mixer routing and device automation are omitted.',
  );
  if (ignoredSlots || muted)
    preview.warnings.push(
      'Excluded ' + ignoredSlots + ' Session clips and ' + muted + ' muted MIDI tracks.',
    );
  if (stats.disabled)
    preview.warnings.push(
      'Skipped ' + stats.disabled + ' disabled clips, notes or zero-probability strikes.',
    );
  if (stats.clipped)
    preview.warnings.push(
      'Notes crossing a clip edge are trimmed to its playable window. Sounding notes at the opening edge are retriggered.',
    );
  if (parts.some((p) => p.drumKit))
    preview.warnings.push(
      'Live Drum Racks use the Studio GM kit. To retain note gates and choose a pitched instrument, select Synth under Edit sound.',
    );
  if (stats.chance)
    preview.warnings.push(
      'Notes with chance or velocity variation use the written velocity on each pass.',
    );
  if (stats.expression || stats.groove)
    preview.warnings.push(
      'Clip envelopes, per-note expression and applied Live grooves use the underlying written notes.',
    );
  if (movingTempo) {
    preview.sourceTempoError =
      'This Live Set automates tempo. Choose the project tempo to keep its original beat positions.';
    preview.conductor.tempo = [];
    preview.warnings.push(preview.sourceTempoError);
  }
  return preview;
}
