import { useCallback, useEffect, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import { identifyPicture, PICTURE_RATES, type PictureReference } from './picture';
interface Props {
  reference?: PictureReference;
  change: (value?: PictureReference) => void;
  position: () => number;
  seconds: number;
  playing: boolean;
  locked: boolean;
  maxSeconds: number;
  seek: (seconds: number) => void;
}
function videoInfo(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = document.createElement('video');
    const finish = (error?: string) => {
      const seconds = probe.duration;
      clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      if (error || !Number.isFinite(seconds) || seconds <= 0)
        reject(Error(error || 'Cannot read video duration.'));
      else resolve(seconds);
    };
    const timer = setTimeout(
      () => finish('Video metadata timed out. Choose a browser-playable video.'),
      12000,
    );
    probe.onloadedmetadata = () => finish();
    probe.onerror = () => finish('Cannot decode this video. Try MP4/H.264 or WebM.');
    probe.preload = 'metadata';
    probe.src = url;
  });
}
export function PicturePanel(props: Props) {
  const now = useRef(props);
  now.current = props;
  const video = useRef<HTMLVideoElement>(null),
    generation = useRef(0);
  const [open, setOpen] = useState(false),
    [source, setSource] = useState<{ url: string; digest: string; duration: number }>();
  const [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  const [seekFrame, setSeekFrame] = useState('0');
  const match = !!source && source.digest === props.reference?.digest;
  const hashing = useRef<AbortController | null>(null);
  useEffect(() => () => hashing.current?.abort(), []);
  const fps = props.reference?.fps ?? 24;
  const frame = Math.max(0, Math.floor(props.seconds * fps + 0.00001));
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source.url);
    },
    [source],
  );
  useEffect(() => {
    if (!open) video.current?.pause();
  }, [open]);
  const sync = useCallback(() => {
    const el = video.current;
    if (!el || !Number.isFinite(el.duration)) return;
    const { position, playing } = now.current,
      t = Math.max(0, Math.min(position(), el.duration));
    if (!playing || t >= el.duration) {
      el.pause();
      if (Math.abs(el.currentTime - t) > 0.0001) el.currentTime = t;
    } else {
      if (Math.abs(t - el.currentTime) > 0.08) el.currentTime = t;
      if (el.paused)
        void el
          .play()
          .catch(() =>
            setStatus('Video playback was interrupted. Pause the timeline and press Play again.'),
          );
    }
  }, []);
  useEffect(() => {
    if (!open || !match) return;
    sync();
    if (!props.playing) return;
    let id = requestAnimationFrame(function tick() {
      sync();
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [open, match, props.seconds, props.playing, sync]);
  async function pick(file?: File) {
    if (!file) return;
    const stamp = ++generation.current,
      existing = props.reference;
    let url = '';
    setBusy(true);
    setStatus('Reading video…');
    try {
      hashing.current?.abort();
      const controller = new AbortController();
      hashing.current = controller;
      const digest = await identifyPicture(file, controller.signal, (fraction) => {
        if (stamp === generation.current)
          setStatus('Checking reference video · ' + Math.round(fraction * 100) + '%');
      });
      if (existing && (existing.digest !== digest || file.size !== existing.bytes))
        throw Error(
          'This file differs from the saved reference. Choose the original video, or remove the reference to replace it.',
        );
      url = URL.createObjectURL(file);
      const duration = await videoInfo(url);
      if (stamp !== generation.current || now.current.reference !== existing || now.current.locked)
        return;
      setSource({ url, digest, duration });
      url = '';
      if (!existing) props.change({ name: file.name.slice(0, 255), digest, bytes: file.size, fps });
      setStatus('Reference ready. Timeline audio controls playback.');
    } catch (e) {
      if (stamp === generation.current)
        setStatus(e instanceof Error ? e.message : 'Cannot open the video.');
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (stamp === generation.current) setBusy(false);
    }
  }
  const go = (n: number) => props.seek(Math.max(0, Math.min(n / fps, props.maxSeconds)));
  return (
    <details
      className="rack linear-export picture-reference"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Film size={17} /> Reference video
      </summary>
      {open && (
        <>
          <p>
            Score to a local movie. The picture starts at beat one. Its original sound is muted so
            you can hear your score.
          </p>
          {busy && (
            <button
              onClick={() => {
                generation.current++;
                hashing.current?.abort();
                setBusy(false);
                setStatus('Loading cancelled.');
              }}
            >
              Cancel video loading
            </button>
          )}
          {props.reference && (
            <p>
              <strong>{props.reference.name}</strong> ·{' '}
              {match ? 'Linked in this tab' : 'Choose the original video to relink it'}
            </p>
          )}
          <div>
            <label>
              {props.reference ? 'Relink original video' : 'Choose reference video'}
              <input
                disabled={busy || props.locked}
                type="file"
                accept="video/*,.mp4,.webm,.mov"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  void pick(f);
                }}
              />
            </label>
            {props.reference && (
              <>
                <label>
                  Reference frame rate
                  <select
                    disabled={props.locked}
                    value={fps}
                    onChange={(e) =>
                      props.change({ ...props.reference!, fps: Number(e.target.value) })
                    }
                  >
                    {PICTURE_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {Number(rate.toFixed(3))} fps
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={busy || props.locked}
                  onClick={() => {
                    setSource(undefined);
                    props.change();
                    setStatus('Reference removed. The original file is on your computer.');
                  }}
                >
                  Remove video reference
                </button>
              </>
            )}
          </div>
          {match && (
            <video
              ref={video}
              src={source!.url}
              muted
              playsInline
              preload="auto"
              onLoadedData={sync}
              aria-label="Timeline reference picture"
            />
          )}
          {props.reference && (
            <>
              <p>
                Timeline frame <output>{frame}</output> · Zero-based frames at{' '}
                {Number(fps.toFixed(3))} fps
              </p>
              <div>
                <button disabled={props.locked || frame < 1} onClick={() => go(frame - 1)}>
                  Previous frame
                </button>
                <button
                  disabled={props.locked || (frame + 1) / fps > props.maxSeconds}
                  onClick={() => go(frame + 1)}
                >
                  Next frame
                </button>
                <label>
                  Go to frame
                  <input
                    type="number"
                    min={0}
                    max={Math.floor(props.maxSeconds * fps)}
                    step={1}
                    value={seekFrame}
                    onChange={(e) => setSeekFrame(e.target.value)}
                  />
                </label>
                <button
                  disabled={
                    props.locked ||
                    !/^\d+$/.test(seekFrame) ||
                    Number(seekFrame) / fps > props.maxSeconds
                  }
                  onClick={() => go(Number(seekFrame))}
                >
                  Seek picture
                </button>
              </div>
              <p>
                Save the project to keep the reference and frame rate. Keep the movie alongside your
                backup and relink it after opening. To deliver a scored movie, export a WAV from
                beat one and follow “Score a reference video” in Help.
              </p>
            </>
          )}
          <p role="status">{status}</p>
        </>
      )}
    </details>
  );
}
