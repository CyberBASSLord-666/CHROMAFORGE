import { lazy, useEffect, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog } from '../../src/ui/Dialog';
import { OptionalPanelBoundary } from '../../src/ui/OptionalPanelBoundary';

function deferredModule() {
  let resolve!: (module: { default: ComponentType }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ default: ComponentType }>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const failedModule = deferredModule(), successfulModule = deferredModule();
const FailedPanel = lazy(() => failedModule.promise);
const SuccessfulPanel = lazy(() => successfulModule.promise);
let mounts = 0, unmounts = 0;

function SiblingControl() {
  const [ticks, setTicks] = useState(0), [presses, setPresses] = useState(0);
  useEffect(() => {
    mounts++;
    const timer = setInterval(() => setTicks(value => value + 1), 40);
    return () => { clearInterval(timer); unmounts++; };
  }, []);
  return (
    <button id="sibling-control" data-ticks={ticks} data-presses={presses}
      onClick={() => setPresses(value => value + 1)}>
      Independent control · {presses} presses · {ticks} ticks
    </button>
  );
}
function LoadedPanel() {
  const [presses, setPresses] = useState(0);
  return <button id="loaded-control" data-presses={presses}
    onClick={() => setPresses(value => value + 1)}>Loaded control · {presses} presses</button>;
}
function Fixture() {
  const [open, setOpen] = useState(true);
  return open ? (
    <Dialog title="Optional panel fixture" onClose={() => setOpen(false)}>
      <SiblingControl />
      <div data-case="failure">
        <OptionalPanelBoundary name="Unavailable controls"><FailedPanel /></OptionalPanelBoundary>
      </div>
      <div data-case="success">
        <OptionalPanelBoundary name="Available controls"><SuccessfulPanel /></OptionalPanelBoundary>
      </div>
    </Dialog>
  ) : <p id="closed">The dialog closed without leaving the app.</p>;
}

const checks: { name: string; pass: boolean; detail?: unknown }[] = [];
const caught: string[] = [], uncaught: string[] = [];
const root = createRoot(document.querySelector('#fixture')!, {
  onCaughtError: error => { caught.push(String(error)); },
  onUncaughtError: error => { uncaught.push(String(error)); },
});
const require = (value: unknown, message: string) => { if (!value) throw Error(message); };
async function until(predicate: () => unknown, message: string) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error(message);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
function record(name: string, detail?: unknown) {
  checks.push({ name, pass: true, detail });
  const item = document.createElement('li');
  item.className = 'pass'; item.textContent = name + ' — PASS';
  document.querySelector('#checks')!.append(item);
}
async function run() {
  root.render(<Fixture />);
  try {
    await until(() => document.querySelector('dialog[open]') &&
      document.querySelectorAll('[data-case] [role="status"]').length === 2 && mounts === 1,
    'Both lazy panels must show loading inside the mounted app dialog.');
    const dialog = document.querySelector<HTMLDialogElement>('dialog')!;
    const sibling = document.querySelector<HTMLButtonElement>('#sibling-control')!;
    const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!;
    sibling.click();
    await until(() => sibling.dataset.presses === '1' && Number(sibling.dataset.ticks) > 0,
      'The sibling must be interactive and ticking while both panels load.');
    const ticksBeforeFailure = Number(sibling.dataset.ticks);
    record('Loading keeps the real dialog shell and independent control usable', { mounts, ticksBeforeFailure });

    failedModule.reject(Error('Expected fixture lazy module failure'));
    await until(() => document.querySelector('[data-case="failure"] [role="alert"]'),
      'The rejected lazy module must produce a local alert.');
    require(document.querySelector('#sibling-control') === sibling && mounts === 1 && unmounts === 0,
      'A failed panel must not remount its sibling.');
    require(document.querySelector('dialog[open]') === dialog && close.isConnected,
      'A failed panel must preserve the dialog and its Close button.');
    require(document.querySelector('[data-case="success"] [role="status"]'),
      'The independent successful panel must remain in its loading state.');
    require(!document.querySelector('[data-case="failure"] [role="status"]'),
      'The failed panel must replace its loading state with the error.');
    sibling.focus(); sibling.click();
    await until(() => sibling.dataset.presses === '2' && Number(sibling.dataset.ticks) > ticksBeforeFailure,
      'The same sibling must keep ticking and accepting input after failure.');
    require(document.activeElement === sibling, 'The sibling remains keyboard-focusable after failure.');
    require(caught.length === 1 && caught[0].includes('Expected fixture lazy module failure') && !uncaught.length,
      'The expected lazy failure must be caught locally without invoking the root error handler.');
    record('Rejected lazy import stays local while sibling state, ticks and focus survive',
      { mounts, unmounts, presses: sibling.dataset.presses, caught, uncaught });

    successfulModule.resolve({ default: LoadedPanel });
    await until(() => document.querySelector('#loaded-control'), 'A successful lazy module must mount normally.');
    const loaded = document.querySelector<HTMLButtonElement>('#loaded-control')!;
    loaded.click();
    await until(() => loaded.dataset.presses === '1', 'The loaded panel must accept input.');
    require(!document.querySelector('[data-case="success"] [role="status"]'),
      'Successful loading must remove its loading status.');
    require(document.querySelector('#sibling-control') === sibling && sibling.dataset.presses === '2' && mounts === 1,
      'Successful loading must not reset the sibling either.');
    record('A separate lazy panel resolves and works after another panel fails', { presses: loaded.dataset.presses });

    close.focus();
    require(document.activeElement === close, 'Close remains keyboard-focusable.');
    close.click();
    await until(() => document.querySelector('#closed') && !document.querySelector('dialog') && unmounts === 1,
      'The original Close action must dismiss the dialog and clean up the sibling timer.');
    require(!uncaught.length, 'Closing the dialog must not call the root error handler.');
    record('The original dialog Close action still works and cleans up the timer', { mounts, unmounts });
  } catch (error) {
    checks.push({ name: 'Fixture completion', pass: false, detail: String(error) });
  } finally {
    root.unmount();
    const passed = checks.length === 4 && checks.every(check => check.pass);
    document.documentElement.dataset.state = passed ? 'passed' : 'failed';
    document.querySelector('#results')!.textContent = JSON.stringify({ passed, checks, caught, uncaught }, null, 2);
  }
}
void run();
