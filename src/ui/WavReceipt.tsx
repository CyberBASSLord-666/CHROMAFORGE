import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, FileAudio2, Share2 } from 'lucide-react';
import { LessonPanelHost } from '../learn/panelHost';
import { reportLearnAction } from '../learn/model';
import { Dialog } from './Dialog';
import { readWavMetadata } from './wavRecovery';
import { WavLevels } from './WavLevels';
import { workspaceRecoveryURL } from '../workspace';
import './wav-receipt.css';

export interface WavReceiptProps {
  take: { blob: Blob; name: string };
  onClose: () => void;
  onRecordings?: () => void;
  onRetry?: () => void;
  storageError?: string;
  fromHistory?: boolean;
  storage: 'saving' | 'saved' | 'unavailable';
  savedHint?: string;
}

function embeddedSite() {
  if (window.self === window.top) return null;
  const address = new URL(window.location.href);
  if (!['https:', 'http:'].includes(address.protocol) || address.origin !== window.location.origin)
    return null;
  return workspaceRecoveryURL(address.href);
}

const storageText: Record<WavReceiptProps['storage'], string> = {
  saving: 'Saving a copy in this browser…',
  saved:
    'You can reopen this recording from Project → Recordings in this browser. Last WAV opens the newest take.',
  unavailable:
    'This WAV is held in this tab. Download it before recording again or leaving the page.',
};

// React only handles its autoFocus prop on form controls. Mark this link as
// the native dialog focus target before showModal runs.
function preferDownload(link: HTMLAnchorElement | null) {
  if (link) link.autofocus = true;
}

export function WavReceipt({
  take,
  onClose,
  storage,
  onRecordings,
  onRetry,
  storageError,
  fromHistory,
  savedHint,
}: WavReceiptProps) {
  const { blob, name } = take;
  const filenameId = useId();
  const preview = useRef<HTMLAudioElement>(null);
  const lastDownload = useRef('');
  const generation = useRef(0);
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [feedback, setFeedback] = useState('');
  const [sharing, setSharing] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const standalone = embeddedSite();
  const shareFile = useMemo(() => {
    if (!navigator.share || !navigator.canShare || typeof File === 'undefined') return null;
    try {
      const file = new File([blob], name, { type: 'audio/wav' });
      return navigator.canShare({ files: [file] }) ? file : null;
    } catch {
      return null;
    }
  }, [blob, name]);

  // The parent may replace the recording while this dialog stays open.
  useLayoutEffect(() => {
    let current = true;
    setDescription('');
    setConfirmClose(false);
    void readWavMetadata(blob)
      .then((info) => {
        if (!current || !info) return;
        const channels =
          info.channels === 2
            ? 'Stereo'
            : info.channels === 1
              ? 'Mono'
              : info.channels + ' channels';
        const encoding = info.format === 3 ? ' float' : info.format === 1 ? ' PCM' : '';
        const rounded = Math.round(info.seconds * 10);
        const seconds = ((rounded % 600) / 10).toFixed(1).padStart(4, '0');
        setDescription(
          channels +
            ' · ' +
            info.rate / 1000 +
            ' kHz · ' +
            info.bits +
            '-bit' +
            encoding +
            ' · ' +
            Math.floor(rounded / 600) +
            ':' +
            seconds,
        );
      })
      .catch(() => {});
    const audio = preview.current!;
    const objectURL = URL.createObjectURL(blob);
    audio.src = objectURL;
    setUrl(objectURL);
    setAudioError(false);
    setFeedback('');
    setSharing(false);
    return () => {
      current = false;
      generation.current++;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      // A freshly activated download may resolve the Blob on its next navigation task.
      if (lastDownload.current === objectURL)
        window.setTimeout(() => URL.revokeObjectURL(objectURL), 1500);
      else URL.revokeObjectURL(objectURL);
    };
  }, [blob]);

  // Native dialog focus restoration handles normal dismissal. This also covers
  // unmounting a modal from a parent state change while its audio control has focus.
  useLayoutEffect(() => {
    const opener = document.activeElement;
    return () => {
      queueMicrotask(() => {
        if (
          opener instanceof HTMLElement &&
          opener.isConnected &&
          document.activeElement === document.body
        )
          opener.focus({ preventScroll: true });
      });
    };
  }, []);

  function close() {
    preview.current?.pause();
    if (storage === 'unavailable' && !confirmClose && lastDownload.current !== url) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  async function share() {
    if (!shareFile || sharing) return;
    const token = generation.current;
    setSharing(true);
    setFeedback('');
    try {
      await navigator.share({ files: [shareFile] });
      if (token === generation.current) {
        setFeedback('Share sheet closed.');
        reportLearnAction('wav-requested');
      }
    } catch (error) {
      if (token === generation.current) {
        setFeedback(
          error instanceof DOMException && error.name === 'AbortError'
            ? 'Sharing canceled. Your WAV is still here.'
            : 'Sharing is unavailable. Use Download WAV to save a copy.',
        );
      }
    } finally {
      if (token === generation.current) setSharing(false);
    }
  }

  return (
    <Dialog title="Your WAV recording" onClose={close}>
      <LessonPanelHost />
      <div className="wav-receipt">
        <div className="wav-receipt-file">
          <FileAudio2 aria-hidden="true" size={25} />
          <div>
            <strong id={filenameId}>{name}</strong>
            <small>
              {blob.size < 1048576
                ? Math.max(1, Math.round(blob.size / 1024)) + ' KiB'
                : (blob.size / 1048576).toFixed(1) + ' MiB'}{' '}
              · WAV audio
            </small>
            {description && <small>{description}</small>}
          </div>
        </div>
        <audio
          ref={preview}
          controls
          preload="metadata"
          aria-label="WAV recording preview"
          onPlaying={() => reportLearnAction('wav-previewed')}
          onError={() => {
            if (preview.current?.getAttribute('src')) setAudioError(true);
          }}
        />
        <WavLevels blob={blob} />
        {audioError && (
          <p>This browser could not preview the recording. You can still download the WAV.</p>
        )}
        <div className="wav-receipt-actions">
          <a
            ref={preferDownload}
            tabIndex={0}
            aria-describedby={filenameId}
            className="wav-receipt-download"
            href={url || undefined}
            download={name}
            onClick={() => {
              lastDownload.current = url;
              if (url) reportLearnAction('wav-requested');
              setFeedback(
                'Download requested. Check your browser’s downloads or chosen save location.',
              );
            }}
          >
            <Download aria-hidden="true" size={16} /> Download WAV
          </a>
          {shareFile && (
            <button type="button" disabled={sharing} onClick={share}>
              <Share2 aria-hidden="true" size={15} /> {sharing ? 'Sharing…' : 'Share WAV'}
            </button>
          )}
        </div>
        <div className="wav-receipt-status" role="status">
          <p>{fromHistory ? 'Saved in this browser’s Recordings.' : storage === 'saved' && savedHint ? savedHint : storageText[storage]}</p>
          {storage === 'unavailable' && storageError && <p>{storageError}</p>}
          {feedback && <p>{feedback}</p>}
        </div>
        {(onRecordings || (onRetry && storage === 'unavailable')) && (
          <div className="action-row">
            {onRecordings && (
              <button
                type="button"
                onClick={() => {
                  preview.current?.pause();
                  onRecordings();
                }}
              >
                Browse recordings
              </button>
            )}
            {onRetry && storage === 'unavailable' && (
              <button type="button" onClick={onRetry}>
                Retry saving WAV
              </button>
            )}
          </div>
        )}
        {confirmClose && storage === 'unavailable' && (
          <div role="alert">
            <p>Keeping a copy locally failed. Keep this page open while you download or retry.</p>
            <button type="button" onClick={onClose}>
              Close anyway
            </button>
          </div>
        )}
        {standalone && (
          <div className="wav-receipt-standalone">
            <p>
              Keep this page open. A new tab may have separate storage. If the preview blocks the
              link, copy its address into your browser.
            </p>
            <a href={standalone} target="_blank" rel="noopener noreferrer">
              Open CHROMAFORGE in a new tab <ExternalLink aria-hidden="true" size={13} />
            </a>
          </div>
        )}
      </div>
    </Dialog>
  );
}
