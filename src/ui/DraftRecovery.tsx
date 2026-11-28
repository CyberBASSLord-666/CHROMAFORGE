import { useCallback, useEffect, useRef, useState } from 'react';
import { ArchiveRestore, Check, CloudOff, History, RefreshCw } from 'lucide-react';
import { newId, serializeProject, type Project } from '../model';
import {
  DraftChanged,
  draftEntry,
  listDrafts,
  readDraft,
  rememberDraftSession,
  removeDraft,
  writeDraft,
  writeLocalDraft,
  type DraftEntry,
} from './draftStorage';
import './draft.css';

export { initialDraftSessionId } from './draftStorage';
interface Options {
  sessionId: string;
  baseline: string;
  pack: () => Project;
  changeKey: unknown;
  onRecover: (project: Project, sessionId: string) => void;
}
function branch(sessionId: string) {
  return {
    sessionId,
    writer: newId(),
    entry: null as DraftEntry | null,
    adopted: null as DraftEntry | null,
    value: null as string | null,
  };
}
type Branch = ReturnType<typeof branch>;
type Status = 'ready' | 'pending' | 'saved' | 'error';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const quietMs = 1050,
  maxWaitMs = 6000;

export function useDraftRecovery(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [initial] = useState(() => branch(options.sessionId));
  const active = useRef(initial);
  if (active.current.sessionId !== options.sessionId) active.current = branch(options.sessionId);
  const activeBranch = active.current;
  const [status, setStatus] = useState<Status>('ready');
  const [entries, setEntries] = useState<DraftEntry[]>([]);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const action = useRef(false),
    restoring = useRef(false);
  const mounted = useRef(false),
    scan = useRef(0),
    order = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const idle = useRef<number>(undefined);
  const firstEdit = useRef(0);
  const revision = useRef(0);
  const inFlight = useRef<{ branch: Branch; head: DraftEntry; json: string } | null>(null);
  const clearTimer = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (idle.current !== undefined) window.cancelIdleCallback(idle.current);
    idle.current = undefined;
    firstEdit.current = 0;
  }, []);
  const refresh = useCallback(async () => {
    const n = ++scan.current;
    try {
      const data = await listDrafts();
      if (mounted.current && n === scan.current) {
        setEntries(data.entries);
        setFallback(data.backend === 'local' || active.current.entry?.backend === 'local');
      }
    } catch (e) {
      if (mounted.current && n === scan.current) setError(message(e));
    }
  }, []);
  function queue<T>(fn: () => Promise<T>): Promise<T> {
    const result = order.current.then(fn);
    order.current = result.catch(() => {});
    return result;
  }
  async function retireAdopted(b: Branch) {
    if (!b.adopted) return;
    try {
      await removeDraft(b.adopted);
    } catch (e) {
      if (!(e instanceof DraftChanged)) throw e;
    }
    b.adopted = null;
  }
  async function retire(b: Branch) {
    if (b.entry) {
      await removeDraft(b.entry);
      b.entry = null;
    }
    await retireAdopted(b);
    b.value = null;
  }
  const flush = useCallback(
    async (emergency = false, savedBaseline?: string): Promise<void> => {
      clearTimer();
      const current = latest.current,
        b = active.current,
        generation = revision.current;
      if (current.sessionId !== b.sessionId) return;
      const show = (s: Status) => {
        if (mounted.current && active.current === b && generation === revision.current) {
          setStatus(s);
          setError('');
        }
      };
      let queued: typeof inFlight.current = null;
      try {
        // pack() normalizes persisted fields and closes currently recorded note tails.
        // Capture them before yielding; instrument getters are live and may soon point to another session.
        const p = current.pack(),
          json = serializeProject(p),
          clean = json === (savedBaseline ?? current.baseline);
        const head = draftEntry(b.sessionId, b.writer, p.name);
        queued = clean || json === b.value ? null : { branch: b, head, json };
        inFlight.current = queued;
        if (emergency && !clean && json !== b.value) {
          // Browsers can terminate an IDB request during navigation. A small synchronous
          // checkpoint also covers rapid edits followed immediately by closing/reloading the tab.
          try {
            writeLocalDraft(head, json);
          } catch {
            /* Large drafts use the in-flight IDB checkpoint. */
          }
        }
        await queue(async () => {
          if (clean) {
            if (b.entry || b.adopted) {
              await retire(b);
              void refresh();
            }
            show('ready');
            return;
          }
          if (json !== b.value || !b.entry) {
            b.entry = await writeDraft(head, json);
            b.value = json;
            void refresh();
          }
          await retireAdopted(b);
          if (mounted.current && active.current === b) setFallback(b.entry.backend === 'local');
          show('saved');
        });
      } catch (e) {
        if (mounted.current && active.current === b) {
          setError(message(e));
          setStatus('error');
        }
        throw e;
      } finally {
        if (inFlight.current === queued) inFlight.current = null;
      }
    },
    [clearTimer, refresh],
  );
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const hide = () => {
      if (firstEdit.current) void flush(true).catch(() => {});
      else if (inFlight.current?.branch === active.current) {
        const { head, json } = inFlight.current;
        try {
          writeLocalDraft(head, json);
        } catch {
          /* Latest completed large checkpoint survives. */
        }
      }
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') hide();
      else void refresh();
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      mounted.current = false;
      clearTimer();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [flush, clearTimer, refresh]);
  const previous = useRef<{ session: Branch; key: unknown; baseline: string } | null>(null);
  useEffect(() => {
    const prior = previous.current;
    previous.current = {
      session: activeBranch,
      key: options.changeKey,
      baseline: options.baseline,
    };
    if (!prior || prior.session !== activeBranch) {
      clearTimer();
      rememberDraftSession(activeBranch.sessionId);
      setStatus('ready');
      setError('');
      // Opening a clean saved project should never create or replace a crash draft.
      if (!prior && options.baseline !== '') return;
    } else if (prior.key === options.changeKey && prior.baseline === options.baseline) return;
    revision.current++;
    const now = Date.now();
    if (!firstEdit.current) firstEdit.current = now;
    clearTimeout(timer.current);
    if (idle.current !== undefined) {
      window.cancelIdleCallback(idle.current);
      idle.current = undefined;
    }
    setStatus('pending');
    const remaining = Math.max(0, maxWaitMs - (now - firstEdit.current));
    const checkpoint = () => {
      void flush().catch(() => {});
    };
    if (!remaining) {
      checkpoint();
      return;
    }
    timer.current = setTimeout(
      () => {
        if (window.requestIdleCallback && Date.now() - firstEdit.current < maxWaitMs) {
          idle.current = window.requestIdleCallback(checkpoint, {
            timeout: Math.min(600, Math.max(1, maxWaitMs - (Date.now() - firstEdit.current))),
          });
        } else checkpoint();
      },
      Math.min(remaining, quietMs),
    );
  }, [activeBranch, options.changeKey, options.baseline, clearTimer, flush]);
  async function saved(sessionId: string, committed?: string) {
    const b = activeBranch;
    if (b.sessionId !== sessionId) return;
    if (
      committed !== undefined &&
      active.current === b &&
      serializeProject(latest.current.pack()) !== committed
    ) {
      // A control can change while a named save waits for storage. Keep that newer
      // working edition even when the saved baseline did not change (e.g. a repeated Save).
      try {
        await flush(false, committed);
      } catch {
        /* The hook exposes the storage error. */
      }
      return;
    }
    if (active.current === b) {
      clearTimer();
      revision.current++;
    }
    try {
      await queue(async () => {
        if (
          active.current !== b &&
          committed !== undefined &&
          b.value !== null &&
          b.value !== committed
        )
          return;
        await retire(b);
      });
      if (mounted.current && active.current === b) setStatus('ready');
    } catch (e) {
      if (mounted.current) setError('Could not remove the previous draft. ' + message(e));
    }
    await refresh();
  }
  async function run(fn: () => Promise<void>) {
    if (action.current) return;
    action.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (mounted.current) setError(message(e));
    } finally {
      action.current = false;
      if (mounted.current) setBusy(false);
      await refresh();
    }
  }
  async function restore(entry: DraftEntry, blocked?: () => string | undefined) {
    await run(async () => {
      const before = latest.current;
      const p = await readDraft(entry);
      await flush();
      if (
        before.sessionId !== latest.current.sessionId ||
        before.changeKey !== latest.current.changeKey
      )
        throw Error('The current session changed while restoring. Try again.');
      const reason = blocked?.();
      if (reason) throw Error(reason);
      // Preserve the previous working branch even if both drafts share a named session.
      // Only retire the selected recovery record once its replacement has committed.
      const b = branch(entry.sessionId);
      b.adopted = entry;
      const previousBranch = active.current;
      active.current = b;
      restoring.current = true;
      try {
        latest.current.onRecover(p, entry.sessionId);
      } catch (e) {
        active.current = previousBranch;
        throw e;
      } finally {
        restoring.current = false;
      }
    });
  }
  const visible = entries.filter(
    (e) => e.key !== activeBranch.entry?.key && e.key !== activeBranch.adopted?.key,
  );
  return {
    status,
    error,
    entries: visible,
    fallback,
    busy,
    sessionId: options.sessionId,
    restore,
    discard: (entry: DraftEntry) => run(() => removeDraft(entry)),
    refresh,
    retry: () => run(() => flush()),
    saved,
    discardCurrent: () => saved(activeBranch.sessionId),
    beforeReplace: () => {
      if (!restoring.current && firstEdit.current) void flush().catch(() => {});
    },
  };
}
type Recovery = ReturnType<typeof useDraftRecovery>;
function statusLabel(r: Recovery) {
  if (r.status === 'error' || (r.status === 'ready' && r.error)) return 'Draft unavailable';
  if (r.status === 'pending') return 'Draft pending';
  if (r.status === 'saved') return 'Draft saved';
  return 'Drafts ready';
}
export function DraftStatus({ recovery: r, onOpen }: { recovery: Recovery; onOpen: () => void }) {
  const label = r.entries.length ? 'Recover drafts (' + r.entries.length + ')' : statusLabel(r);
  return (
    <button
      type="button"
      className="draft-status"
      onClick={onOpen}
      title={r.error || 'Open project draft recovery'}
    >
      <History aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
export function DraftRecovery({ recovery: r, blocked }: { recovery: Recovery; blocked?: string }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [limit, setLimit] = useState(6);
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const StatusIcon = r.status === 'error' ? CloudOff : r.status === 'saved' ? Check : History;
  return (
    <section className="draft-recovery" aria-label="Draft recovery">
      <div className="draft-heading">
        <h3>Draft recovery</h3>
        <button
          type="button"
          onClick={() => void r.refresh()}
          aria-label="Refresh draft list"
          title="Refresh draft list"
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <p role="status">
        <StatusIcon aria-hidden="true" size={15} /> {statusLabel(r)}
        {r.fallback ? ' · Small-draft fallback' : ''}
      </p>
      {r.error && (
        <div role="alert" className="draft-error">
          {r.error}{' '}
          <button type="button" disabled={r.busy} onClick={r.retry}>
            Retry draft storage
          </button>
        </div>
      )}
      <p>
        Edits are checkpointed on this device. Restore a draft to keep editing its session. Save
        project updates the named save.
      </p>
      {r.entries.slice(0, limit).map((e) => (
        <div key={e.key} className="draft-row" role="group" aria-label={'Draft ' + e.name}>
          <div>
            <strong>{e.name}</strong>
            <small>
              {e.sessionId === r.sessionId ? 'This session · ' : ''}
              {new Date(e.time).toLocaleString()}
            </small>
          </div>
          {confirm === e.revision ? (
            <div className="action-row">
              <button
                type="button"
                disabled={r.busy}
                onClick={() => {
                  setConfirm(null);
                  void r.discard(e);
                }}
              >
                Confirm discard
              </button>
              <button type="button" onClick={() => setConfirm(null)}>
                Keep draft
              </button>
            </div>
          ) : (
            <div className="action-row">
              <button
                type="button"
                disabled={r.busy || !!blocked}
                title={blocked}
                onClick={() => void r.restore(e, () => blockedRef.current)}
              >
                <ArchiveRestore size={15} />
                Restore draft
              </button>
              <button type="button" disabled={r.busy} onClick={() => setConfirm(e.revision)}>
                Discard draft
              </button>
            </div>
          )}
        </div>
      ))}
      {r.entries.length > limit && (
        <button type="button" onClick={() => setLimit(limit + 6)}>
          Show more drafts
        </button>
      )}
    </section>
  );
}
