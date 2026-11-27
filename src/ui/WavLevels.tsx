import { useLayoutEffect, useRef, useState } from 'react';
import type { MasterLevels } from '../audio/masterLevels';
import './wav-levels.css';

type Analysis =
  | { status: 'idle' }
  | { status: 'running'; percent: number }
  | { status: 'done'; levels: MasterLevels }
  | { status: 'error'; message: string };

function formatLevel(value: number | null, units: string) {
  return value === null ? 'Silence' : value.toFixed(1) + ' ' + units;
}

export function WavLevels({ blob }: { blob: Blob }) {
  const [analysis, setAnalysis] = useState<Analysis>({ status: 'idle' });
  const workerRef = useRef<Worker | null>(null);
  useLayoutEffect(() => {
    setAnalysis({ status: 'idle' });
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [blob]);

  function stop() {
    workerRef.current?.terminate();
    workerRef.current = null;
  }
  function analyze() {
    stop();
    try {
      const worker = new Worker(new URL('../audio/masterLevels.worker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;
      setAnalysis({ status: 'running', percent: 0 });
      worker.onmessage = ({ data }) => {
        if (workerRef.current !== worker) return;
        if (data.result) {
          stop();
          setAnalysis({ status: 'done', levels: data.result });
        } else if (typeof data.error === 'string') {
          stop();
          setAnalysis({ status: 'error', message: data.error });
        } else {
          setAnalysis({ status: 'running', percent: data.percent });
        }
      };
      worker.onerror = () => {
        if (workerRef.current !== worker) return;
        stop();
        setAnalysis({
          status: 'error',
          message: 'Analysis stopped. You can retry or download the original WAV.',
        });
      };
      worker.postMessage(blob);
    } catch {
      stop();
      setAnalysis({ status: 'error', message: 'This browser could not start the audio analysis.' });
    }
  }
  const levels = analysis.status === 'done' ? analysis.levels : null;
  return (
    <section className="wav-levels" aria-label="Recording levels">
      {analysis.status === 'running' ? (
        <>
          <div className="wav-levels-actions">
            <progress aria-label="Analyzing recording levels" max={100} value={analysis.percent} />
            <button
              type="button"
              onClick={() => {
                stop();
                setAnalysis({ status: 'idle' });
              }}
            >
              Cancel analysis
            </button>
          </div>
        </>
      ) : levels ? (
        <>
          <dl aria-label="Measured file levels">
            <div>
              <dt>Integrated loudness</dt>
              <dd>
                {levels.integratedLufs === null
                  ? 'Unmeasurable'
                  : formatLevel(levels.integratedLufs, 'LUFS')}
              </dd>
            </div>
            <div>
              <dt>True peak · 4× estimate</dt>
              <dd>{formatLevel(levels.truePeakDbtp, 'dBTP')}</dd>
            </div>
            <div>
              <dt>Sample peak</dt>
              <dd>{formatLevel(levels.samplePeakDbfs, 'dBFS')}</dd>
            </div>
          </dl>
          <p>
            {levels.integratedLufs === null
              ? 'Integrated loudness needs at least 0.4 seconds of audio above the loudness gate.'
              : 'Loudness measures the whole recording. True peak estimates the highest level between samples.'}
          </p>
          {levels.truePeakDbtp !== null && levels.truePeakDbtp > 0 && (
            <p>
              Estimated peak exceeds 0 dBTP. Lower the master level before converting to a
              fixed-point delivery format.
            </p>
          )}
          <span className="wav-levels-announcement" role="status">
            Recording level analysis complete.
          </span>
        </>
      ) : (
        <>
          <button type="button" onClick={analyze}>
            Analyze recording levels
          </button>
          {analysis.status === 'error' && <p role="status">{analysis.message}</p>}
        </>
      )}
    </section>
  );
}
