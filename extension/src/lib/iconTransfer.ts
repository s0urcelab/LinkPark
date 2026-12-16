import { api } from './api'
import { getIcon, hashIcon, putIcon } from './iconDb'
import type { Settings } from './types'

export async function parallel<T>(items: T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  async function worker() {
    while (next < items.length) await task(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker))
}

/** Only publish references confirmed present on this server. */
export async function ensureUploaded(settings: Settings, hashes: string[]): Promise<Set<string>> {
  const unique = [...new Set(hashes)]
  const ready = new Set<string>()
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500)
    const missing = new Set((await api.missingIcons(settings, chunk)).missing)
    await parallel(chunk, async hash => {
      if (missing.has(hash)) {
        const blob = await getIcon(hash)
        if (!blob) return
        try {
          await api.uploadIcon(settings, hash, blob)
        } catch {
          console.warn('图标上传失败，将在下次同步时重试')
          return // Keep this candidate for the next sync.
        }
      }
      ready.add(hash)
    })
  }
  return ready
}

// A visible row can join or jump ahead of the background download queue.
const pending = new Map<string, Promise<void>>()
export function download(settings: Settings, hash: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return Promise.resolve()
  const existing = pending.get(hash)
  if (existing) return existing
  const job = (async () => {
    if (await getIcon(hash)) return
    const blob = await api.downloadIcon(settings, hash)
    if (blob.size > 16384 || await hashIcon(blob) !== hash) {
      console.warn('下载的图标未通过大小或哈希校验')
      return
    }
    await putIcon(hash, blob)
  })().catch(() => console.warn('图标下载失败，将在下次同步时重试')).finally(() => pending.delete(hash))
  pending.set(hash, job)
  return job
}
