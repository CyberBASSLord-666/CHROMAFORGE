import { takeAuditionRange, type AuditionStatus } from './takeAudition';
import { TempoRampField } from '../ui/TempoRampField';
import { ChannelStrip } from '../studio/ChannelStrip';
import { ProcessTakePanel } from './ProcessTakePanel';
import { SaveTakeSelection } from './SaveTakeSelection';
import { ClipEnvelopeEditor } from './ClipEnvelopeEditor';
import { MultiClipEditor } from './MultiClipEditor';
import { TrackOrganizer } from '../ui/TrackOrganizer';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Layers3, Redo2, Undo2 } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import { TimelineLanes } from './TimelineLanes';
import { LinkedCompPanel } from './LinkedCompPanel';
import {
  compLinkedRange,
  groupForTrack,
  removeLinkedSection,
  resolvePass,
  splitLinked,
} from './linkedComp';
import {
  addTimelineTrack,
  changeComp,
  changeTempoPoint,
  changeWarpMarker,
  moveTimelineTake,
  removeTimelineTake,
  removeTimelineTrack,
  setTimelineLength,
  setTimelineTrack,
  sourceAtBeat,
  splitSection,
  takeEnd,
  tempoAtBeat,
  TIMELINE_LIMITS,
  type CompSection,
  type TimelineState,
  type TimelineTake,
  type TimelineTrack,
} from './model';
import './timeline-editor.css';

interface Props {
  timeline: TimelineState;
  onChange: (next: TimelineState) => void;
  selectedTrackId: string | null;
  onSelectTrack: (id: string | null) => void;
  cursorBeat: number;
  onSeek: (beat: number) => void;
  onAudition: (take: TimelineTake, beat: number) => void;
  onStopAudition: () => void;
  auditionStatus: AuditionStatus;
  playing: boolean;
  notify: (s: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}
type Learn = 'timeline-comped' | 'timeline-warped' | 'timeline-tempo-edited' | 'timeline-devices-edited';
type Edit = (fn: () => TimelineState, message: string, action?: Learn) => TimelineState | undefined;
const display = (v: number) => Number(v.toFixed(6));
function value(s: string, label: string) {
  const v = Number(s);
  if (!s.trim() || !Number.isFinite(v)) throw Error('Enter ' + label + '.');
  return v;
}
function num(data: FormData, key: string) {
  return value(String(data.get(key) ?? ''), key);
}
function submit(fn: (data: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    fn(new FormData(e.currentTarget));
  };
}
function Amount({
  label,
  name = label,
  initial,
  min,
  max,
  step = 'any',
}: {
  label: string;
  name?: string;
  initial: number;
  min?: number;
  max?: number;
  step?: number | 'any';
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type="number"
        step={step}
        min={min}
        max={max}
        defaultValue={initial}
        required
      />
    </label>
  );
}

function TempoEditor({ s, cursor, edit }: { s: TimelineState; cursor: number; edit: Edit }) {
  const [which, choose] = useState<number | 'new'>(0);
  const idx = typeof which === 'number' && s.tempo[which] ? which : null;
  const point = idx === null ? null : s.tempo[idx];
  const doEdit = (data: FormData) => {
    const next = edit(
      () =>
        changeTempoPoint(s, idx, { beat: num(data, 'Tempo beat'), bpm: num(data, 'Tempo BPM'), ...(data.get('rampTo') ? {rampTo: Number(data.get('rampTo'))} : {}) }),
      idx === null ? 'Tempo point added.' : 'Tempo point updated.',
      'timeline-tempo-edited',
    );
    if (next) choose(next.tempo.findIndex((p) => p.beat === num(data, 'Tempo beat')));
  };
  return (
    <details className="tl-details">
      <summary>
        Tempo map{' '}
        <small>
          {s.tempo.length} {s.tempo.length === 1 ? 'point' : 'points'}
        </small>
      </summary>
      <p>
        Add a later tempo point, then set the opening point’s ramp end BPM for a gradual change. Warp markers follow the beat grid.
      </p>
      <label>
        Tempo point
        <select
          aria-label="Tempo point"
          value={idx ?? 'new'}
          onChange={(e) => choose(e.target.value === 'new' ? 'new' : +e.target.value)}
        >
          {s.tempo.map((p, i) => (
            <option key={p.beat} value={i}>
              Beat {display(p.beat)} · {p.bpm}{p.rampTo !== undefined && ' to ' + p.rampTo} BPM
            </option>
          ))}
          <option value="new">New tempo point</option>
        </select>
      </label>
      <form
        className="tl-form"
        key={String(idx) + '/' + JSON.stringify(point)}
        onSubmit={submit(doEdit)}
      >
        <Amount
          label="Tempo beat"
          initial={point?.beat ?? Math.min(s.lengthBeats, cursor || 4)}
          min={0}
          max={s.lengthBeats}
        />
        <Amount
          label="Tempo BPM"
          initial={point?.bpm ?? tempoAtBeat(cursor, s.tempo)}
          min={20}
          max={400}
        />
        <TempoRampField initial={point?.rampTo} min={20} max={400} />
        <button type="submit">{idx === null ? 'Add tempo point' : 'Apply tempo point'}</button>
        {idx !== null && (
          <button type="button" onClick={() => choose('new')}>
            New tempo point
          </button>
        )}
        <button
          type="button"
          disabled={!idx}
          onClick={() => {
            if (
              edit(
                () => changeTempoPoint(s, idx, null),
                'Tempo point removed.',
                'timeline-tempo-edited',
              )
            )
              choose(0);
          }}
        >
          Remove tempo point
        </button>
      </form>
    </details>
  );
}

function WarpEditor({
  s,
  track,
  take,
  cursor,
  edit,
}: {
  s: TimelineState;
  track: TimelineTrack;
  take: TimelineTake;
  cursor: number;
  edit: Edit;
}) {
  const [which, choose] = useState<number | 'new'>('new');
  const idx = typeof which === 'number' && take.warp[which] ? which : null,
    point = idx === null ? null : take.warp[idx];
  const end = take.warp[take.warp.length - 1].beat;
  let pos = cursor - take.startBeat;
  if (pos <= 0 || pos >= end || take.warp.some((w) => Math.abs(w.beat - pos) < 0.0000001)) {
    let largest = 0;
    for (let i = 1; i < take.warp.length; i++) {
      const width = take.warp[i].beat - take.warp[i - 1].beat;
      if (width > largest) {
        largest = width;
        pos = (take.warp[i - 1].beat + take.warp[i].beat) / 2;
      }
    }
  }
  const asset = s.assets.find((a) => a.id === take.assetId)!;
  return (
    <details className="tl-details">
      <summary>
        Warp markers <small>{take.warp.length} anchors</small>
      </summary>
      <p>
        Pin a source time to a beat within this take. The first marker stays at beat zero. Moving
        the last marker changes the lane length.
      </p>
      <label>
        Warp marker
        <select
          aria-label="Warp marker"
          value={idx ?? 'new'}
          onChange={(e) => choose(e.target.value === 'new' ? 'new' : +e.target.value)}
        >
          {take.warp.map((p, i) => (
            <option key={i} value={i}>
              Beat {display(p.beat)} · {display(p.second)} s
            </option>
          ))}
          <option value="new">New warp marker</option>
        </select>
      </label>
      <form
        key={String(idx) + '/' + point?.beat + '/' + point?.second}
        className="tl-form"
        onSubmit={submit((d) => {
          const beat = num(d, 'Take-relative beat'),
            second = num(d, 'Source seconds');
          const next = edit(
            () => changeWarpMarker(s, track.id, take.id, idx, { beat, second }),
            idx === null ? 'Warp marker added.' : 'Warp marker updated.',
            'timeline-warped',
          );
          if (next) {
            const updated = next.tracks
              .find((t) => t.id === track.id)!
              .takes.find((t) => t.id === take.id)!;
            choose(updated.warp.findIndex((w) => w.beat === beat));
          }
        })}
      >
        <Amount
          label="Take-relative beat"
          initial={point?.beat ?? display(pos)}
          min={0}
          max={TIMELINE_LIMITS.lengthBeats - take.startBeat}
        />
        <Amount
          label="Source seconds"
          initial={point?.second ?? display(sourceAtBeat(take, take.startBeat + pos))}
          min={0}
          max={asset.duration}
        />
        <button type="submit">{idx === null ? 'Add warp marker' : 'Apply warp marker'}</button>
        {idx !== null && (
          <button type="button" onClick={() => choose('new')}>
            New warp marker
          </button>
        )}
        <button
          type="button"
          disabled={idx === null || idx === 0 || idx === take.warp.length - 1}
          onClick={() => {
            if (
              edit(
                () => changeWarpMarker(s, track.id, take.id, idx, null),
                'Warp marker removed.',
                'timeline-warped',
              )
            )
              choose('new');
          }}
        >
          Remove warp marker
        </button>
      </form>
    </details>
  );
}

export function TimelineEditor({
  timeline: s,
  onChange,
  selectedTrackId,
  onSelectTrack,
  cursorBeat,
  onSeek,
  onAudition, onStopAudition, auditionStatus,
  playing,
  notify,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: Props) {
  const track = s.tracks.find((t) => t.id === selectedTrackId) ?? s.tracks[0];
  const group = groupForTrack(s, track?.id);
  const [takeId, setTake] = useState(''),
    [sectionId, setSection] = useState('');
  const take = track?.takes.find((k) => k.id === takeId) ?? track?.takes.at(-1);
  const section =
    track?.sections.find((c) => c.id === sectionId) ??
    track?.sections.find((c) => c.takeId === take?.id);
  const sectionTake = track?.takes.find((t) => t.id === section?.takeId);
  const [range, setRange] = useState<{ trackId: string; start: string; end: string } | null>(null);
  const rangeStart =
    range?.trackId === track?.id && range
      ? range.start
      : String(section?.startBeat ?? take?.startBeat ?? 0);
  const rangeEnd =
    range?.trackId === track?.id && range
      ? range.end
      : String(section?.endBeat ?? (take ? takeEnd(take) : 1));
  const edit: Edit = (fn, message, action) => {
    try {
      const next = fn();
      if (next === s) return next;
      onChange(next);
      if (action) reportLearnAction(action);
      notify(message);
      return next;
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const selectTrack = (t: TimelineTrack) => {
    if (t.id !== track?.id) {
      const linked = group?.trackIds.includes(t.id);
      const partner =
        linked && group && take && track
          ? resolvePass(s, group, track.id, take.id).members.find((row) => row.track.id === t.id)
              ?.take
          : undefined;
      setRange(linked ? { trackId: t.id, start: rangeStart, end: rangeEnd } : null);
      setSection(
        linked
          ? (t.sections.find(
              (c) => c.startBeat === section?.startBeat && c.endBeat === section.endBeat,
            )?.id ?? '')
          : '',
      );
      setTake(partner?.id ?? '');
    }
    onSelectTrack(t.id);
  };
  const source = take && s.assets.find(asset => asset.id === take.assetId);
  let auditionFrom: ReturnType<typeof takeAuditionRange> | undefined;
  if (source && take && cursorBeat >= take.startBeat && cursorBeat < takeEnd(take)) {
    try { auditionFrom = takeAuditionRange(take, source, cursorBeat); }
    catch { /* A rounded end frame is already past the last audible sample. */ }
  }
  const selectTake = (t: TimelineTrack, k: TimelineTake) => {
    selectTrack(t);
    setTake(k.id);
  };
  const selectSection = (t: TimelineTrack, c: CompSection) => {
    selectTrack(t);
    setSection(c.id);
    setTake(c.takeId);
    setRange({ trackId: t.id, start: String(c.startBeat), end: String(c.endBeat) });
  };
  const commitRange = (replace: boolean) => {
    if (!track || !take) return;
    const next = edit(
      () => {
        const a = value(rangeStart, 'a range start'),
          b = value(rangeEnd, 'a range end');
        return group
          ? compLinkedRange(s, group, track.id, take.id, a, b, replace ? section : undefined)
          : changeComp(s, track.id, take.id, a, b, replace ? section?.id : undefined);
      },
      group
        ? 'Linked comp updated on ' + group.trackIds.length + ' tracks.'
        : replace
          ? 'Comp section updated.'
          : 'Passage added to the comp.',
      'timeline-comped',
    );
    const updated = next?.tracks.find((t) => t.id === track.id),
      c = updated?.sections.find(
        (c) =>
          c.takeId === take.id &&
          c.startBeat === Number(rangeStart) &&
          c.endBeat === Number(rangeEnd),
      );
    if (updated && c) selectSection(updated, c);
  };
  const shortcuts = (e: KeyboardEvent<HTMLElement>) => {
    if (
      !(e.metaKey || e.ctrlKey) ||
      !(e.target instanceof Element) ||
      e.target.closest('input,textarea,select')
    )
      return;
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (canRedo) onRedo();
      } else if (canUndo) onUndo();
    } else if (e.key.toLowerCase() === 'y' && canRedo) {
      e.preventDefault();
      onRedo();
    }
  };
  return (
    <section className="rack tl-editor" aria-label="Timeline editor" onKeyDown={shortcuts}>
      <header>
        <div>
          <Layers3 size={20} />
          <h3>Tracks &amp; takes</h3>
        </div>
        <div>
          <button
            type="button"
            title="Undo timeline edit"
            aria-label="Undo timeline edit"
            disabled={!canUndo}
            onClick={onUndo}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            title="Redo timeline edit"
            aria-label="Redo timeline edit"
            disabled={!canRedo}
            onClick={onRedo}
          >
            <Redo2 size={15} />
          </button>
          <button
            type="button"
            disabled={s.tracks.length >= TIMELINE_LIMITS.tracks}
            onClick={() => {
              const next = edit(() => addTimelineTrack(s), 'Audio track added.');
              if (next) selectTrack(next.tracks[next.tracks.length - 1]);
            }}
          >
            Add audio track
          </button>
        </div>
      </header>
      <div className="tl-main">
        <label>
          Timeline track
          <select
            aria-label="Timeline track"
            disabled={!track}
            value={track?.id ?? ''}
            onChange={(e) => selectTrack(s.tracks.find((t) => t.id === e.target.value)!)}
          >
            {!track && <option value="">No tracks yet</option>}
            {s.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <form
          className="tl-inline"
          key={playing ? 'moving' : cursorBeat}
          onSubmit={submit((d) => onSeek(num(d, 'Cursor beat')))}
        >
          <Amount label="Cursor beat" initial={display(cursorBeat)} min={0} max={s.lengthBeats} />
          <button type="submit">Seek</button>
        </form>
      </div>
      <TrackOrganizer tracks={s.tracks} apply={(tracks) => onChange({ ...s, tracks })} />
      <MultiClipEditor timeline={s} playing={playing} commit={onChange} />
      {take && source && <div className="tl-take-audition" role="region" aria-label="Audition selected take">
        <button type="button" disabled={auditionStatus.state === 'idle' && !auditionFrom}
          onClick={() => auditionStatus.state === 'idle' ? onAudition(take, cursorBeat) : onStopAudition()}>
          {auditionStatus.state === 'idle' ? 'Audition take from cursor' : 'Stop take preview'}
        </button>
        <small>Hear up to 3 seconds of the source at its recorded speed, even on a muted track. Play timeline follows the edited comp.</small>
        <p role="status">{auditionStatus.error || (auditionStatus.range
          ? (auditionStatus.state === 'loading' ? 'Loading ' : 'Playing ') + auditionStatus.source + ' · source ' +
            display(auditionStatus.range.sourceSecond) + ' s · +' + display(auditionStatus.range.takeSecond) + ' s into take'
          : auditionFrom
            ? source.name + ' · source ' + display(auditionFrom.sourceSecond) + ' s · +' +
              display(auditionFrom.takeSecond) + ' s into take'
            : 'Place the cursor inside ' + take.name + ' to audition its source.')}</p>
      </div>}
      <TimelineLanes
        timeline={s}
        trackId={track?.id}
        takeId={take?.id}
        section={section}
        selection={
          range && range.trackId === track?.id && range.start && range.end
            ? { startBeat: Number(range.start), endBeat: Number(range.end) }
            : undefined
        }
        linkedTrackIds={group?.trackIds}
        cursor={cursorBeat}
        playing={playing}
        onTrack={selectTrack}
        onTake={selectTake}
        onAudition={onAudition}
        onStopAudition={onStopAudition}
        onSection={selectSection}
        onSeek={onSeek}
        onRange={(tr, k, a, b) => {
          selectTake(tr, k);
          setRange({ trackId: tr.id, start: String(a), end: String(b) });
        }}
      />
      {track && <LinkedCompPanel state={s} track={track} take={take} commit={edit} />}
      {track && take && (
        <div className="tl-comp">
          <h4>
            Comp selection{' '}
            {group && (
              <small>
                {' '}
                · {group.name} · {group.trackIds.length} linked tracks
              </small>
            )}
          </h4>
          <div className="tl-controls">
            <label>
              Take lane
              <select
                aria-label="Take lane"
                value={take.id}
                onChange={(e) =>
                  selectTake(track, track.takes.find((k) => k.id === e.target.value)!)
                }
              >
                {track.takes.map((k, i) => (
                  <option key={k.id} value={k.id}>
                    {i + 1} · {k.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Comp section
              <select
                aria-label="Comp section"
                value={section?.id ?? ''}
                disabled={!track.sections.length}
                onChange={(e) =>
                  selectSection(track, track.sections.find((c) => c.id === e.target.value)!)
                }
              >
                {!section && <option value="">Choose section</option>}
                {track.sections.map((c, i) => (
                  <option value={c.id} key={c.id}>
                    {i + 1} · {display(c.startBeat)}–{display(c.endBeat)} ·{' '}
                    {track.takes.find((k) => k.id === c.takeId)?.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Range start beat
              <input
                type="number"
                step="any"
                value={rangeStart}
                onChange={(e) =>
                  setRange({ trackId: track.id, start: e.target.value, end: rangeEnd })
                }
              />
            </label>
            <label>
              Range end beat
              <input
                type="number"
                step="any"
                value={rangeEnd}
                onChange={(e) =>
                  setRange({ trackId: track.id, start: rangeStart, end: e.target.value })
                }
              />
            </label>
          </div>
          <ProcessTakePanel timeline={s} trackId={track.id} take={take} firstBeat={rangeStart}
            lastBeat={rangeEnd} onChange={onChange} notify={notify} />
          <div className="tl-actions">
            <button type="button" className="tl-pick" onClick={() => commitRange(false)}>
              Use take in range
            </button>
            <SaveTakeSelection
              asset={s.assets.find((a) => a.id === take.assetId)!}
              take={take}
              startBeat={rangeStart}
              endBeat={rangeEnd}
              notify={notify}
            />
            <button type="button" disabled={!section} onClick={() => commitRange(true)}>
              Apply section
            </button>
            <button
              type="button"
              disabled={
                !section || cursorBeat <= section.startBeat || cursorBeat >= section.endBeat
              }
              onClick={() =>
                section &&
                edit(
                  () =>
                    group
                      ? splitLinked(s, group, cursorBeat)
                      : setTimelineTrack(s, splitSection(track, section.id, cursorBeat)),
                  group ? 'Linked sections split at the cursor.' : 'Comp section split.',
                  'timeline-comped',
                )
              }
            >
              Split at cursor
            </button>
            <button
              type="button"
              disabled={!section}
              onClick={() => {
                if (section)
                  edit(
                    () =>
                      group
                        ? removeLinkedSection(s, group, section)
                        : setTimelineTrack(s, {
                            ...track,
                            sections: track.sections.filter((c) => c.id !== section.id),
                          }),
                    'Section removed. The source take is available.',
                    'timeline-comped',
                  );
              }}
            >
              Remove section
            </button>
          </div>
          <p className="tl-hint">
            Drag on a take or enter session beats above. Save selection copies the source audio at its
            recorded speed, before clip fades, gain, pan and effects. The original take stays in your project.
          </p>
          {section && sectionTake && (['volume', 'pan'] as const).map(parameter => <ClipEnvelopeEditor
            key={section.id + '/' + parameter}
            parameter={parameter}
            section={section}
            playing={playing}
            take={sectionTake}
            duration={s.assets.find((a) => a.id === sectionTake.assetId)!.duration}
            commit={(update, message) => !!edit(() => {
              const envelope = update();
              return setTimelineTrack(s, { ...track, sections: track.sections.map((c) =>
                c.id === section.id ? { ...c, ...envelope } : c) });
            }, message)}
          />)}
          <WarpEditor
            key={take.id}
            s={s}
            track={track}
            take={take}
            cursor={cursorBeat}
            edit={edit}
          />
        </div>
      )}
      <TempoEditor s={s} cursor={cursorBeat} edit={edit} />
      <details className="tl-details">
        <summary>Session &amp; track settings</summary>
        <form
          className="tl-form"
          key={s.lengthBeats}
          onSubmit={submit((d) =>
            edit(
              () => setTimelineLength(s, num(d, 'Session length in beats')),
              'Session length updated.',
            ),
          )}
        >
          <Amount
            label="Session length in beats"
            initial={s.lengthBeats}
            min={1}
            max={TIMELINE_LIMITS.lengthBeats}
          />
          <button>Set length</button>
        </form>
        {track && (
          <>
            <form
              className="tl-form"
              key={[track.id, track.name, track.gain, track.pan, track.panLaw].join('/')}
              onSubmit={submit((d) =>
                edit(
                  () =>
                    setTimelineTrack(s, {
                      ...track,
                      name: String(d.get('name') ?? '').trim(),
                      gain: num(d, 'Track gain'),
                      pan: num(d, 'Track pan'),
                      panLaw:
                        d.get('panLaw') === 'constant-power-balance'
                          ? 'constant-power-balance'
                          : undefined,
                    }),
                  'Track settings updated.',
                ),
              )}
            >
              <label>
                Track name
                <input name="name" required maxLength={160} defaultValue={track.name} />
              </label>
              <Amount label="Track gain" initial={track.gain} min={0} max={2} />
              <Amount label="Track pan" initial={track.pan} min={-1} max={1} />
              <label>
                Track pan law
                <select
                  name="panLaw"
                  defaultValue={track.panLaw ?? 'stereo-pan'}
                  aria-describedby="tl-pan-law-help"
                >
                  <option value="stereo-pan">Stereo pan</option>
                  <option value="constant-power-balance">Constant-power balance</option>
                </select>
              </label>
              <button>Apply track settings</button>
            </form>
            <p id="tl-pan-law-help">
              Stereo pan folds both stereo channels to one side at the extremes. Constant-power
              balance keeps the channels separate, with unity gain at center and a 3 dB boost on
              the hard-panned side. Mono takes feed both sides of the balance control.
            </p>
            <ChannelStrip name={track.name} value={track.devices} sampleRate={44100}
              change={devices => edit(() => setTimelineTrack(s, { ...track, devices }),
                'Audio track devices updated.', 'timeline-devices-edited')} />
            <p>Clip envelopes and pan feed the channel devices; Track gain follows them.
              Playback, the linked Studio mix and Timeline WAV exports use these same devices.
              Extend Session length to leave room for delay and reverb tails.</p>
            <div className="tl-actions">
              <button
                type="button"
                aria-pressed={track.mute}
                onClick={() =>
                  edit(
                    () => setTimelineTrack(s, { ...track, mute: !track.mute }),
                    track.mute ? 'Track unmuted.' : 'Track muted.',
                  )
                }
              >
                Mute track
              </button>
              <button
                type="button"
                aria-pressed={track.solo}
                onClick={() =>
                  edit(
                    () => setTimelineTrack(s, { ...track, solo: !track.solo }),
                    track.solo ? 'Track solo off.' : 'Track solo on.',
                  )
                }
              >
                Solo track
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = edit(
                    () => removeTimelineTrack(s, track.id),
                    'Track removed. Undo restores it.',
                  );
                  if (next) onSelectTrack(next.tracks[0]?.id ?? null);
                }}
              >
                Remove audio track
              </button>
            </div>
            {take && (
              <form
                className="tl-form"
                key={take.id + '/' + take.startBeat}
                onSubmit={submit((d) =>
                  edit(
                    () => moveTimelineTake(s, track.id, take.id, num(d, 'Take start beat')),
                    'Take and its comp sections moved.',
                  ),
                )}
              >
                <Amount
                  label="Take start beat"
                  initial={take.startBeat}
                  min={0}
                  max={TIMELINE_LIMITS.lengthBeats}
                />
                <button>Move take</button>
                <button
                  type="button"
                  onClick={() =>
                    edit(
                      () => removeTimelineTake(s, track.id, take.id),
                      'Take removed. Undo restores it.',
                    )
                  }
                >
                  Remove take lane
                </button>
              </form>
            )}
          </>
        )}
      </details>
    </section>
  );
}
