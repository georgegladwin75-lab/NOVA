import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const main = await read('../src/main.tsx')
const boundary = await read('../src/components/AppErrorBoundary.tsx')
const app = await read('../src/App.tsx')
const css = await read('../src/hud.css')
const biometric = await read('../src/services/biometricService.ts')
const extras = await read('../src/components/MessageExtras.tsx')

assert.match(main, /<AppErrorBoundary><App \/><\/AppErrorBoundary>/, 'the root app is protected by a render error boundary')
assert.match(boundary, /componentDidCatch/, 'render errors are logged')
assert.match(boundary, /recordSentinelEvent\('app-diagnostic'/, 'React render failures are included in the exportable Sentinel report')
assert.match(boundary, /Reload NOVA/, 'the user gets a visible recovery action')
assert.match(app, /rx-scrim rx-security-gate/, 'the startup lock uses its dedicated gate layout')
assert.match(css, /\.rx-app \.security-gate-panel[\s\S]*?height: auto/, 'the startup lock is a centered dialog, not a full-screen panel')
assert.match(biometric, /setTimeout\([\s\S]*?8000/, 'native lock checks have a finite timeout')

assert.match(app, /className="nova-bottom-nav"/, 'the five-destination navigation is present')
assert.match(app, /aria-label="Main navigation"/, 'main navigation has an accessible label')
assert.match(app, /aria-label="Search conversation history"/, 'conversation history can be searched')
assert.match(app, /NO MATCHING MESSAGES/, 'empty search results are communicated')
assert.match(app, /historyScrollTopRef = useRef\(0\)/, 'conversation history scroll position is retained while navigating')
assert.match(app, /stage\.scrollTop = historyScrollTopRef\.current/, 'returning to conversation history restores its previous scroll position')
assert.match(app, /if \(showFullHistory\) historyScrollTopRef\.current = stage\.scrollTop/, 'history scroll changes are captured')
assert.match(app, /if \(showQuickActions\) \{ setShowQuickActions\(false\); return true \}/, 'Android back closes the quick-action menu first')
assert.match(css, /\.nova-bottom-nav[\s\S]*?grid-template-columns: repeat\(5,/, 'bottom navigation has five destinations')
assert.match(css, /prefers-reduced-motion: reduce/, 'navigation respects reduced-motion preferences')
assert.match(extras, /loading="lazy" decoding="async"/, 'file preview images are deferred and decoded asynchronously')
assert.match(extras, /preload="none"/, 'audio attachments do not preload before playback')

console.log('NOVA startup and render recovery checks passed.')
