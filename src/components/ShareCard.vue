<script setup lang="ts">
import { ref } from 'vue'
import type { SongPlan } from '../engine/types'
import { shareLink } from '../store'
import { cardBlob, cardFileName, renderCard } from './cardArt'

const props = defineProps<{ plan: SongPlan | null; seed: number }>()
const dlg = ref<HTMLDialogElement | null>(null)
const url = ref('')
const status = ref('')
let blob: Blob | null = null
let file: File | null = null
let link = ''
let shown: SongPlan | null = null
let shownSeed = -1
const canShareFiles = ref(false)

async function copyLink(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link)
    return true
  } catch {
    return false
  }
}

async function open() {
  const plan = props.plan
  if (!plan) return
  link = shareLink(props.seed)
  const copied = copyLink() // while the click still counts as a user gesture
  if (shown !== plan || shownSeed !== props.seed || !blob) {
    shown = plan
    shownSeed = props.seed
    blob = await cardBlob(renderCard(plan, props.seed))
    file = new File([blob], cardFileName(plan), { type: 'image/png' })
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = URL.createObjectURL(blob)
  }
  canShareFiles.value = !!navigator.canShare?.({ files: [file!] })
  status.value = (await copied) ? 'share link copied to the clipboard' : ''
  dlg.value?.showModal()
}

function download() {
  if (!blob || !shown) return
  const a = document.createElement('a')
  a.href = url.value
  a.download = cardFileName(shown)
  a.click()
}

async function share() {
  if (!file || !shown) return
  try {
    await navigator.share({ files: [file], title: `${shown.title} · lofigen`, text: `Now playing on lofigen: ${shown.title} (${shown.styleName}) ${link}` })
  } catch (e) {
    if ((e as Error).name !== 'AbortError') download()
  }
}

async function copy() {
  status.value = (await copyLink()) ? 'share link copied to the clipboard' : 'could not access the clipboard'
}
</script>

<template>
  <button class="btn small ghost" :disabled="!plan" title="Make a shareable image of the song that's playing" @click="open">now playing card</button>
  <dialog ref="dlg" class="card-dlg" @click.self="dlg?.close()">
    <form method="dialog" class="card-box">
      <img v-if="url" :src="url" width="1200" height="630" alt="Now playing card" />
      <div class="row">
        <button v-if="canShareFiles" type="button" class="btn" @click="share">share…</button>
        <button type="button" class="btn" @click="download">download PNG</button>
        <button type="button" class="btn ghost" @click="copy">copy link</button>
        <span class="status">{{ status }}</span>
        <button class="btn ghost close" aria-label="Close">close</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.card-dlg {
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--ink-2);
  color: var(--paper);
  width: min(920px, calc(100vw - 24px));
  max-width: none;
}
.card-dlg::backdrop {
  background: rgba(8, 7, 12, 0.72);
  backdrop-filter: blur(3px);
}
.card-box {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
img {
  width: 100%;
  height: auto;
  border-radius: 10px;
  display: block;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.status {
  color: var(--paper-dim);
  font-size: 13px;
}
.close {
  margin-left: auto;
}
</style>
