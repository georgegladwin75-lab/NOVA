import { recordSentinelEvent } from '../core/sentinel'
import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = { children: ReactNode }
type State = { error: Error | null }

/** Keep a React render failure visible and recoverable instead of a silent black WebView. */
export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[NOVA] UI render failure', error, info.componentStack)
    recordSentinelEvent('app-diagnostic', `UI render failure: ${error.message}`)
  }

  render() {
    if (this.state.error) {
      return (
        <main role="alert" style={{ minHeight: '100vh', boxSizing: 'border-box', padding: 24, display: 'grid', placeContent: 'center', gap: 14, background: '#02040a', color: '#e8f6ff', fontFamily: 'ui-monospace, monospace' }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>NOVA could not render this screen</h1>
          <p style={{ margin: 0, lineHeight: 1.6 }}>The app is still open, but its interface encountered an error. Reload NOVA to try again.</p>
          <pre style={{ maxWidth: '100%', maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#ffb4c0', fontSize: 11 }}>{this.state.error.message}</pre>
          <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: '10px 16px', border: '1px solid #78cfff', borderRadius: 10, background: '#102438', color: '#e8f6ff', font: 'inherit' }}>Reload NOVA</button>
        </main>
      )
    }
    return this.props.children
  }
}
