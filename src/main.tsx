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
import { App } from './App';
import { lastSessionAsync } from './ui/Sessions';
const root = createRoot(document.getElementById('root')!);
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
  root.render(<App instrument={instrument} />);
}
void boot();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    root.unmount();
    instrument?.dispose();
  });
