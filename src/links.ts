// Share links, carried in the URL hash (no server):
//   #<base64url JSON>      a playlist: settings + seed (the original share link format)
//   #s=<z|j><base64url>    one exact song: the same settings plus its full SongPlan,
//                          deflated when the browser has CompressionStream (z) or plain JSON (j)
// Pure helpers, shared by the app (store.ts) and the embeddable player (embed.ts).
import { STYLE_MAP } from './engine/styles'
import type { FxSettings, GenSettings, SongPlan } from './engine/types'

export interface SharePayload {
  gen?: GenSettings
  fx?: FxSettings
  seed?: number
  vinylAuto?: boolean
  scene?: string | null
}
export interface SongPayload extends SharePayload {
  plan: SongPlan
}

const toB64url = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}

export function encodeShare(p: SharePayload): string {
  return toB64url(new TextEncoder().encode(JSON.stringify(p)))
}

export function decodeShare(h: string): SharePayload | null {
  try {
    const v = JSON.parse(new TextDecoder().decode(fromB64url(h)))
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

export async function encodeSong(p: SongPayload): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(p))
  if (typeof CompressionStream !== 'undefined') {
    try {
      return 's=z' + toB64url(await through(json, new CompressionStream('deflate-raw')))
    } catch {
      /* fall through to plain JSON */
    }
  }
  return 's=j' + toB64url(json)
}

/** enough of a SongPlan to render it */
export function validPlan(p: unknown): p is SongPlan {
  const q = p as SongPlan
  return !!q && typeof q === 'object' && typeof q.seed === 'number' && typeof q.bpm === 'number' && q.style in STYLE_MAP && Array.isArray(q.sections) && Array.isArray(q.progA)
}

export async function decodeSong(h: string): Promise<SongPayload | null> {
  if (!h.startsWith('s=')) return null
  try {
    const bytes = fromB64url(h.slice(3))
    const json = h[2] === 'z' ? await through(bytes, new DecompressionStream('deflate-raw')) : bytes
    const v = JSON.parse(new TextDecoder().decode(json)) as SongPayload
    return validPlan(v?.plan) ? v : null
  } catch {
    return null
  }
}

/** read a location hash (without '#'): a song link, a playlist link, or nothing */
export async function readHash(h: string): Promise<{ share: SharePayload | null; plan: SongPlan | null }> {
  if (!h) return { share: null, plan: null }
  if (h.startsWith('s=')) {
    const s = await decodeSong(h)
    if (!s) return { share: null, plan: null }
    const { plan, ...share } = s
    return { share, plan }
  }
  return { share: decodeShare(h), plan: null }
}
