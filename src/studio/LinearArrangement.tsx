import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AudioLines, ListMusic, Play } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import { emptyPhrase, type Phrase } from '../loop/phrase';
import { newId, type Patch } from '../model/types';
import { importAudioTake } from '../timeline/importTake';
import { groupForTrack, removeLinkedSection, splitLinked } from '../timeline/linkedComp';
import {
  beatToSeconds,
  secondsToBeat,
  addTimelineTake,
  addTimelineTrack,
  setTimelineTrack,
  splitSection,
  type TimelineState,
} from '../timeline/model';
import { linkedTimelineSeconds } from '../timeline/dsp';
import { ArrangementRuler, type DisplayLane, type RegionKey } from './ArrangementRuler';
import { joinMidiRange } from './consolidateMidi';
import { ConsolidateRange, type ConsolidateAction } from './ConsolidateRangePanel';
import { FreezeTrack } from './FreezeTrack';
import { LocatorBar } from './LocatorBar';
import { RegionNotes } from './RegionNotes';
import { audioOnSongGrid, placeAudioSection, songOnAudioGrid } from './arrangeAudio';
import { arrangementEndBeat, CONDUCTOR_LIMITS, studioSecondsToBeat } from './conductor';
import { copyStudioSongTime, editStudioSongTime, pasteStudioSongTime } from './songTime';
import { copyTimelineSongTime, editTimelineSongTime, pasteTimelineSongTime } from '../timeline/songTime';
import type { SongTimeEdit } from './songTimeEdit';
import { songEditPoints, editsBeside } from './editPoints';
import { linearRegionLength, regionsForTrack, setTrackRegions } from './linearRegions';
import { newTrack, parseStudio, SCENE_LIMIT, TRACK_LIMIT, type StudioState } from './model';
import type { StudioPlayback } from './playback';
import './linear-arrangement.css';

import { PassageExchange } from './PassageExchange';
import type { SongClipboard } from './portablePassage';
export type { SongClipboard } from './portablePassage';

export interface ArrangementAudioProps {
  exportPrintTrack?: string;
  onExportPrintOpened?: () => void;
  songClipboard: SongClipboard | null;
  onSongClipboardChange: (value: SongClipboard) => void;
  timeline: TimelineState;
  onTimelineChange: (next: TimelineState) => void;
  onTimelineUndo?: () => void | 'song';
  onTimelineRedo?: () => void | 'song';
  onSongTimeChange: (
    previous: { studio: StudioState; timeline: TimelineState },
    next: { studio: StudioState; timeline: TimelineState },
  ) => void;
  onSongTimeUndo?: () => void | 'song';
  onSongTimeRedo?: () => void | 'song';
  songTimeLock?: string;
  songHistoryHint?: string;
  onFreezeBusyChange?: (busy: boolean) => void;
  onConsolidateRange?: ConsolidateAction;
  onConsolidateBusyChange?: (busy: boolean) => void;
}
interface Props extends ArrangementAudioProps {
  studio: StudioState;
  patch: Patch;
  phrase: Phrase;
  player: StudioPlayback;
  onChange: (next: StudioState) => void;
  startAudio: () => Promise<void>;
  onEditSource: (trackId: string, sceneId: string) => void;
}
const round = (n: number) => Number(n.toFixed(6));
const keyOf = (s: RegionKey) => JSON.stringify([s.lane, s.id]);

function RegionPicker({
  lanes,
  selected,
  onChange,
}: {
  lanes: DisplayLane[];
  selected: RegionKey;
  onChange: (v: RegionKey) => void;
}) {
  const options = useMemo(
    () =>
      lanes.flatMap((l) =>
        l.regions.map((r) => ({
          key: keyOf({ lane: l.id, id: r.id }),
          name: l.name + ' · ' + r.name + ' · beat ' + round(r.start),
        })),
      ),
    [lanes],
  );
  const value = keyOf(selected),
    idx = options.findIndex((o) => o.key === value);
  const [browse, setBrowse] = useState<{ selection: string; page: number } | null>(null);
  const size = 128,
    pages = Math.ceil(options.length / size);
  const page = Math.max(
    0,
    Math.min(pages - 1, browse?.selection === value ? browse.page : Math.floor(idx / size)),
  );
  const entries = options.slice(page * size, (page + 1) * size),
    visible = entries.some((o) => o.key === value);
  return (
    <div className="arr-fields">
      <label>
        Selected song region
        <select
          aria-label="Selected song region"
          value={visible ? value : ''}
          onChange={(e) => {
            if (!e.target.value) return;
            const [lane, id] = JSON.parse(e.target.value);
            onChange({ lane, id });
            setBrowse(null);
          }}
        >
          {!visible && <option value="">Choose a region</option>}
          {entries.map((o) => (
            <option key={o.key} value={o.key}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {pages > 1 && (
        <>
          <button
            type="button"
            disabled={!page}
            onClick={() => setBrowse({ selection: value, page: page - 1 })}
          >
            Previous regions
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button
            type="button"
            disabled={page + 1 >= pages}
            onClick={() => setBrowse({ selection: value, page: page + 1 })}
          >
            Next regions
          </button>
        </>
      )}
    </div>
  );
}

export function LinearArrangement({
  studio,
  timeline,
  patch,
  phrase,
  player,
  onChange,
  onTimelineChange,
  onTimelineUndo,
  onTimelineRedo,
  songClipboard,
  onSongClipboardChange,
  onSongTimeChange,
  onSongTimeUndo,
  onSongTimeRedo,
  songTimeLock,
  songHistoryHint,
  exportPrintTrack,
  onExportPrintOpened,
  onFreezeBusyChange,
  onConsolidateRange,
  onConsolidateBusyChange,
  startAudio,
  onEditSource,
}: Props) {
  const [chosen, setChosen] = useState<RegionKey | null>(null),
    [source, setSource] = useState('new');
  const [cursor, setCursor] = useState(0),
    [snap, setSnap] = useState(1),
    [message, setMessage] = useState('');
  const [rangeStart, setRangeStart] = useState('0'), [rangeEnd, setRangeEnd] = useState('4');
  const [clipboardFeedback, setClipboardFeedback] = useState('');
  useEffect(() => {
    if (!songClipboard) setClipboardFeedback('');
  }, [songClipboard]);
  const [loading, setLoading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const playTask = useRef<symbol | null>(null);
  const operation = useRef(0),
    latest = useRef({ studio, timeline, bpm: phrase.bpm });
  latest.current = { studio, timeline, bpm: phrase.bpm };
  useEffect(
    () => () => {
      operation.current++;
      if (playTask.current) {
        playTask.current = null;
        player.stop();
      }
    },
    [player],
  );
  const file = useRef<HTMLInputElement>(null);
  const options = useMemo(
    () =>
      studio.tracks.flatMap((t) =>
        studio.scenes.flatMap((sc) =>
          t.clips[sc.id]
            ? [{ value: JSON.stringify([t.id, sc.id]), name: t.name + ' / ' + sc.name }]
            : [],
        ),
      ),
    [studio],
  );
  const lanes = useMemo<DisplayLane[]>(
    () => [
      ...studio.tracks.map((t) => ({
        id: 'studio/' + t.id,
        name: t.name,
        kind: t.kind,
        mute: t.mute,
        regions: regionsForTrack(studio, t).map((r) => ({
          id: r.id,
          start: r.startBeat,
          length: r.lengthBeats,
          offset: r.offsetBeats,
          name: studio.scenes.find((sc) => sc.id === r.sceneId)?.name ?? 'Source',
          clip: t.clips[r.sceneId],
        })),
      })),
      ...timeline.tracks.map((t) => ({
        id: 'audio/' + t.id,
        name: t.name,
        kind: 'audio' as const,
        mute: t.mute,
        regions: t.sections.map((c) => {
          const start = audioOnSongGrid(studio, timeline, phrase.bpm, c.startBeat),
            take = t.takes.find((k) => k.id === c.takeId);
          return {
            id: c.id,
            name: take?.name ?? 'Take',
            start,
            length: audioOnSongGrid(studio, timeline, phrase.bpm, c.endBeat) - start,
            take,
          };
        }),
      })),
    ],
    [studio, timeline, phrase.bpm],
  );
  const editPoints = useMemo(() => songEditPoints(lanes, studio.locators), [lanes, studio.locators]);
  const neighbor = editsBeside(editPoints, cursor);
  function visitEdit(direction: 'previous' | 'next') {
    const point = neighbor[direction];
    if (!point) return;
    seek(point.beat);
    const others = point.count > 1 ? ' · ' + point.count + ' edits here' : '';
    setMessage('Beat ' + point.beat + ' · ' + point.label + others + '.');
  }
  const fallback = lanes.find((l) => l.regions.length);
  const chosenLane = lanes.find(
    (l) => l.id === chosen?.lane && l.regions.some((r) => r.id === chosen.id),
  );
  const lane = chosenLane ?? fallback,
    region = chosenLane
      ? chosenLane.regions.find((r) => r.id === chosen!.id)
      : fallback?.regions[0];
  const selected = lane && region ? { lane: lane.id, id: region.id } : null;
  const audioTrack = timeline.tracks.find((t) => 'audio/' + t.id === lane?.id);
  const track = studio.tracks.find((t) => 'studio/' + t.id === lane?.id);
  const editor = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!exportPrintTrack) return;
    const target = lanes.find((item) => item.id === 'studio/' + exportPrintTrack);
    if (target?.regions.length && track?.id !== exportPrintTrack) {
      setChosen({ lane: target.id, id: target.regions[0].id });
      return;
    }
    const panel = editor.current?.querySelector<HTMLDetailsElement>('details.track-native-insert');
    if (target?.regions.length && panel) {
      panel.open = true;
      panel.querySelector('summary')?.focus();
    }
    onExportPrintOpened?.();
  }, [exportPrintTrack, lanes, track?.id, onExportPrintOpened]);
  const position = track && regionsForTrack(studio, track).find((r) => r.id === region?.id);
  const clip = track && position && track.clips[position.sceneId];
  const availableSource =
    options.some((o) => o.value === source) ||
    source === 'new' ||
    (source === 'phrase' && phrase.layers.length)
      ? source
      : 'new';
  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : String(e));
  const stop = () => {
    playTask.current = null;
    setPreparing(false);
    player.stop();
    player.rangeAudition.stop();
  };
  const songEnd = Math.max(
    arrangementEndBeat(studio),
    studioSecondsToBeat(studio, linkedTimelineSeconds(timeline), phrase.bpm),
  );
  const selectionEnd = Math.max(
    songEnd,
    studioSecondsToBeat(
      studio,
      linkedTimelineSeconds(timeline, true),
      phrase.bpm,
    ),
  );
  const startBeat = rangeStart.trim() ? Number(rangeStart) : NaN;
  const endBeat = rangeEnd.trim() ? Number(rangeEnd) : NaN;
  const rangeValid =
    Number.isFinite(startBeat) &&
    Number.isFinite(endBeat) &&
    startBeat >= 0 &&
    endBeat > startBeat &&
    endBeat <= CONDUCTOR_LIMITS.beat;
  const selection = rangeValid ? { start: startBeat, end: endBeat } : undefined;
  const timeLock =
    songTimeLock ??
    (loading || preparing
      ? 'Finish loading the current audio first.'
      : undefined);
  const fitsSong = rangeValid && endBeat <= selectionEnd + 1e-7;
  function selectRange(start: number, end: number) {
    setRangeStart(String(round(Math.min(start, end))));
    setRangeEnd(String(round(Math.max(start, end))));
  }
  const clipboardLength = songClipboard ? songClipboard.studio.end - songClipboard.studio.start : 0;
  const pasteFits = !!songClipboard && cursor <= selectionEnd + 1e-7 &&
    cursor + clipboardLength <= CONDUCTOR_LIMITS.beat + 1e-7;
  function changeSongTime(kind: SongTimeEdit['kind'], start: number, end: number) {
    const nextStudio = editStudioSongTime(studio, kind, start, end);
    const nextTimeline = editTimelineSongTime(timeline, studio, nextStudio, { kind, start, end }, phrase.bpm);
    stop();
    onSongTimeChange({ studio, timeline }, { studio: nextStudio, timeline: nextTimeline });
  }
  function editTime(kind: SongTimeEdit['kind']) {
    if (timeLock || !selection || startBeat > selectionEnd + 1e-7 || (kind !== 'insert' && !fitsSong))
      return;
    try {
      changeSongTime(kind, startBeat, endBeat);
      const words = { insert: 'Inserted silence', delete: 'Deleted time', duplicate: 'Duplicated time' };
      setMessage(words[kind] + ' across the song · ' + round(endBeat - startBeat) +
        ' beats at beat ' + round(kind === 'duplicate' ? endBeat : startBeat) + '.');
      reportLearnAction(kind === 'insert' ? 'song-time-inserted' :
        kind === 'delete' ? 'song-time-deleted' : 'song-time-duplicated');
    } catch (e) {
      fail(e);
    }
  }
  function copyTime(cut: boolean) {
    if (timeLock || !fitsSong) return;
    try {
      const captured: SongClipboard = {
        studio: copyStudioSongTime(studio, startBeat, endBeat, phrase.bpm),
        timeline: copyTimelineSongTime(timeline, studio, startBeat, endBeat, phrase.bpm),
      };
      if (cut) {
        changeSongTime('delete', startBeat, endBeat);
        seek(startBeat);
      }
      onSongClipboardChange(captured);
      setClipboardFeedback((cut ? 'Cut ' : 'Copied ') + round(endBeat - startBeat) +
        ' beats from all tracks. Choose a song cursor beat, then paste.');
      reportLearnAction(cut ? 'song-time-cut' : 'song-time-copied');
    } catch (e) {
      setClipboardFeedback(e instanceof Error ? e.message : String(e));
    }
  }
  function pasteTime() {
    if (timeLock || !pasteFits || !songClipboard) return;
    try {
      const nextStudio = pasteStudioSongTime(studio, songClipboard.studio, cursor, phrase.bpm, songClipboard.portable);
      const nextTimeline = pasteTimelineSongTime(timeline, studio, songClipboard.timeline, cursor, phrase.bpm, songClipboard.portable);
      stop();
      onSongTimeChange({ studio, timeline }, { studio: nextStudio, timeline: nextTimeline });
      selectRange(cursor, cursor + clipboardLength);
      seek(cursor + clipboardLength);
      setClipboardFeedback('Pasted ' + round(clipboardLength) + ' beats at beat ' + round(cursor) +
        '. The song cursor is at the end of the pasted passage.');
      reportLearnAction('song-time-pasted');
    } catch (e) {
      setClipboardFeedback(e instanceof Error ? e.message : String(e));
    }
  }
  function seek(v: number) {
    if (Number.isFinite(v) && v >= 0) setCursor(round(v));
  }
  function commitStudio(next: StudioState) {
    stop();
    onChange(next);
  }
  function commitAudio(next: TimelineState) {
    stop();
    onTimelineChange(next);
  }
  function placeSource() {
    try {
      let song = studio,
        t,
        sc;
      if (availableSource === 'new' || availableSource === 'phrase') {
        if (studio.tracks.length >= TRACK_LIMIT)
          throw Error(
            'The Studio track limit is ' + TRACK_LIMIT + '. Select an existing clip source.',
          );
        const p: Phrase =
          availableSource === 'new'
            ? { ...emptyPhrase(), bars: 1, bpm: phrase.bpm }
            : structuredClone(phrase);
        const title = 'MIDI ' + (studio.tracks.filter((x) => x.kind === 'synth').length + 1);
        t = newTrack('synth', title, patch);
        sc = studio.scenes[0].id;
        t.clips[sc] = { kind: 'synth', phrase: p };
        t.regions = [];
        song = { ...studio, tracks: [...studio.tracks, t] };
      } else {
        const [trackId, sceneId] = JSON.parse(availableSource) as [string, string];
        t = studio.tracks.find((t) => t.id === trackId);
        sc = sceneId;
        if (!t?.clips[sc]) throw Error('The selected clip source changed.');
      }
      const item = {
        id: newId(),
        sceneId: sc,
        startBeat: cursor,
        lengthBeats: linearRegionLength(song, t, sc),
      };
      const next = setTrackRegions(song, t.id, [...regionsForTrack(song, t), item]);
      commitStudio(song === studio ? next : parseStudio(next));
      reportLearnAction('song-region-placed');
      setChosen({ lane: 'studio/' + t.id, id: item.id });
      setMessage(
        availableSource === 'new'
          ? 'MIDI clip placed. Open Source notes and add your first note.'
          : 'Clip placed at song beat ' + cursor + '.',
      );
    } catch (e) {
      fail(e);
    }
  }
  async function importFile(input: File) {
    if (loading) return;
    const token = ++operation.current,
      at = cursor,
      initial = latest.current;
    setLoading(true);
    setMessage('Reading ' + input.name + '…');
    try {
      const asset = await importAudioTake(input);
      if (operation.current !== token) return;
      const now = latest.current;
      if (
        now.studio !== initial.studio ||
        now.timeline !== initial.timeline ||
        now.bpm !== initial.bpm
      )
        throw Error(
          'The song changed during import. Choose the file again to place it on the current ruler.',
        );
      const track = addTimelineTrack(
        now.timeline,
        input.name.replace(/\.[^.]+$/, '').slice(0, 160) || 'Audio',
      );
      const id = track.tracks.at(-1)!.id;
      const next = addTimelineTake(
        track,
        id,
        asset,
        songOnAudioGrid(now.studio, now.timeline, now.bpm, at),
      );
      commitAudio(next);
      reportLearnAction('song-audio-placed');
      setChosen({ lane: 'audio/' + id, id: next.tracks.at(-1)!.sections[0].id });
      setMessage(input.name + ' placed at song beat ' + at + '.');
    } catch (e) {
      if (operation.current === token) fail(e);
    } finally {
      if (operation.current === token) setLoading(false);
    }
  }
  function edit(key: RegionKey, start: number, length: number, offset: number, duplicate = false) {
    try {
      if (key.lane.startsWith('audio/')) {
        const t = timeline.tracks.find((t) => 'audio/' + t.id === key.lane),
          c = t?.sections.find((c) => c.id === key.id);
        if (!t || !c) return;
        const startBeat = songOnAudioGrid(studio, timeline, phrase.bpm, start);
        const oldLength =
          audioOnSongGrid(studio, timeline, phrase.bpm, c.endBeat) -
          audioOnSongGrid(studio, timeline, phrase.bpm, c.startBeat);
        // A move retains the take's duration in seconds, even across song tempo changes.
        const endBeat =
          Math.abs(oldLength - length) < 1e-7
            ? secondsToBeat(
                beatToSeconds(startBeat, timeline.tempo) +
                  beatToSeconds(c.endBeat, timeline.tempo) -
                  beatToSeconds(c.startBeat, timeline.tempo),
                timeline.tempo,
              )
            : songOnAudioGrid(studio, timeline, phrase.bpm, start + length);
        const result = placeAudioSection(timeline, t.id, c, startBeat, endBeat, duplicate);
        commitAudio(result.timeline);
        setChosen({ lane: key.lane, id: result.id });
      } else {
        const t = studio.tracks.find((t) => 'studio/' + t.id === key.lane);
        if (!t) return;
        const all = regionsForTrack(studio, t),
          r = all.find((r) => r.id === key.id);
        if (!r) return;
        const updated = {
          ...r,
          id: duplicate ? newId() : r.id,
          startBeat: start,
          lengthBeats: length,
          offsetBeats: offset,
        };
        commitStudio(
          setTrackRegions(studio, t.id, [
            ...all.filter((x) => duplicate || x.id !== r.id),
            updated,
          ]),
        );
        setChosen({ lane: key.lane, id: updated.id });
      }
      setMessage(
        (duplicate ? 'Copy placed' : 'Region updated') + ' at song beat ' + round(start) + '.',
      );
    } catch (e) {
      fail(e);
    }
  }
  function makeIndependent() {
    if (!track || !position || !clip) return;
    try {
      const original = studio.scenes.find((s) => s.id === position.sceneId)!;
      const scene =
        studio.scenes.length < SCENE_LIMIT
          ? {
              id: newId(),
              name: original.name.slice(0, 78) + ' variation ' + (studio.scenes.length + 1),
              bars: original.bars,
            }
          : studio.scenes.find((s) => !track.clips[s.id] && s.bars === original.bars);
      if (!scene)
        throw Error(
          'All source slots are in use. Free a scene slot of the same length to make an independent copy.',
        );
      const source = structuredClone(clip);
      if (source.kind === 'synth') delete source.continuity;
      const scenes = studio.scenes.some((s) => s.id === scene.id)
        ? studio.scenes
        : [...studio.scenes, scene];
      const all = regionsForTrack(studio, track).map((r) =>
        r.id === position.id ? { ...r, sceneId: scene.id } : r,
      );
      const changed = {
        ...studio,
        scenes,
        tracks: studio.tracks.map((t) =>
          t === track ? { ...t, clips: { ...t.clips, [scene.id]: source } } : t,
        ),
      };
      commitStudio(parseStudio(setTrackRegions(changed, track.id, all)));
      setMessage('Independent source created. Source edits now apply to this region alone.');
    } catch (e) {
      fail(e);
    }
  }
  function splitOrRemove(remove: boolean) {
    if (!selected || !region) return;
    try {
      if (track && position) {
        const all = regionsForTrack(studio, track);
        const keep = all.filter((r) => r.id !== position.id);
        if (!remove) {
          const first = cursor - position.startBeat,
            period = linearRegionLength(studio, track, position.sceneId);
          keep.push(
            { ...position, lengthBeats: first },
            {
              ...position,
              id: newId(),
              startBeat: cursor,
              lengthBeats: position.lengthBeats - first,
              offsetBeats: ((position.offsetBeats ?? 0) + first) % period,
            },
          );
        }
        commitStudio(setTrackRegions(studio, track.id, keep));
      } else if (audioTrack) {
        const c = audioTrack.sections.find((c) => c.id === region.id)!;
        const group = groupForTrack(timeline, audioTrack.id),
          b = songOnAudioGrid(studio, timeline, phrase.bpm, cursor);
        if (group)
          commitAudio(
            remove ? removeLinkedSection(timeline, group, c) : splitLinked(timeline, group, b),
          );
        else
          commitAudio(
            setTimelineTrack(
              timeline,
              remove
                ? { ...audioTrack, sections: audioTrack.sections.filter((x) => x.id !== c.id) }
                : splitSection(audioTrack, c.id, b),
            ),
          );
      }
      setMessage(
        remove
          ? 'Region removed. The source is still available.'
          : 'Region split at song beat ' + cursor + '.',
      );
    } catch (e) {
      fail(e);
    }
  }
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected || !region) return;
    const data = new FormData(e.currentTarget);
    const field = (key: string, original: number) => {
      const v = Number(data.get(key));
      return v === round(original) ? original : v;
    };
    edit(
      selected,
      field('start', region.start),
      field('length', region.length),
      field('offset', region.offset ?? 0),
    );
  }
  return (
    <section ref={editor} className="arr-editor" aria-label="Song clip editor">
      <header>
        <div>
          <ListMusic size={20} />
          <h3>Song clip editor</h3>
        </div>
        <span>MIDI &amp; audio</span>
      </header>
      <div className="arr-fields arr-insert">
        <label>
          Clip source
          <select value={availableSource} onChange={(e) => setSource(e.target.value)}>
            <option value="new">New blank MIDI clip</option>
            {phrase.layers.length > 0 && (
              <option value="phrase">Current performance phrase</option>
            )}
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={placeSource}>
          Place clip at cursor
        </button>
        <input
          ref={file}
          type="file"
          className="arr-file"
          aria-label="Audio file for arrangement"
          accept="audio/*,.wav,.flac,.aif,.aiff"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
        <button disabled={loading} type="button" onClick={() => file.current?.click()}>
          <AudioLines size={15} />
          {loading ? 'Reading audio…' : 'Import audio at cursor'}
        </button>
      </div>
      <div className="arr-fields">
        <label>
          Song cursor beat
          <input
            type="number"
            min={0}
            max={65536}
            step="any"
            key={cursor}
            defaultValue={cursor}
            onBlur={(e) => {
              if (e.target.value !== '' && e.target.validity.valid) seek(Number(e.target.value));
              else e.target.value = String(cursor);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        <button type="button" disabled={!neighbor.previous} onClick={() => visitEdit('previous')}
          title="Jump to the previous region edge or locator">Previous edit</button>
        <button type="button" disabled={!neighbor.next} onClick={() => visitEdit('next')}
          title="Jump to the next region edge or locator">Next edit</button>
        <label>
          Placement grid
          <select value={snap} onChange={(e) => setSnap(+e.target.value)}>
            <option value="0">Free</option>
            <option value="0.25">¼ beat</option>
            <option value="0.5">½ beat</option>
            <option value="1">1 beat</option>
            <option value="4">4 beats</option>
          </select>
        </label>
        <button
          disabled={cursor >= songEnd || loading || preparing}
          type="button"
          onClick={async () => {
            if (playTask.current) return;
            const task = Symbol();
            playTask.current = task;
            setPreparing(true);
            try {
              await startAudio();
              if (task !== playTask.current) return;
              await player.playFromBeat(cursor);
              if (task === playTask.current && player.getSnapshot().mode === 'arrangement')
                reportLearnAction('song-cursor-played');
            } catch (error) {
              if (task === playTask.current) fail(error);
            } finally {
              if (task === playTask.current) {
                playTask.current = null;
                setPreparing(false);
              }
            }
          }}
        >
          <Play size={14} />
          {preparing ? 'Preparing mix…' : 'Play from cursor'}
        </button>
        {preparing && (
          <button type="button" onClick={stop}>
            Cancel playback start
          </button>
        )}
      </div>
      <section className="arr-time" aria-label="Song time">
        <h4>Song time</h4>
        <p id="song-range-help">
          Drag across the beat ruler or enter a range. Edits move every track
          together. Beat 0 is the start.
        </p>
        <div className="arr-fields">
          <label>
            Song range start beat
            <input
              type="number"
              min={0}
              max={CONDUCTOR_LIMITS.beat}
              step="any"
              value={rangeStart}
              aria-describedby="song-range-help"
              onChange={(event) => setRangeStart(event.target.value)}
            />
          </label>
          <label>
            Song range end beat
            <input
              type="number"
              min={0}
              max={CONDUCTOR_LIMITS.beat}
              step="any"
              value={rangeEnd}
              aria-describedby="song-range-help"
              onChange={(event) => setRangeEnd(event.target.value)}
            />
          </label>
          <span className="arr-time-length">
            {rangeValid
              ? round(endBeat - startBeat) + ' beats selected'
              : 'Enter an end beat after the start beat.'}
          </span>
        </div>
        <div className="arr-actions">
          <button
            type="button"
            disabled={
              !!timeLock || !rangeValid || startBeat > selectionEnd + 1e-7
            }
            title="Open a gap of the selected length at the start beat"
            onClick={() => editTime('insert')}
          >
            Insert silence
          </button>
          <button
            type="button"
            disabled={!!timeLock || !fitsSong}
            title="Remove this range and bring the following music forward"
            onClick={() => editTime('delete')}
          >
            Delete time
          </button>
          <button
            type="button"
            disabled={!!timeLock || !fitsSong}
            title="Insert a copy immediately after the selected range"
            onClick={() => editTime('duplicate')}
          >
            Duplicate time
          </button>
        </div>
        <div className="arr-time-clipboard" role="group" aria-label="Song clipboard">
          <p id="song-clipboard-help">
            {songClipboard
              ? <>Clipboard holds {round(clipboardLength)} beats from beat {round(songClipboard.studio.start)} to {round(songClipboard.studio.end)}. Paste inserts them at the song cursor, currently beat {round(cursor)}.</>
              : 'Copy or cut a range across all tracks. Tap the ruler or change Song cursor beat to choose where to paste.'}
          </p>
          <div className="arr-actions">
            <button type="button" disabled={!!timeLock || !fitsSong}
              title="Keep the selected time in this song’s clipboard" onClick={() => copyTime(false)}>
              Copy time
            </button>
            <button type="button" disabled={!!timeLock || !fitsSong}
              title="Keep the selected time and close its gap on all tracks" onClick={() => copyTime(true)}>
              Cut time
            </button>
            <button type="button" disabled={!!timeLock || !pasteFits}
              aria-describedby="song-clipboard-help" title="Insert the clipboard at the song cursor"
              onClick={pasteTime}>
              Paste time at cursor
            </button>
          </div>
          <PassageExchange disabled={!!timeLock} clipboard={songClipboard} opened={(loaded) => {
            onSongClipboardChange(loaded);
            setClipboardFeedback('Imported passage ready to paste on its own tracks.');
          }} />
          {clipboardFeedback && <p role="status">{clipboardFeedback}</p>}
          {songClipboard && cursor > selectionEnd + 1e-7 &&
            <p>Place the song cursor at or before beat {round(selectionEnd)} to paste.</p>}
          {songClipboard && cursor <= selectionEnd + 1e-7 && !pasteFits &&
            <p>This paste would exceed the song’s beat limit.</p>}
        </div>
        <div className="arr-actions">
          <button
            type="button"
            disabled={!!timeLock || !onSongTimeUndo}
            onClick={() => {
              if (onSongTimeUndo?.() === 'song') setMessage('Song time edit undone across all tracks.');
            }}
          >
            Undo song time edit
          </button>
          <button
            type="button"
            disabled={!!timeLock || !onSongTimeRedo}
            onClick={() => {
              if (onSongTimeRedo?.() === 'song') setMessage('Song time edit restored across all tracks.');
            }}
          >
            Redo song time edit
          </button>
        </div>
        {songHistoryHint && <p>{songHistoryHint}</p>}
        {onConsolidateRange && (
          <ConsolidateRange range={fitsSong ? selection : undefined} lanes={lanes}
            timeline={timeline} lock={timeLock} consolidate={onConsolidateRange}
            joinMidi={(range, ids) => {
              const result = joinMidiRange(studio, phrase.bpm, range, ids);
              commitStudio(result.next);
              const first = result.targets[0];
              setChosen({lane: 'studio/' + first.trackId, id: first.regionId});
              return 'Joined ' + result.targets.length + (result.targets.length === 1 ? ' instrument track' : ' instrument tracks') +
                ' into “' + result.scene.name + '”. Open Source notes to edit. Undo Studio edit restores the original placements.';
            }}
            onBusyChange={onConsolidateBusyChange} />
        )}
        {timeLock ? (
          <p>{timeLock}</p>
        ) : (
          rangeValid &&
          !fitsSong && (
            <p>
              The song ends at beat {round(selectionEnd)}. Select existing song
              time to copy, cut, delete or duplicate it.
            </p>
          )
        )}
      </section>
      <ArrangementRuler
        lanes={lanes}
        studio={studio}
        bpm={phrase.bpm}
        timeline={timeline}
        player={player}
        cursor={cursor}
        timeRange={selection}
        onTimeRange={selectRange}
        onClipboard={(command) => {
          if (command === 'paste') pasteTime();
          else copyTime(command === 'cut');
        }}
        onVisitEdit={visitEdit}
        onCursor={seek}
        selected={selected}
        onSelect={setChosen}
        snap={snap}
        onMove={(key, start) => {
          const r = lanes.find((l) => l.id === key.lane)?.regions.find((r) => r.id === key.id);
          if (r) edit(key, start, r.length, r.offset ?? 0);
        }}
      />
      <LocatorBar studio={studio} cursor={cursor} seek={seek} onChange={commitStudio} fail={fail} />
      {region && selected && (
        <div className="arr-inspector">
          <RegionPicker lanes={lanes} selected={selected} onChange={setChosen} />
          <form
            className="arr-fields"
            key={[keyOf(selected), region.start, region.length, region.offset].join('/')}
            onSubmit={apply}
          >
            <label>
              Region start beat
              <input
                type="number"
                required
                min={0}
                step="any"
                name="start"
                defaultValue={round(region.start)}
              />
            </label>
            <label>
              Region length
              <input
                type="number"
                required
                min={0.00001}
                step="any"
                name="length"
                defaultValue={round(region.length)}
              />
            </label>
            {track && (
              <label>
                Source offset
                <input
                  type="number"
                  required
                  min={0}
                  step="any"
                  name="offset"
                  defaultValue={round(region.offset ?? 0)}
                />
              </label>
            )}
            <button type="submit">Apply region edit</button>
          </form>
          <div className="arr-actions">
            <button
              type="button"
              onClick={() =>
                edit(
                  selected,
                  region.start + region.length,
                  region.length,
                  region.offset ?? 0,
                  true,
                )
              }
            >
              Duplicate after region
            </button>
            <button
              type="button"
              disabled={cursor <= region.start || cursor >= region.start + region.length}
              onClick={() => splitOrRemove(false)}
            >
              Split region at cursor
            </button>
            <button type="button" onClick={() => splitOrRemove(true)}>
              Remove region
            </button>
            {track && position && (
              <button type="button" onClick={makeIndependent}>
                Make source independent
              </button>
            )}
            {track && position && (
              <button type="button" onClick={() => onEditSource(track.id, position.sceneId)}>
                Open source in Session
              </button>
            )}
          </div>
          {clip?.kind === 'synth' && track && position && (
            <RegionNotes
              key={track.id + '/' + position.sceneId}
              phrase={clip.phrase}
              fail={fail}
              commit={(p) => {
                commitStudio(
                  parseStudio({
                    ...studio,
                    tracks: studio.tracks.map((t) =>
                      t.id === track.id
                        ? {
                            ...t,
                            clips: { ...t.clips, [position.sceneId]: { ...clip, phrase: p } },
                          }
                        : t,
                    ),
                  }),
                );
                reportLearnAction('song-source-notes');
                setMessage('Source notes updated.');
              }}
            />
          )}
          {track?.regions && (
            <button
              type="button"
              onClick={() => {
                const replacement = { ...track };
                delete replacement.regions;
                commitStudio({
                  ...studio,
                  tracks: studio.tracks.map((t) =>
                    t === track ? replacement : t,
                  ),
                });
                setMessage('This lane follows the scene arrangement again.');
              }}
            >
              Follow scene chain again
            </button>
          )}
        </div>
      )}
      {track && (
        <FreezeTrack
          studio={studio}
          track={track}
          player={player}
          bpm={phrase.bpm}
          onChange={commitStudio}
          onBusyChange={onFreezeBusyChange}
          fail={fail}
        />
      )}
      {(timeline.tracks.length > 0 || onTimelineRedo) && (
        <div className="arr-actions">
          <button
            disabled={!onTimelineUndo}
            onClick={() => {
              stop();
              const scope = onTimelineUndo?.();
              setMessage(scope === 'song' ? 'Song time edit undone across all tracks.' : 'Audio edit undone.');
            }}
          >
            Undo audio edit
          </button>
          <button
            disabled={!onTimelineRedo}
            onClick={() => {
              stop();
              const scope = onTimelineRedo?.();
              setMessage(scope === 'song' ? 'Song time edit restored across all tracks.' : 'Audio edit restored.');
            }}
          >
            Redo audio edit
          </button>
        </div>
      )}
      {message && (
        <p className="arr-message" role="status">
          {message}
        </p>
      )}
      <details>
        <summary>Walk through your first arrangement</summary>
        <ol>
          <li>
            Choose New blank MIDI clip and press Place clip at cursor. Open Source notes, choose a
            pitch and press Add source note. You can also select a clip from a demo or your recorded
            phrase.
          </li>
          <li>
            Set Song cursor beat to 0 and import a WAV. The audio waveform and MIDI notes share a
            ruler. Beat 0 is the first downbeat.
          </li>
          <li>
            Drag a region to move it, or select it and enter its start and length. Duplicate after
            region makes a second copy. Source edits change all copies. Choose Make source
            independent to edit one copy alone. Editing placement gives that lane its own
            arrangement.
          </li>
          <li>
            Press Play from cursor. To download the full mix, open Export song below, choose Stereo
            mix · WAV, then Render WAV. Save a project bundle to carry the source audio to another
            browser.
          </li>
        </ol>
      </details>
    </section>
  );
}
