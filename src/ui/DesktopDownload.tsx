import { useEffect, useState, type ReactNode } from 'react';
import { version } from '../../package.json';
import { desktopPackageAvailable, desktopReleases } from './desktopPackage';

export function DesktopDownload({ children }: { children: ReactNode }) {
  const name = 'CHROMAFORGE-' + version + '.zip';
  const path = import.meta.env.BASE_URL + name;
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const timeout = window.setTimeout(() => abort.abort(), 5000);
    void desktopPackageAvailable(path, abort.signal)
      .then((ok) => {
        if (!abort.signal.aborted) setAvailable(ok);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      abort.abort();
    };
  }, [path]);
  return (
    <a
      className="release-download"
      href={available ? path : desktopReleases}
      download={available ? name : undefined}
      title={
        available
          ? 'Download this build’s desktop ZIP.'
          : 'Open GitHub releases. Sign in to view private draft downloads.'
      }
    >
      {children}
      {available ? '' : ' on GitHub'}
    </a>
  );
}
