import { createApp } from 'vue'
import App from './App.vue'
import { isOverlayRoute } from './overlay/params'
import './style.css'

// alternate views, each lazy-loaded:
//  #tune: blind A/B listening page for the sound-design knobs
//  ?overlay / #overlay: transparent now-playing card for OBS (see src/overlay)
const onTune = () => location.hash.startsWith('#tune')
const tune = onTune()
if (tune) void import('./tune/TunePage.vue').then((m) => createApp(m.default).mount('#app'))
else if (isOverlayRoute()) void import('./overlay/Overlay.vue').then((m) => createApp(m.default).mount('#app'))
else createApp(App).mount('#app')
// a link to #tune (or the back button out of it) only changes the hash: switch views with a reload
// (in-page anchors on the lab, such as #results, stay put)
window.addEventListener('hashchange', () => {
  if (tune ? !location.hash : onTune()) location.reload()
})

// offline support: precaching service worker (generated at build time, see vite.config.ts)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[lofigen] service worker registration failed', e))
  })
}
