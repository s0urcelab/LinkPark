import { api } from '../lib/api'
import { captureIcon, usableFavicon } from '../lib/favicon'
import { iconKeys, pruneIcons } from '../lib/iconDb'
import { download, ensureUploaded, parallel } from '../lib/iconTransfer'
import { makeStashUpdateOp, makeUpdateOp } from '../lib/ops'
import { getItem, isConfigured, setItem, stashIconKey, type IconCandidate } from '../lib/storage'
import { BATCH_SIZE, type SyncEngine } from '../lib/sync'
import type { Bookmark, Cache, Op, Settings, StashItem, StashUpdatePayload } from '../lib/types'

// Stash candidates follow a URL across moves; bookmark candidates retain their ID guard.
const key = (c: IconCandidate) => c.stash ? stashIconKey(c.url, c.expected) : 'bookmark:' + c.url

function links(cache: Cache) {
  return [...Object.values(cache.bookmarks), ...Object.values(cache.stashes ?? {}).flatMap(s => s.items)]
}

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
      const byUrl = new Map(current.map(c => [key(c), c]))
      for (const item of items) {
        if (!onlyMissing || !byUrl.has(key(item))) byUrl.set(key(item), item)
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

  async function captureStash(items: StashItem[], sources: Map<string, string | undefined>) {
    const epoch = generation
    const found: IconCandidate[] = []
    const unique = new Map<string, StashItem[]>()
    for (const item of items) {
      if (!unique.has(item.url)) unique.set(item.url, [])
      unique.get(item.url)!.push(item)
    }
    await parallel([...unique], async ([url, matches]) => {
      if (epoch !== generation) return
      const hash = await captureIcon(url, sources.get(url)).catch(() => undefined)
      if (!hash) {
        console.debug('暂存图标采集未取得可用图片')
        return
      }
      for (const { iconHash } of matches) {
        if (hash !== iconHash) found.push({ stash: true, url, hash, expected: iconHash || '' })
      }
    })
    await remember(found, epoch)
    if (found.length) void schedule()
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
    const updates: { c: IconCandidate; id: string }[] = []
    const groups = new Map<string, Set<string>>()
    for (const s of Object.values(cache.stashes ?? {})) {
      for (const item of s.items) {
        const k = stashIconKey(item.url, item.iconHash)
        if (!groups.has(k)) groups.set(k, new Set())
        groups.get(k)!.add(s.id)
      }
    }
    const editingStash = new Set(pending.flatMap(op => op.entity === 'stash' && op.type !== 'delete'
      ? op.payload.items?.map(i => i.url) ?? [] : []))
    for (const c of candidates) {
      if (c.minVersion && cache.version < c.minVersion) continue
      if (c.stash) {
        if (editingStash.has(c.url)) continue
        const ids = groups.get(key(c))
        if (!ids) finished.add(c)
        else for (const id of ids) updates.push({ c, id })
        continue
      }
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
    const ops: Op[] = []
    const patches = new Map<string, NonNullable<StashUpdatePayload['icons']>>()
    for (const { c, id } of confirmed) {
      if (c.stash) {
        if (!patches.has(id)) patches.set(id, [])
        patches.get(id)!.push({ url: c.url, expectedIconHash: c.expected, iconHash: c.hash })
      } else {
        ops.push(makeUpdateOp(id, { iconHash: c.hash, expectedIconHash: c.expected, expectedUrl: c.url }))
      }
      finished.add(c)
    }
    for (const [id, icons] of patches) ops.push(makeStashUpdateOp(id, { icons }))
    // A single stash patch can contain 1000 URLs. Limit bytes as well as op count.
    let batch: Op[] = []
    let bytes = 0
    for (const op of ops) {
      const size = new Blob([JSON.stringify(op)]).size
      if (batch.length && (batch.length >= BATCH_SIZE || bytes + size > (12 << 20))) {
        if (epoch !== generation) return
        await api.postOps(settings, batch)
        batch = []
        bytes = 0
      }
      batch.push(op)
      bytes += size
    }
    if (epoch !== generation) return
    if (batch.length) await api.postOps(settings, batch)
    // Never drop a newer capture made while the network requests were in flight.
    const done = new Map([...finished].map(c => [key(c), c]))
    await engine.withLock(async () => {
      if (epoch !== generation) return
      const current = await getItem('iconCandidates')
      await setItem('iconCandidates', current.filter(c => {
        const old = done.get(key(c))
        return !old || old.hash !== c.hash || old.id !== c.id || old.expected !== c.expected
      }))
    })
    if (confirmed.length && epoch === generation) await engine.sync()
  }

  async function reconcile(epoch: number) {
    const settings = await getItem('settings')
    if (!isConfigured(settings) || (await getItem('syncState')).status !== 'idle') return
    const cache = await getItem('cache')
    const bookmarks = Object.values(cache.bookmarks)
    const keep = new Set(links(cache).flatMap(b => b.iconHash ? [b.iconHash] : []))
    const local = new Set(await iconKeys())
    if (epoch !== generation) return
    const missing = [...keep].filter(h => !local.has(h))
    // Reuse exact matches on every sync without probing Chrome for each URL.
    const available = new Map(links(cache).filter(i => i.iconHash).map(i => [i.url, i.iconHash]))
    const known = new Set((await getItem('iconCandidates')).map(key))
    const missingUrls = new Set(Object.values(cache.stashes ?? {}).flatMap(s =>
      s.items.filter(i => !i.iconHash && !known.has(stashIconKey(i.url))).map(i => i.url)))
    const direct: IconCandidate[] = []
    for (const url of missingUrls) {
      const hash = available.get(url)
      if (!hash) continue
      direct.push({ stash: true, url, hash, expected: '' })
      missingUrls.delete(url)
    }
    await remember(direct, epoch, true)
    const publishing = publish(settings, epoch).catch(() => console.warn('图标同步失败，将在下次同步时重试'))
    const downloads = parallel(missing, async hash => {
      if (epoch === generation) await download(settings, hash)
    })
    // Only probe local Chrome cache and embedded images, never fetch old remote URLs.
    const day = 86400000
    const last = await getItem('iconMaintenance')
    const maintenance = Date.now() - last.at > day
    const backfill = maintenance || last.stashVersion !== 1
    if (backfill) {
      const legacy = maintenance ? bookmarks.filter(b => !b.iconHash && !known.has('bookmark:' + b.url)) : []
      const found: IconCandidate[] = []
      await parallel(legacy, async b => {
        if (epoch !== generation) return
        const hash = await captureIcon(b.url, usableFavicon(b.favicon)).catch(() => undefined)
        if (hash) found.push({ id: b.id, url: b.url, hash, expected: '' })
      })
      for (const c of found) available.set(c.url, c.hash)
      const legacyIcons = new Map(bookmarks.filter(b => b.favicon).map(b => [b.url, b.favicon]))
      await parallel([...missingUrls], async url => {
        if (epoch !== generation) return
        const hash = available.get(url) || await captureIcon(url, usableFavicon(legacyIcons.get(url))).catch(() => undefined)
        if (hash) found.push({ stash: true, url, hash, expected: '' })
      })
      await remember(found, epoch, true)
      if (found.length) requested = true
    }
    await Promise.all([downloads, publishing])
    if (maintenance && epoch === generation) {
      for (const c of await getItem('iconCandidates')) keep.add(c.hash)
      for (const b of links(await getItem('cache'))) if (b.iconHash) keep.add(b.iconHash)
      for (const op of [...await getItem('outbox'), ...(await getItem('failed')).flatMap(f => f.ops)]) {
        if (op.entity !== 'stash' || op.type === 'delete') continue
        for (const item of op.payload.items ?? []) if (item.iconHash) keep.add(item.iconHash)
      }
      await pruneIcons(keep)
    }
    if (backfill && epoch === generation) {
      await setItem('iconMaintenance', { at: maintenance ? Date.now() : last.at, stashVersion: 1 })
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

  return { schedule, reset, importWriter, capture, captureStash, remember }
}
