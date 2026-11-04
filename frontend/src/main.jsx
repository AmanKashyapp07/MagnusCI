import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
// Remove registrations/cache entries left by older local dashboard builds.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(
    registrations.filter(registration => {
      const scope = new URL(registration.scope);
      return scope.origin === window.location.origin &&
        (scope.pathname === '/' || scope.pathname.startsWith('/ci/'));
    }).map(registration => registration.unregister()),
  )).catch(error => console.warn('Could not clear old local service worker:', error));
}
if ('caches' in window) {
  caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith('magnus-') || name.startsWith('workbox-precache'))
    .map(name => caches.delete(name)),
  )).catch(error => console.warn('Could not clear old local asset caches:', error));
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

