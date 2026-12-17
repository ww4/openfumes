import '@fontsource-variable/overpass';
import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';
import { followDevice } from './theme.js';

/** The last resort when a screen fails. Queued reports are in browser storage, so reloading loses nothing. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash stack">
        <h1>Something went wrong</h1>
        <p>Reports you have not sent yet are still saved.</p>
        <button type="button" className="button" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

followDevice();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App preview={document.body.dataset.preview !== undefined} />
    </ErrorBoundary>
  </StrictMode>,
);
