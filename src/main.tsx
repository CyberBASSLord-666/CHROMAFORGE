import { useLayoutEffect } from 'react';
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
import { App, workspaceShortcut } from './App';
import { lastSessionAsync } from './ui/Sessions';
import { claimNativeSession } from './native/session';
claimNativeSession();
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
function InstrumentWorkspace({ engine }: { engine: Instrument }) {
  useLayoutEffect(() => { startup.hidden = true; }, []);
  return <App instrument={engine} takeStartupCommand={takeStartupCommand} />;
}
let disposed = false;
let instrument: Instrument | undefined;
async function boot() {
  let saved = null,
    startupError = '';
  try {
    saved = await lastSessionAsync();
  } catch (e) {
    startupError =
      'Could not restore the last session. ' +
      (e instanceof Error ? e.message : String(e));
  }
  if (disposed) return;
  instrument = new Instrument(saved, startupError);
  root.render(<InstrumentWorkspace engine={instrument} />);
}
void boot().catch(startupFailed);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    takeStartupCommand();
    root.unmount();
    instrument?.dispose();
  });
