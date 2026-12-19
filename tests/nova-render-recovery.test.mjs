import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const main = await read('../src/main.tsx')
const boundary = await read('../src/components/AppErrorBoundary.tsx')
const app = await read('../src/App.tsx')
const css = await read('../src/hud.css')
const biometric = await read('../src/services/biometricService.ts')

assert.match(main, /<AppErrorBoundary><App \/><\/AppErrorBoundary>/, 'the root app is protected by a render error boundary')
assert.match(boundary, /componentDidCatch/, 'render errors are logged')
assert.match(boundary, /Reload NOVA/, 'the user gets a visible recovery action')
assert.match(app, /rx-scrim rx-security-gate/, 'the startup lock uses its dedicated gate layout')
assert.match(css, /\.rx-app \.security-gate-panel[\\s\\S]*?height: auto/, 'the startup lock is a centered dialog, not a full-screen panel')
assert.match(biometric, /setTimeout\([\s\S]*?8000/, 'native lock checks have a finite timeout')
console.log('NOVA startup and render recovery checks passed.')
