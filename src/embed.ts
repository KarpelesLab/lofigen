// Embeddable mini player (embed.html): play/pause, title, style, a small
// visualizer and a link back to the full site. Takes the same hash as the app:
// a playlist share link (#<settings>) or a song link (#s=...).
import { createApp } from 'vue'
import Embed from './Embed.vue'
import { readHash } from './links'
import './style.css'

const hash = location.hash.slice(1)
createApp(Embed, { link: await readHash(hash), hash }).mount('#app')
