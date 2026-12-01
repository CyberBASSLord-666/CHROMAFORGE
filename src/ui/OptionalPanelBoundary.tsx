import { Component, Suspense, type ReactNode } from 'react';

type Props = { name: string; children: ReactNode };

/** A deferred control panel must not tear down the playing instrument if it fails. */
export class OptionalPanelBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { name, children } = this.props;
    if (this.state.failed) {
      return (
        <p className="panel-loading" role="alert">
          <strong>{name} could not be opened.</strong>{' '}
          The rest of the app remains available. Reload when you are ready;
          saved work can be reopened afterward.
        </p>
      );
    }
    return (
      <Suspense fallback={<p className="panel-loading" role="status">Opening {name}…</p>}>
        {children}
      </Suspense>
    );
  }
}
