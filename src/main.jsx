import React from 'react'
import {
  createRoot
} from 'react-dom/client'
import App from './App.jsx'
import {
  AppProvider
} from './context/AppContext.jsx'
import './styles.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>
)

// Preserve the existing PWA. Register only in production builds so the
// development server and browser checks never serve stale cached assets.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller)
  let refreshing = false

  // When a new worker takes control after an update, reload once so the UI and
  // the cached PDF fonts always match the current code. First installs (with
  // no previous controller) do not reload.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return
    refreshing = true
    window.location.reload()
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(registration => {
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            installing.postMessage({ type: 'SKIP_WAITING' })
          }
        })
      })
    }).catch(() => {
      /* offline support is optional; never block startup */
    })
  })
}
