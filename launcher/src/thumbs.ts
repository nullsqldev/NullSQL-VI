/** Small copies of the screenshots, so a tile never decodes a full-resolution PNG twice.
 * Each one is made once, kept in the webview's cache and reused on the next start. */
import { convertFileSrc } from '@tauri-apps/api/core'

interface Source { name: string; path: string; bytes: number; takenMs: number }

const STORE = 'screenshot-thumbs-v1'
const WIDTH = 480
const PARALLEL = 2
const ready = new Map<string, string>()
const queue: (() => Promise<void>)[] = []
let running = 0
let observer: IntersectionObserver | undefined

const keyOf = (shot: Source) => `${shot.name}|${shot.takenMs}|${shot.bytes}`
const requestOf = (key: string) => `/thumb/${encodeURIComponent(key)}`
const attr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** The attributes of a thumbnail <img>. `mountThumbs` fills in those that are not ready yet. */
export function thumbAttributes(shot: Source): string {
  const key = keyOf(shot)
  const url = ready.get(key)
  return url ? `src="${attr(url)}"` : `data-thumb="${attr(shot.path)}" data-thumb-key="${attr(key)}"`
}

async function make(path: string): Promise<Blob> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.src = convertFileSrc(path)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(WIDTH, image.naturalWidth)
  canvas.height = Math.max(1, Math.round(image.naturalHeight * canvas.width / image.naturalWidth))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no canvas')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('no image')), 'image/webp', 0.84))
}

async function load(image: HTMLImageElement): Promise<void> {
  const { thumb: path, thumbKey: key } = image.dataset
  if (!path || !key || !image.isConnected) return
  try {
    if (!ready.has(key)) {
      const store = await caches.open(STORE).catch(() => undefined)
      let blob = await (await store?.match(requestOf(key)))?.blob()
      if (!blob) {
        blob = await make(path)
        await store?.put(requestOf(key), new Response(blob)).catch(() => {})
      }
      ready.set(key, URL.createObjectURL(blob))
    }
    image.src = ready.get(key)!
  } catch {
    image.src = convertFileSrc(path)
  }
}

function pump(): void {
  while (running < PARALLEL && queue.length) {
    running++
    void queue.shift()!().finally(() => { running--; pump() })
  }
}

/** Load the thumbnails of the page as they come into view, a few at a time. */
export function mountThumbs(root: ParentNode | null | undefined): void {
  observer?.disconnect()
  observer = new IntersectionObserver((entries, self) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue
      self.unobserve(target)
      queue.push(() => load(target as HTMLImageElement))
    }
    pump()
  }, { rootMargin: '200px' })
  root?.querySelectorAll('img[data-thumb]').forEach(image => observer!.observe(image))
}

/** Drop the copies of screenshots that no longer exist. */
export async function pruneThumbs(shots: Source[]): Promise<void> {
  const keep = new Set(shots.map(keyOf))
  for (const [key, url] of ready) {
    if (keep.has(key)) continue
    URL.revokeObjectURL(url)
    ready.delete(key)
  }
  try {
    const store = await caches.open(STORE)
    const wanted = new Set([...keep].map(key => new URL(requestOf(key), location.href).href))
    for (const request of await store.keys()) if (!wanted.has(request.url)) await store.delete(request)
  } catch { /* The cache only saves time. */ }
}
