import { useLayoutEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import './ui/adaptive.css';
import { Instrument } from './instrument';
import { workspaceShortcut } from './ui/workspaceShortcut';
import { nativeWorkspaceURL, workspaceMode } from './workspace';
import { claimNativeSession } from './native/session';
const mode = workspaceMode(window.location);
const startup = document.getElementById('instrument-startup')!;
let commandRequested = false;
function captureStartupCommand(event: KeyboardEvent) {
  if (workspaceShortcut(event, 'KeyK')) {
    event.preventDefault();
    commandRequested = true;
  }
}
window.addEventListener('keydown', captureStartupCommand);
function takeStartupCommand() {
  window.removeEventListener('keydown', captureStartupCommand);
  const pending = commandRequested;
  commandRequested = false;
  return pending;
}
function startupFailed(error: unknown) {
  takeStartupCommand();
  const detail = error instanceof Error ? error.message : String(error);
  startup.hidden = false;
  document.getElementById('startup-title')!.textContent = 'The instrument could not open';
  document.getElementById('startup-message')!.textContent = detail || 'Reload the instrument to try again.';
  console.error('Instrument startup or rendering failed.', error);
  instrument?.dispose();
}
const root = createRoot(document.getElementById('root')!, { onUncaughtError: startupFailed });
type WorkspaceProps = { instrument: Instrument; takeStartupCommand: () => boolean };
function InstrumentWorkspace({ engine, Workspace }: {
  engine: Instrument; Workspace: ComponentType<WorkspaceProps>;
}) {
  useLayoutEffect(() => { startup.hidden = true; }, []);
  return <Workspace instrument={engine} takeStartupCommand={takeStartupCommand} />;
}
let disposed = false;
let instrument: Instrument | undefined;
async function boot() {
  let saved = null,
    startupError = '';
  if (mode === 'legacy') {
    const address = nativeWorkspaceURL(window.location.href);
    if (address !== window.location.href)
      window.history.replaceState(window.history.state, '', address);
    // Consume launcher credentials synchronously before boot yields. An async
    // import here can leave the bearer in the address after document load.
    claimNativeSession();
  }
  try {
    if (mode === 'legacy') {
      const { lastSessionAsync } = await import('./ui/Sessions');
      saved = await lastSessionAsync();
    } else {
      const { loadLastSketch } = await import('./focus/sketch');
      saved = await loadLastSketch();
    }
  } catch (e) {
    startupError =
      'Could not restore the last ' + (mode === 'legacy' ? 'project. ' : 'sketch. ') +
      (e instanceof Error ? e.message : String(e));
  }
  if (disposed) return;
  instrument = new Instrument(saved, startupError);
  const Workspace = mode === 'legacy'
    ? (await import('./App')).App
    : (await import('./focus/FocusedApp')).FocusedApp;
  if (disposed) { instrument.dispose(); return; }
  root.render(<InstrumentWorkspace engine={instrument} Workspace={Workspace} />);
}
void boot().catch(startupFailed);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    takeStartupCommand();
    root.unmount();
    instrument?.dispose();
  });
