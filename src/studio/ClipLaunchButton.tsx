import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Capturing the pointer and cancelling preparation cover fast taps, leaving the
 * button, tab changes and permission dialogs without leaving a gate held. */
export function ClipLaunchButton({ gate, label, disabled, launch, release, children }: {
  gate: boolean; label: string; disabled: boolean;
  launch: (signal?: AbortSignal) => Promise<void>;
  release: () => void; children: ReactNode;
}) {
  const held = useRef<AbortController | undefined>(undefined);
  const [holding, setHolding] = useState(false);
  const releaseRef = useRef(release); releaseRef.current = release;
  const finish = () => {
    if (!held.current) return;
    held.current.abort(); held.current = undefined;
    setHolding(false);
    releaseRef.current();
  };
  const start = () => {
    if (held.current || disabled) return;
    const controller = new AbortController(); held.current = controller;
    setHolding(true);
    void launch(controller.signal).catch(() => { if (held.current === controller) finish(); });
  };
  useEffect(() => {
    const hidden = () => { if (document.hidden) finish(); };
    window.addEventListener('blur', finish);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', finish);
      document.removeEventListener('visibilitychange', hidden);
      finish();
    };
  }, []);
  useEffect(() => { if (!gate) finish(); }, [gate]);
  return <button type="button" title={gate ? 'Hold to play; release to stop' : 'Launch clip'} aria-label={label} disabled={disabled && !holding}
    onPointerDown={e => {
      if (!gate || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      start();
    }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onKeyDown={e => {
      if (!gate || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault(); if (!e.repeat) start();
    }}
    onKeyUp={e => {
      if (!gate || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault(); finish();
    }}
    onBlur={finish}
    onClick={() => { if (!gate) void launch().catch(() => {}); }}
  >{children}</button>;
}
