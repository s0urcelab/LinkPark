import { api } from '../lib/api'
import { captureIcon, usableFavicon } from '../lib/favicon'
import { iconKeys, pruneIcons } from '../lib/iconDb'
import { download, ensureUploaded, parallel } from '../lib/iconTransfer'
import { makeUpdateOp } from '../lib/ops'
import { getItem, isConfigured, setItem, type IconCandidate } from '../lib/storage'
import { BATCH_SIZE, type SyncEngine } from '../lib/sync'
import type { Bookmark, Settings } from '../lib/types'

export function createIconSync(engine: SyncEngine) {
  let generation = 0
  let running = false
  let requested = false

  // Candidates survive offline edits and worker restarts, separate from the bookmark outbox.
  async function remember(items: IconCandidate[], epoch = generation, onlyMissing = false) {
    if (!items.length) return
    await engine.withLock(async () => {
      if (epoch !== generation) return
      const current = await getItem('iconCandidates')
      const byUrl = new Map(current.map(c => [c.url, c]))
      for (const item of items) {
        if (!onlyMissing || !byUrl.has(item.url)) byUrl.set(item.url, item)
      }
      await setItem('iconCandidates', [...byUrl.values()])
    })
  }

  async function capture(b: Pick<Bookmark, 'url' | 'id' | 'iconHash'>, source?: string) {
    const epoch = generation
    const hash = await captureIcon(b.url, source)
    if (!hash || hash === b.iconHash || epoch !== generation) return
    await remember([{ id: b.id, url: b.url, hash, expected: b.iconHash || '' }], epoch)
    schedule()
  }

  async function publish(settings: Settings, epoch: number) {
    const candidates = await getItem('iconCandidates')
    if (!candidates.length || epoch !== generation) return
    const { cache, pending } = await engine.withLock(async () => ({
      cache: await getItem('cache'),
      pending: [...await getItem('outbox'), ...(await getItem('failed')).flatMap(f => f.ops)],
    }))
    const byUrl = new Map(Object.values(cache.bookmarks).map(b => [b.url, b]))
    const editing = new Set(pending.filter(op => op.entity === 'bookmark').map(op => op.id))
    const finished = new Set<IconCandidate>()
    const updates = []
    for (const c of candidates) {
      if (c.minVersion && cache.version < c.minVersion) continue
      const b = byUrl.get(c.url)
      if (editing.has(c.id ?? b?.id ?? '')) continue
      if (!b || (c.id && c.id !== b.id) || (b.iconHash || '') !== c.expected || b.iconHash === c.hash) {
        finished.add(c)
      } else {
        updates.push({ c, id: b.id })
      }
    }
    if (epoch !== generation) return
    const ready = await ensureUploaded(settings, updates.map(({ c }) => c.hash))
    const confirmed = updates.filter(({ c }) => ready.has(c.hash))
    for (let i = 0; i < confirmed.length; i += BATCH_SIZE) {
      if (epoch !== generation) return
      const batch = confirmed.slice(i, i + BATCH_SIZE)
      await api.postOps(settings, batch.map(({ c, id }) => makeUpdateOp(id, {
        iconHash: c.hash, expectedIconHash: c.expected, expectedUrl: c.url,
      })))
      for (const { c } of batch) finished.add(c)
    }
    // Never drop a newer capture made while the network requests were in flight.
    const done = new Map([...finished].map(c => [c.url, c]))
    await engine.withLock(async () => {
      if (epoch !== generation) return
      const current = await getItem('iconCandidates')
      await setItem('iconCandidates', current.filter(c => {
        const old = done.get(c.url)
        return !old || old.hash !== c.hash || old.id !== c.id || old.expected !== c.expected
      }))
    })
    if (confirmed.length && epoch === generation) await engine.sync()
  }

  async function reconcile(epoch: number) {
    const settings = await getItem('settings')
    if (!isConfigured(settings) || (await getItem('syncState')).status !== 'idle') return
    const bookmarks = Object.values((await getItem('cache')).bookmarks)
    const keep = new Set(bookmarks.flatMap(b => b.iconHash ? [b.iconHash] : []))
    const local = new Set(await iconKeys())
    if (epoch !== generation) return
    const missing = [...keep].filter(h => !local.has(h))
    const publishing = publish(settings, epoch).catch(() => undefined)
    const downloads = parallel(missing, async hash => {
      if (epoch === generation) await download(settings, hash)
    })
    // Only probe local Chrome cache and embedded images, never fetch old remote URLs.
    const day = 86400000
    const maintenance = Date.now() - (await getItem('iconMaintenance')).at > day
    if (maintenance) {
      const known = new Set((await getItem('iconCandidates')).map(c => c.url))
      const legacy = bookmarks.filter(b => !b.iconHash && !known.has(b.url))
      const found: IconCandidate[] = []
      await parallel(legacy, async b => {
        if (epoch !== generation) return
        const hash = await captureIcon(b.url, usableFavicon(b.favicon)).catch(() => undefined)
        if (hash) found.push({ id: b.id, url: b.url, hash, expected: '' })
      })
      await remember(found, epoch, true)
      if (found.length) requested = true
    }
    await Promise.all([downloads, publishing])
    if (maintenance && epoch === generation) {
      for (const c of await getItem('iconCandidates')) keep.add(c.hash)
      for (const b of Object.values((await getItem('cache')).bookmarks)) if (b.iconHash) keep.add(b.iconHash)
      await pruneIcons(keep)
      if (epoch === generation) await setItem('iconMaintenance', { at: Date.now() })
    }
  }

  async function schedule() {
    requested = true
    if (running) return
    running = true
    try {
      while (requested) {
        requested = false
        await reconcile(generation).catch(() => undefined) // Retry on the next successful metadata sync.
      }
    } finally {
      running = false
    }
  }

  async function reset() {
    generation++
    await setItem('iconMaintenance', { at: 0 })
    await engine.withLock(() => setItem('iconCandidates', []))
  }

  function importWriter() {
    const epoch = generation
    return (items: IconCandidate[]) => remember(items, epoch, true)
  }

  return { schedule, reset, importWriter, capture }
}
