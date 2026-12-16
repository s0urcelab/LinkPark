import { hashIcon, putIcon } from './iconDb.ts'

/**
 * Chrome serves a generic globe when a page has no cached favicon. Comparing against
 * that image (probed once per size) tells a real icon from the placeholder, so a dead
 * site can still show the copy saved at import time.
 */

/** A 32px PNG data URL fits comfortably; anything larger is dropped instead of truncated. */
export const MAX_FAVICON_LEN = 65536

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/]+={0,2}$/i

/** A URL Chrome has never visited, so `/_favicon/` answers with the default globe. */
const PROBE_URL = 'https://favicon.invalid/'

const CAPTURE_SIZE = 32

export type FaviconSource = 'cache' | 'stored'

/** Keeps a compact raster data URL. Remote URLs and anything else are discarded. */
export function usableFavicon(raw?: string): string {
  if (!raw) return ''
  const s = raw.replace(/\s+/g, '')
  if (s.length > MAX_FAVICON_LEN || !DATA_IMAGE.test(s)) return ''
  return s
}

/** Live cache when Chrome has a real icon; the stored copy only when it has the globe. */
export function chooseFavicon(page: Uint8Array | null, fallback: Uint8Array | null): FaviconSource {
  if (!page || !fallback || page.length !== fallback.length) return 'cache'
  for (let i = 0; i < page.length; i++) if (page[i] !== fallback[i]) return 'cache'
  return 'stored'
}

export function faviconCacheURL(pageUrl: string, size: number): string {
  return `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`
}

async function fetchIcon(pageUrl: string, size: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | null> {
  try {
    const res = await fetch(faviconCacheURL(pageUrl, size))
    if (!res.ok) return null
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (!bytes.length) return null
    const mime = (res.headers.get('content-type') ?? 'image/png').split(';')[0].trim().toLowerCase()
    return { bytes, mime: mime.startsWith('image/') ? mime : 'image/png' }
  } catch {
    return null
  }
}

const defaultIcon = new Map<number, Promise<Uint8Array | null>>()

function globe(size: number): Promise<Uint8Array | null> {
  let pending = defaultIcon.get(size)
  if (!pending) {
    pending = fetchIcon(PROBE_URL, size).then((icon) => icon?.bytes ?? null)
    defaultIcon.set(size, pending)
    void pending.then(bytes => { if (!bytes) defaultIcon.delete(size) })
  }
  return pending
}

function hostname(url: string) {
  try {
    const page = new URL(url)
    return ['https:', 'http:'].includes(page.protocol) ? page.hostname : ''
  } catch { return '' }
}

export function indexIcons(links: { url: string; iconHash?: string; favicon?: string }[]) {
  const exact = new Map<string, string>()
  const stored = new Map<string, string>()
  const hosts = new Map<string, string>()
  for (const { url, iconHash, favicon } of links) {
    if (favicon) stored.set(url, usableFavicon(favicon))
    if (!iconHash) continue
    if (!exact.has(url)) exact.set(url, iconHash)
    const host = hostname(url)
    if (host && !hosts.has(host)) hosts.set(host, iconHash)
  }
  return { exact, stored, hostHash: (url: string) => hosts.get(hostname(url)) }
}

const choice = new Map<string, FaviconSource>()

/** Which image to show: Chrome's cache, unless it only has the globe and a copy was stored. */
export async function pickFaviconSrc(pageUrl: string, stored: string, size: number): Promise<string> {
  const cacheSrc = faviconCacheURL(pageUrl, size)
  const key = `${size}\n${pageUrl}`
  const prev = choice.get(key)
  if (prev === 'cache') return cacheSrc
  if (prev === 'stored') return stored
  const [icon, def] = await Promise.all([fetchIcon(pageUrl, size), globe(size)])
  if (!icon) return stored
  if (!def) return cacheSrc
  const src = chooseFavicon(icon.bytes, def)
  choice.set(key, src)
  return src === 'stored' ? stored : cacheSrc
}

const MAX_SOURCE_BYTES = 1024 * 1024

async function sourceBlob(source: string): Promise<Blob | undefined> {
  if (source.length > 2 * MAX_SOURCE_BYTES) return
  const url = new URL(source)
  if (url.protocol === 'data:') {
    if (!source.slice(0, 11).toLowerCase().startsWith('data:image/')) return
  } else {
    if (!['http:', 'https:'].includes(url.protocol)) return
    const origins = [url.protocol + '//' + url.hostname + '/*']
    if (!await chrome.permissions.contains({ origins })) return
  }
  const response = await fetch(url.href, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000),
  })
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_SOURCE_BYTES) return
  const blob = await response.blob()
  if (blob.size && blob.size <= MAX_SOURCE_BYTES) return blob
}

async function normalizeIcon(blob: Blob): Promise<Blob | undefined> {
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = new OffscreenCanvas(CAPTURE_SIZE, CAPTURE_SIZE)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = CAPTURE_SIZE / Math.max(bitmap.width, bitmap.height)
    const width = bitmap.width * scale
    const height = bitmap.height * scale
    ctx.drawImage(bitmap, (CAPTURE_SIZE - width) / 2, (CAPTURE_SIZE - height) / 2, width, height)
    const png = await canvas.convertToBlob({ type: 'image/png' })
    if (png.size && png.size <= 16 * 1024) return png
  } finally {
    bitmap.close()
  }
}

/** Worker-safe: never guess a remote icon URL or request new permissions. */
export async function captureIcon(url: string, source?: string): Promise<string | undefined> {
  const [cached, def] = await Promise.all([fetchIcon(url, CAPTURE_SIZE), globe(CAPTURE_SIZE)])
  let png: Blob | undefined
  if (cached && def && chooseFavicon(cached.bytes, def) === 'cache') {
    png = await normalizeIcon(new Blob([cached.bytes], { type: cached.mime })).catch(() => undefined)
  }
  if (!png && source) {
    const blob = await sourceBlob(source).catch(() => undefined)
    if (blob && chooseFavicon(new Uint8Array(await blob.arrayBuffer()), def) === 'cache') {
      png = await normalizeIcon(blob).catch(() => undefined)
    }
  }
  if (!png) return
  const hash = await hashIcon(png)
  await putIcon(hash, png)
  return hash
}
