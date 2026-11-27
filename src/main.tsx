import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/dm-sans/latin-700.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './style.css';
import { Instrument } from './instrument';
import { App } from './App';
const instrument = new Instrument();
const root = createRoot(document.getElementById('root')!);
root.render(<App instrument={instrument} />);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    root.unmount();
    instrument.dispose();
  });
