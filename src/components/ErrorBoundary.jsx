import { Component } from 'react';
import { Link } from 'react-router-dom';
import { isChunkLoadError } from './errorRecovery.js';

export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunkFailed = isChunkLoadError(error);
    const panel = this.props.panel;
    return <section role="alert" aria-label={panel ? 'Concierge unavailable' : 'Page unavailable'}
      ref={panel ? (node) => { if (node && !node.contains(document.activeElement)) node.focus(); } : undefined}
      tabIndex={panel ? -1 : undefined}
      onKeyDown={panel ? (event) => { if (event.key === 'Escape') { event.stopPropagation(); this.props.onClose?.(); } } : undefined}
      className={panel
        ? 'fixed inset-2 z-50 flex flex-col justify-center gap-3 rounded-xl border border-mf-border bg-mf-page p-5 text-mf-text shadow-[var(--shadow-lg)] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[min(580px,calc(100dvh-3rem))] sm:w-[380px]'
        : 'theme-colors rounded-xl border border-mf-border bg-mf-page p-6 text-mf-text'}>
      <h2 className="text-lg font-semibold">{panel ? 'Concierge unavailable' : 'This section could not load'}</h2>
      <p className="text-sm text-mf-muted">{chunkFailed ? 'A page file could not be loaded. Reload to try again.' : 'Something went wrong while displaying this section.'}</p>
      <div className="flex flex-wrap gap-3">
        {chunkFailed
          ? <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-mf-accent px-3 py-2 text-sm font-medium text-mf-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent">Reload page</button>
          : <button type="button" onClick={() => this.setState({ error: null })} className="rounded-lg bg-mf-accent px-3 py-2 text-sm font-medium text-mf-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mf-accent">Try again</button>}
        {panel
          ? <button type="button" onClick={this.props.onClose} className="rounded-lg border border-mf-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-mf-accent">Close concierge</button>
          : this.props.onNavigate
            ? <button type="button" onClick={this.props.onNavigate} className="rounded-lg border border-mf-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-mf-accent">Back to overview</button>
            : <Link to="/" className="rounded-lg border border-mf-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-mf-accent">Back to website</Link>}
      </div>
    </section>;
  }
}
