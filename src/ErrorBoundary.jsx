import { Component } from 'react';
import { exportedMap } from './exportedMap.js';

export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="error-card" role="alert">
        <h1>Something went wrong</h1>
        <p>{exportedMap ? 'Reload the page to try again.' : 'Reload, or clear the saved project.'}</p>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
        {!exportedMap && <button className="btn" onClick={() => {
          try { const id = localStorage.getItem('terra-historica-active');
            if (id) localStorage.removeItem('terra-historica-project:' + id);
          } catch { /* Storage may be disabled. */ }
          location.reload();
        }}>Clear saved project and reload</button>}
      </main>
    );
  }
}
