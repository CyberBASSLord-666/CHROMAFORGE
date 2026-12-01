import { useEffect, useRef, useState } from 'react';
import { collectNotes } from '../editor/sequence';
import { reportLearnAction } from '../learn/model';
import { extractGroove, GROOVE_LIMIT, type Groove } from '../loop/groove';
import { newId } from '../model/types';
import { assignClipGroove, commitClipGroove, setSharedGrooveControls, withStudioGrooves } from './clipGroove';
import { drumHits } from './percussion';
import type { StudioState } from './model';
import './clip-launch.css';

/** Keep a slider gesture in local state and commit it once. Keyboard changes and
 * focus loss have the same single-edit behavior as releasing the pointer. */
function Amount({ label, value, maximum = 100, change }: {
  label: string; value: number; maximum?: number; change: (value: number) => void;
}) {
  const [draft, setDraft] = useState(value), committed = useRef(value);
  useEffect(() => { setDraft(value); committed.current = value; }, [value]);
  const finish = () => {
    if (draft !== committed.current) { committed.current = draft; change(draft); }
  };
  return <label>{label} · {Math.round(draft)}%
    <input type="range" aria-label={label} min={0} max={maximum} step={1} value={draft}
      onChange={event => setDraft(event.currentTarget.valueAsNumber)}
      onPointerUp={finish} onPointerCancel={finish} onKeyUp={finish} onBlur={finish}/>
  </label>;
}

export function StudioGroovePanel({ studio, pool, trackId, sceneId, disabled, change, notify }: {
  studio: StudioState; pool: Groove[]; trackId: string; sceneId: string; disabled: boolean;
  change: (state: StudioState) => void;
  notify: (message: string) => void;
}) {
  const track = studio.tracks.find(track => track.id === trackId)!, clip = track.clips[sceneId];
  const assignment = clip.groove, groove = pool.find(groove => groove.id === assignment?.id);
  const [name, setName] = useState(''), [division, setDivision] = useState<2 | 4>(2);
  const [seed, setSeed] = useState(String(groove?.randomTiming?.seed ?? 1));
  useEffect(() => setSeed(String(groove?.randomTiming?.seed ?? 1)), [groove]);
  if (clip.kind === 'sample') return null;
  const run = (operation: () => void) => {
    try { operation(); }
    catch (error) { notify(error instanceof Error ? error.message : String(error)); }
  };
  const setClip = (value: typeof clip) => change({ ...studio, tracks: studio.tracks.map(candidate => candidate.id === trackId
    ? { ...candidate, clips: { ...candidate.clips, [sceneId]: value } } : candidate) });
  const assign = (id: string) => run(() => {
    if (id) {
      change(assignClipGroove(studio, pool, trackId, sceneId, id));
      reportLearnAction('studio-groove-assigned');
    } else {
      const { groove: _groove, ...source } = clip;
      setClip(source);
    }
  });
  const addAndAssign = (groove: Groove) => {
    change(assignClipGroove(studio, [...pool, groove], trackId, sceneId, groove.id));
    reportLearnAction('studio-groove-assigned');
  };
  const controls = (key: 'timing' | 'velocity' | 'quantize', value: number) => run(() => {
    change(setSharedGrooveControls(studio, groove!.id, { [key]: value / 100 }));
    reportLearnAction('studio-groove-adjusted');
  });
  const random = (amount: number, seed: number) => run(() => {
    const { randomTiming: _random, ...source } = groove!;
    const updated = amount || seed !== 1 ? { ...source, randomTiming: { amount, seed } } : source;
    change(withStudioGrooves(studio, pool.map(item => item.id === source.id ? updated : item)));
    reportLearnAction('studio-groove-adjusted');
  });
  const assignedCount = groove ? studio.tracks.reduce((count, track) => count +
    Object.values(track.clips).filter(clip => clip.groove?.id === groove.id).length, 0) : 0;
  return <details className="clip-launch-settings studio-groove-settings">
    <summary>Clip groove</summary>
    <fieldset disabled={disabled}>
      <legend>{track.name} · {studio.scenes.find(scene => scene.id === sceneId)!.name}</legend>
      <label>Assigned groove<select value={assignment?.id ?? ''} onChange={event => assign(event.target.value)}>
        <option value="">None</option>
        {pool.map(groove => <option key={groove.id} value={groove.id}>{groove.name}</option>)}
      </select></label>
      <p>Grooves shape melodic and drum playback while preserving the source notes. Session changes take effect on the next scene downbeat or clip launch. Arrange playback stops when its groove pool changes.</p>
      {assignment && groove && <>
        <label className="clip-launch-switch"><input type="checkbox" checked={assignment.enabled !== false}
          onChange={event => {
            setClip({ ...clip, groove: { ...assignment, enabled: event.target.checked } });
            reportLearnAction('studio-groove-bypassed');
          }}/> Enable this clip’s groove</label>
        <p>Timing, velocity, quantization and randomness affect all {assignedCount} clips assigned to {groove.name}. Each clip has its own Enable switch.</p>
        <Amount label="Groove timing" value={assignment.timing * 100} change={value => controls('timing', value)}/>
        <Amount label="Groove velocity" value={assignment.velocity * 100} change={value => controls('velocity', value)}/>
        <Amount label="Groove quantization" value={assignment.quantize * 100} change={value => controls('quantize', value)}/>
        <Amount label="Groove randomness" value={groove.randomTiming?.amount ?? 0}
          change={value => random(value, groove.randomTiming?.seed ?? 1)}/>
        <label>Groove random seed<input type="number" min={0} max={65535} step={1} value={seed}
          onChange={event => setSeed(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={() => {
            const value = Number(seed);
            if (seed.trim() && Number.isInteger(value) && value >= 0 && value <= 65535) {
              if (value !== (groove.randomTiming?.seed ?? 1)) random(groove.randomTiming?.amount ?? 0, value);
            } else setSeed(String(groove.randomTiming?.seed ?? 1));
          }}/></label>
        <button type="button" onClick={() => run(() => {
          change(commitClipGroove(studio, trackId, sceneId));
          reportLearnAction('studio-groove-committed');
          notify('Groove written to this clip’s notes and its assignment removed. Undo restores both.');
        })}>Commit groove to this clip</button>
        <button type="button" onClick={() => run(() => {
          change(withStudioGrooves(studio, pool.filter(item => item.id !== groove.id)));
          notify('Removed ' + groove.name + ' from the project pool and cleared its clip assignments. Undo restores them.');
        })}>Remove assigned groove from pool</button>
      </>}
      <Amount label="Global groove amount" maximum={130} value={(studio.grooveAmount ?? 1) * 100}
        change={value => {
          change({ ...studio, grooveAmount: value / 100 });
          reportLearnAction('studio-groove-adjusted');
        }}/>
      <p>Global amount scales timing, quantization, velocity and randomness for every assigned clip. Zero gives the original notes. Commit writes the enabled result once, including expression and releases, and removes the assignment.</p>
      <div className="studio-field-row">
        <button type="button" disabled={pool.length >= GROOVE_LIMIT} onClick={() => run(() => addAndAssign({
          id: newId(), name: 'Eighth swing', division: 2, beats: 2,
          steps: [0, 1 / 3, 0, 1 / 3].map(offset => ({ offset, velocity: 1 })),
        }))}>Add swing groove</button>
        <label>New groove name<input value={name} maxLength={80} onChange={event => setName(event.target.value)}/></label>
        <label>Extraction grid<select value={division} onChange={event => setDivision(Number(event.target.value) as 2 | 4)}>
          <option value={2}>Eighths</option><option value={4}>Sixteenths</option>
        </select></label>
        <button type="button" disabled={!name.trim() || pool.length >= GROOVE_LIMIT} onClick={() => run(() => {
          const notes = clip.kind === 'synth'
            ? clip.phrase.layers.flatMap(layer => collectNotes(layer)).map(note => ({ start: note.start, velocity: note.velocity }))
            : drumHits(clip).map(hit => ({ start: hit.beat, velocity: hit.velocity / 127 }));
          addAndAssign(extractGroove(name, notes, division, 4));
          setName('');
        })}>Extract this clip into pool</button>
      </div>
      <p>The same project pool is available in the piano roll’s Groove pool, including extraction from audio and saved device grooves. Definitions keep their IDs when you edit them; assigned clips follow those edits. Continuous audio clips use their own warp editing.</p>
    </fieldset>
  </details>;
}
