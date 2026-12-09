import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { installSentinelRuntimeMonitor } from './core/sentinel'
import './style.css'
import './hud.css'
import './native-shell.css'

installSentinelRuntimeMonitor()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
