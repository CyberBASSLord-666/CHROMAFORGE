import { useEffect, useRef, useState } from 'react';
import { Layers3 } from 'lucide-react';
import { DesktopDownload } from '../ui/DesktopDownload';
import { reportLearnAction } from '../learn/model';
import { importAlignedStems } from './stemImport';
import type { TimelineState } from './model';
import guideUrl from '../../docs/STEM-SEPARATION.md?url';

interface Props {
  timeline: TimelineState;
  beat: number;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onPlace: (next: TimelineState, trackId: string) => void;
}
export function AlignedStemsPanel(props: Props) {
  const [setupOpen, setSetupOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const job = useRef<AbortController | null>(null);
  const current = useRef(props);
  current.current = props;
  useEffect(() => () => { job.current?.abort(); }, [props.timeline]);
  async function load(files: File[]) {
    if (!files.length || job.current || current.current.disabled) return;
    const { timeline, beat, onBusy } = current.current;
    const task = new AbortController();
    job.current = task;
    onBusy(true);
    setProgress(0);
    try {
      const next = await importAlignedStems(files, timeline, beat, task.signal, (read, total, name) => {
        setMessage(name ? 'Reading ' + name : 'Saving aligned WAVs…');
        setProgress(read / Math.max(1, total));
      });
      if (current.current.timeline !== timeline || task.signal.aborted) return;
      current.current.onPlace(next, next.tracks[timeline.tracks.length].id);
      reportLearnAction('timeline-imported');
      setMessage(`Added ${files.length} tracks at beat ${beat.toFixed(2)}. Undo timeline edit removes the group.`);
    } catch (error) {
      setMessage(task.signal.aborted ? 'Import cancelled. Choose the WAVs to try again.' : (error as Error).message);
    } finally {
      job.current = null;
      setProgress(null);
      onBusy(false);
    }
  }
  return (
    <details className="rack linear-export media-inspector aligned-stems">
      <summary><Layers3 size={17} /> Import aligned WAV stems</summary>
      <p>Choose 2–8 WAV files exported over the same time range and at the same sample rate. Each gets its own track at the playhead, currently beat {props.beat.toFixed(2)}.</p>
      <label>Choose aligned WAV stems
        <input type="file" accept=".wav,audio/wav" multiple disabled={props.disabled || progress !== null}
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            void load(files);
          }} />
      </label>
      {progress !== null && <div>
        <progress value={progress} max={1} aria-label="Stem import progress" />
        <button onClick={() => job.current?.abort()}>Cancel stem import</button>
      </div>}
      <p role="status">{message}</p>
      <details onToggle={event => setSetupOpen(event.currentTarget.open)}><summary>Separate one recording on your computer</summary>
        <p>Download the desktop package and follow the setup guide to install the optional model. From the extracted folder, run <code>python native/separate_stems.py</code>. Choose a recording and an output folder, then import the four WAVs here. Listen to each track in solo. Instruments can bleed into another stem.</p>
        <p>{setupOpen && <DesktopDownload>Download desktop package</DesktopDownload>} · <a href={guideUrl} download="STEM-SEPARATION.md">Download stem separation guide</a></p>
      </details>
    </details>
  );
}
