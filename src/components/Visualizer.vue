<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { SongPlan } from '../engine/types'
import { renderLabel } from './labelArt'

const props = defineProps<{ analyser: AnalyserNode | null; hue: number; playing: boolean; plan?: SongPlan | null }>()
const canvas = ref<HTMLCanvasElement | null>(null)
let raf = 0
let angle = 0
let speed = 0
let last = performance.now()
const smooth = new Float32Array(96)

// label art: pre-rendered once per song (and on big resizes), cross-faded on song change
interface Label { key: string; plan: SongPlan | null; img: HTMLCanvasElement }
let label: Label | null = null
let prevLabel: Label | null = null
let fadeStart = 0
const FADE_MS = 700
function labelFor(px: number, now: number): void {
  const plan = props.plan ?? null
  const key = plan ? `s${plan.seed}:${plan.title}` : `h${Math.round(props.hue)}`
  if (!label || label.key !== key) {
    prevLabel = label
    fadeStart = now
    label = { key, plan, img: renderLabel(plan, px, props.hue) }
  } else if (Math.abs(label.img.width - px) > px * 0.15) {
    label.img = renderLabel(plan, px, props.hue)
  }
}

function draw(now: number) {
  raf = requestAnimationFrame(draw)
  const c = canvas.value
  if (!c) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = c.clientWidth
  const h = c.clientHeight
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
  }
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now

  // spectrum (log-spaced bands)
  const bands = smooth.length
  if (props.analyser && props.playing) {
    const a = props.analyser
    const data = new Uint8Array(a.frequencyBinCount)
    a.getByteFrequencyData(data)
    const sr = a.context.sampleRate
    for (let i = 0; i < bands; i++) {
      const f0 = 40 * Math.pow(12000 / 40, i / bands)
      const f1 = 40 * Math.pow(12000 / 40, (i + 1) / bands)
      const b0 = Math.floor((f0 / (sr / 2)) * data.length)
      const b1 = Math.max(b0 + 1, Math.floor((f1 / (sr / 2)) * data.length))
      let m = 0
      for (let k = b0; k < b1; k++) m = Math.max(m, data[k])
      const v = Math.pow(m / 255, 1.6)
      smooth[i] += (v - smooth[i]) * (v > smooth[i] ? 0.5 : 0.12)
    }
  } else for (let i = 0; i < bands; i++) smooth[i] *= 0.92

  const target = props.playing ? (2 * Math.PI * 33.3) / 60 : 0
  speed += (target - speed) * Math.min(1, dt * (props.playing ? 1.5 : 0.8))
  angle += speed * dt

  const cx = w / 2
  const cy = h / 2
  const R = Math.min(w, h) * 0.33
  const hue = props.hue

  // halo bars
  for (let i = 0; i < bands * 2; i++) {
    const k = i < bands ? i : bands * 2 - 1 - i
    const v = smooth[k]
    const th = (i / (bands * 2)) * Math.PI * 2 - Math.PI / 2
    const r0 = R * 1.08
    const r1 = r0 + 6 + v * R * 0.55
    g.strokeStyle = `hsla(${hue + k * 0.8}, 85%, ${58 + v * 20}%, ${0.25 + v * 0.75})`
    g.lineWidth = Math.max(1.5, (Math.PI * 2 * r0) / (bands * 2) - 2.2)
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(cx + Math.cos(th) * r0, cy + Math.sin(th) * r0)
    g.lineTo(cx + Math.cos(th) * r1, cy + Math.sin(th) * r1)
    g.stroke()
  }

  // record
  g.save()
  g.translate(cx, cy)
  g.rotate(angle)
  const disc = g.createRadialGradient(0, 0, R * 0.2, 0, 0, R)
  disc.addColorStop(0, '#16141c')
  disc.addColorStop(1, '#0b0a0f')
  g.fillStyle = disc
  g.beginPath()
  g.arc(0, 0, R, 0, Math.PI * 2)
  g.fill()
  // grooves
  for (let r = R * 0.42; r < R * 0.97; r += 3.2) {
    g.strokeStyle = `rgba(255,255,255,${0.025 + 0.02 * Math.sin(r * 0.7)})`
    g.lineWidth = 1
    g.beginPath()
    g.arc(0, 0, r, 0, Math.PI * 2)
    g.stroke()
  }
  // sheen
  g.fillStyle = 'rgba(255,255,255,0.05)'
  g.beginPath()
  g.moveTo(0, 0)
  g.arc(0, 0, R * 0.97, -0.35, 0.35)
  g.fill()
  g.beginPath()
  g.moveTo(0, 0)
  g.arc(0, 0, R * 0.97, Math.PI - 0.35, Math.PI + 0.35)
  g.fill()
  // label (pre-rendered; cross-fades and grows in on song change)
  const lr = R * 0.37
  labelFor(lr * 2 * dpr, now)
  const t = prevLabel ? Math.min(1, (now - fadeStart) / FADE_MS) : 1
  if (t >= 1) prevLabel = null
  const e = t * t * (3 - 2 * t)
  if (prevLabel) {
    g.drawImage(prevLabel.img, -lr, -lr, lr * 2, lr * 2)
  }
  const s = prevLabel ? 0.9 + 0.1 * e : 1
  g.globalAlpha = e
  g.drawImage(label!.img, -lr * s, -lr * s, lr * 2 * s, lr * 2 * s)
  g.globalAlpha = 1
  g.restore()
}

onMounted(() => (raf = requestAnimationFrame(draw)))
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <canvas ref="canvas" class="viz" aria-hidden="true"></canvas>
</template>

<style scoped>
.viz {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
