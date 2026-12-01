import { lazy, StrictMode, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog } from '../../src/ui/Dialog';
import { OptionalPanelBoundary } from '../../src/ui/OptionalPanelBoundary';
import { showAppModal } from '../../src/ui/modalVisibility';

type Nested = 'dialog' | 'native' | null;
type BodyProps = { openNested: (kind: Nested) => void };
type Outcome = 'loading' | 'resolved' | 'rejected';

function deferredPanel(outcome: Outcome) {
  let resolve!: (module: { default: ComponentType<BodyProps> }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ default: ComponentType<BodyProps> }>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { Panel: lazy(() => promise), resolve, reject, outcome };
}

function LoadedBody({ openNested }: BodyProps) {
  const [value, setValue] = useState('Editable after loading');
  return <>
    <label>Loaded value <input value={value} onChange={event => setValue(event.target.value)} /></label>
    <button onClick={() => openNested('dialog')}>Open nested Dialog</button>
    <button onClick={() => openNested('native')}>Open nested native modal</button>
    <button id="last-loaded-control">Last loaded control</button>
  </>;
}

function RawNativeModal({ close, onInitialFocus }: { close: () => void; onInitialFocus: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => showAppModal(ref.current!), []);
  return <dialog ref={ref} aria-label="Nested native modal"
    onCancel={event => { event.preventDefault(); close(); }}
    onClose={event => { if (!event.currentTarget.open) close(); }}>
    <h2>Nested native modal</h2>
    <p>This uses the same helper as Learn and field settings, without the React Dialog wrapper.</p>
    <label>Native autofocus target <input autoFocus onFocus={onInitialFocus} defaultValue="Native initial focus" /></label>
    <button onClick={() => ref.current!.close()}>Call native close directly</button>
    <button onClick={close}>Close by unmounting</button>
  </dialog>;
}

function Fixture() {
  const [panel, setPanel] = useState<ReturnType<typeof deferredPanel> | null>(null);
  const [refresh, setRefresh] = useState(true);
  const [presses, setPresses] = useState(0);
  const [nested, setNested] = useState<Nested>(null);
  const [focus, setFocus] = useState('No control focused');
  const [dialogFocusEvents, setDialogFocusEvents] = useState(0);
  const [nativeFocusEvents, setNativeFocusEvents] = useState(0);

  useEffect(() => {
    const changed = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      setFocus(target.getAttribute('aria-label') || target.closest('label')?.textContent?.trim() ||
        target.textContent?.trim().slice(0, 70) || target.tagName);
    };
    document.addEventListener('focusin', changed, true);
    return () => document.removeEventListener('focusin', changed, true);
  }, []);

  useEffect(() => {
    if (!panel) return;
    const settle = (outcome: Outcome) => {
      if (outcome === 'resolved') panel.resolve({ default: LoadedBody });
      if (outcome === 'rejected') panel.reject(Error('Expected manual fixture rejection'));
    };
    settle(panel.outcome);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'F8' || event.key === 'F9') {
        event.preventDefault();
        settle(event.key === 'F8' ? 'resolved' : 'rejected');
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [panel]);

  const close = () => { setNested(null); setPanel(null); };
  const Panel = panel?.Panel;
  return <>
    <label><input type="checkbox" checked={refresh} onChange={event => setRefresh(event.target.checked)} />
      Include the stable Refresh control (matches a Project recovery shell)
    </label>
    <div>
      <button onClick={() => setPanel(deferredPanel('loading'))}>Open loading dialog</button>
      <button onClick={() => setPanel(deferredPanel('resolved'))}>Open resolved dialog</button>
      <button onClick={() => setPanel(deferredPanel('rejected'))}>Open rejected dialog</button>
    </div>
    <output id="fixture-state">{panel ? 'Parent open' : 'Parent closed'} · {nested ? 'Nested ' + nested + ' open' : 'No nested dialog'} · Refresh presses {presses}</output>
    <output id="fixture-focus">Focused: {focus}</output>
    <output id="fixture-callbacks">Nested React autofocus callbacks: Dialog {dialogFocusEvents} · native {nativeFocusEvents}</output>
    <p>Strict Mode is enabled to exercise effect cleanup and immediate reopening on the same native element.</p>
    {panel && Panel && <Dialog title="Focus lifecycle fixture" onClose={close}>
      {refresh && <button onClick={() => setPresses(value => value + 1)}>Refresh fixture status</button>}
      <p>The shell stays mounted while its body loads, resolves or fails. Press F8 to resolve or F9 to reject.</p>
      <OptionalPanelBoundary name="Fixture controls"><Panel openNested={setNested} /></OptionalPanelBoundary>
    </Dialog>}
    {nested === 'dialog' && <Dialog title="Nested Dialog" onClose={() => setNested(null)}>
      <p>The autofocus link should receive focus before any Tab presses, just as the WAV receipt download does.</p>
      <a href="#fixture" ref={element => { if (element) element.autofocus = true; }}
        onFocus={() => setDialogFocusEvents(value => value + 1)}>
        Preferred autofocus link
      </a>
      <label>Nested value <input defaultValue="Nested editable control" /></label>
      <button onClick={() => setNested(null)}>Return to parent</button>
    </Dialog>}
    {nested === 'native' && <RawNativeModal close={() => setNested(null)}
      onInitialFocus={() => setNativeFocusEvents(value => value + 1)} />}
  </>;
}

let caught = 0, uncaught = 0;
const report = () => {
  document.querySelector('#fixture-errors')!.textContent =
    `${caught} expected local errors · ${uncaught} uncaught errors`;
};
createRoot(document.querySelector('#fixture')!, {
  onCaughtError: () => { caught++; report(); },
  onUncaughtError: error => { uncaught++; report(); console.error(error); },
}).render(<StrictMode><Fixture /></StrictMode>);
