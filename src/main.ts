import { createApp } from 'vue'
import App from './App.vue'
import { isOverlayRoute } from './overlay/params'
import './style.css'

// alternate views, each lazy-loaded:
//  #tune: blind A/B listening page for the sound-design knobs
//  ?overlay / #overlay: transparent now-playing card for OBS (see src/overlay)
if (location.hash.startsWith('#tune')) void import('./tune/TunePage.vue').then((m) => createApp(m.default).mount('#app'))
else if (isOverlayRoute()) void import('./overlay/Overlay.vue').then((m) => createApp(m.default).mount('#app'))
else createApp(App).mount('#app')

// offline support: precaching service worker (generated at build time, see vite.config.ts)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[lofigen] service worker registration failed', e))
  })
}
