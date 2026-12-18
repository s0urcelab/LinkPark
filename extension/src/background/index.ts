import { createIconSync } from './icons'
import { download } from '../lib/iconTransfer'
import { api } from '../lib/api'
import { libraryTagNames } from '../lib/autotag'
import { tagKey, UNTAGGED, UNTAGGED_LABEL } from '../lib/tags'
import { suggestBookmarkTags } from '../lib/geminiTags'
import { chunkImport, rankImport, type ImportPlan } from '../lib/importer'
import type { AddResult, Message, Reply, StashResult } from '../lib/messages'
import { omniboxResult } from '../lib/omnibox'
import { buildState, countVisits, findByUrl, makeCreateOp, makeDeleteOp, makeStashCreateOp, makeUpdateOp, rankForTags, type SortKey } from '../lib/ops'
import { stashItemsFromTabs, TABS_PERMISSION } from '../lib/stash'
import { getItem, isAiConfigured, isConfigured, patchItem, setItem } from '../lib/storage'
import { createSyncEngine } from '../lib/sync'
import { describeSync, type SyncTone } from '../lib/syncStatus'
import type { UpdatePayload } from '../lib/types'

const MENU_PAGE = 'linkpark-add-page'
const MENU_ADD_TAB = 'linkpark-add-tab'
const MENU_STASH_TAB = 'linkpark-stash-tab'
const MENU_STASH = 'linkpark-stash-window'
const MENU_SYNC = 'linkpark-sync-now'
const RETRY_ALARM = 'linkpark-retry'
const PERIODIC_ALARM = 'linkpark-periodic'
// chrome.alarms cannot fire sooner than 30s; shorter backoffs use a timer while the worker is alive.
const MIN_ALARM_MS = 30_000
const IMPORT_CHUNK = 1000
const IMPORT_CHUNK_BYTES = 8 << 20

let retryTimer: ReturnType<typeof setTimeout> | undefined
let omniboxSeq = 0
let visitCache: { at: number; counts: Map<string, number> } | undefined

const engine = createSyncEngine({
  get: getItem,
  set: setItem,
  api,
  scheduleRetry(delay) {
    clearTimeout(retryTimer)
    if (delay < MIN_ALARM_MS) retryTimer = setTimeout(() => void engine.sync(), delay)
    chrome.alarms.create(RETRY_ALARM, { when: Date.now() + Math.max(delay, MIN_ALARM_MS) })
  },
  cancelRetry() {
    clearTimeout(retryTimer)
    void chrome.alarms.clear(RETRY_ALARM)
  },
  onChange: () => void updateBadge(),
  afterSync: () => void icons.schedule(),
})
const icons = createIconSync(engine)

// ---------- badge ----------

let flashing = false

const TONE_COLORS: Record<SyncTone, string> = {
  ok: '#4f46e5',
  busy: '#4f46e5',
  warn: '#d97706',
  error: '#dc2626',
}

/** The toolbar icon is the sync status indicator: badge for state, tooltip for details. */
async function updateBadge(): Promise<void> {
  const [outbox, failed, state, settings] = await Promise.all([getItem('outbox'), getItem('failed'), getItem('syncState'), getItem('settings')])
  const configured = isConfigured(settings)
  const { label, tone } = describeSync({ configured, state, pending: outbox.length, failed: failed.length })

  const lines = [`LinkPark · ${label}`]
  if (state.lastError && tone !== 'ok') lines.push(state.lastError)
  if (configured && state.lastSyncAt) lines.push(`上次同步：${new Date(state.lastSyncAt).toLocaleString()}`)
  if (state.notice) lines.push(state.notice)
  if (!configured) lines.push('右键点击图标打开设置')
  await chrome.action.setTitle({ title: lines.join('\n') })

  if (flashing) return
  let text = ''
  if (!configured) text = '?'
  else if (tone === 'error') text = '!'
  else if (outbox.length > 0) text = outbox.length > 99 ? '99+' : String(outbox.length)
  await setBadge(text, TONE_COLORS[tone])
}

async function setBadge(text: string, color: string): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color })
  await chrome.action.setBadgeText({ text })
}

async function flash(text: string, color: string): Promise<void> {
  flashing = true
  await setBadge(text, color)
  setTimeout(() => {
    flashing = false
    void updateBadge()
  }, 1500)
}

// ---------- actions ----------

let syncTimer: ReturnType<typeof setTimeout> | undefined

/** Coalesces bursts of edits into one batch. */
function syncSoon(): void {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => void engine.sync(), 300)
}

async function addBookmark(input: { iconHash?: string; url: string; title: string; favicon?: string; tags?: string[] }): Promise<AddResult> {
  const settings = await getItem('settings')
  if (!isConfigured(settings)) {
    await chrome.runtime.openOptionsPage()
    return { status: 'unconfigured' }
  }
  const url = input.url.trim()
  if (!url) throw new Error('链接为空')
  const { bookmarks } = buildState(await getItem('cache'), await getItem('outbox'))
  const existing = findByUrl(bookmarks, url)
  if (existing) {
    void icons.capture(existing, input.favicon).catch(() => undefined)
    return { status: 'exists', id: existing.id }
  }

  const title = input.title.trim() || url
  const op = makeCreateOp({ tags: input.tags, url, title, rank: rankForTags(bookmarks, input.tags ?? []) })
  await engine.enqueue(op)
  if (input.iconHash) {
    await icons.remember([{ id: op.id, url, hash: input.iconHash, expected: '' }])
  } else {
    void icons.capture({ id: op.id, url }, input.favicon).catch(() => undefined)
  }
  syncSoon()
  await flash('+', '#16a34a')
  // Callers that already chose tags (or a later edit) are left alone; see autotagNewBookmark.
  if (!input.tags?.length) void autotagNewBookmark(op.id, { url, title })
  return { status: 'added', id: op.id }
}

/** A bookmark filed out of "未分类" moves next to its new tag; later tag edits keep its place. */
async function updateBookmark(id: string, patch: UpdatePayload): Promise<void> {
  if (patch.tags?.length && patch.rank === undefined) {
    const { bookmarks } = buildState(await getItem('cache'), await getItem('outbox'))
    const cur = bookmarks.find((b) => b.id === id)
    if (cur && cur.tags.length === 0) {
      patch = { ...patch, rank: rankForTags(bookmarks.filter((b) => b.id !== id), patch.tags) }
    }
  }
  const { favicon, ...fields } = patch
  if (fields.url) {
    const url = fields.url.trim()
    const current = (await getItem('cache')).bookmarks[id]
    await engine.enqueue(makeUpdateOp(id, fields))
    void icons.capture({ id, url, iconHash: current?.url === url ? current.iconHash : '' }, favicon).catch(() => undefined)
  } else {
    await engine.enqueue(makeUpdateOp(id, fields))
  }
  syncSoon()
}

/**
 * Tags a bookmark just created without tags. Runs after the save, and does not
 * write if the bookmark already has tags by the time the model answers.
 */
async function autotagNewBookmark(id: string, page: { url: string; title: string }): Promise<void> {
  try {
    const settings = await getItem('settings')
    if (!isAiConfigured(settings)) return
    const view = buildState(await getItem('cache'), await getItem('outbox'))
    const library = libraryTagNames(view.bookmarks, view.tags)
    const reserved = new Set([tagKey(UNTAGGED_LABEL)])
    const custom = view.tags[UNTAGGED]?.label
    if (custom) reserved.add(tagKey(custom))
    const tags = (
      await suggestBookmarkTags({ base: settings.aiUrl, key: settings.aiKey, title: page.title, url: page.url, library })
    ).filter((t) => !reserved.has(tagKey(t)))
    if (!tags.length) return
    const current = buildState(await getItem('cache'), await getItem('outbox')).bookmarks.find((b) => b.id === id)
    if (!current || current.tags.length > 0) return
    await updateBookmark(id, { tags })
  } catch (e) {
    console.warn('自动打标签失败', e instanceof Error ? e.message : e)
  }
}

async function stashWindow(windowId: number): Promise<StashResult> {
  return stashTabs(await chrome.tabs.query({ windowId }))
}

async function stashTabs(tabs: chrome.tabs.Tab[]): Promise<StashResult> {
  const settings = await getItem('settings')
  if (!isConfigured(settings)) {
    await chrome.runtime.openOptionsPage()
    return { status: 'unconfigured' }
  }
  const items = stashItemsFromTabs(tabs)
  if (items.length === 0) return { status: 'empty' }
  const byUrl = new Map(Object.values((await getItem('cache')).bookmarks).map(b => [b.url, b]))
  for (const item of items) item.iconHash = byUrl.get(item.url)?.iconHash
  await engine.enqueue(makeStashCreateOp(items))
  const sources = new Map(tabs.map(t => [t.url ?? '', t.favIconUrl]))
  void icons.captureStash(items, sources).catch(() => undefined)
  syncSoon()
  return { status: 'stashed', count: items.length }
}

async function runImport(plan: ImportPlan): Promise<{ imported: number; skipped: number }> {
  const rememberImport = icons.importWriter()
  const settings = await getItem('settings')
  if (!isConfigured(settings)) throw new Error('请先配置服务端')
  const view = buildState(await getItem('cache'), await getItem('outbox'))
  const tagRanks = Object.values(view.tags).map((t) => t.rank).filter(Boolean).sort()
  const { items, tags } = rankImport(plan, {
    lastBookmarkRank: view.bookmarks.at(-1)?.rank,
    firstTagRank: tagRanks[0],
    lastTagRank: tagRanks.at(-1),
  })
  let imported = 0
  let skipped = 0
  const chunks = items.length ? chunkImport(items, IMPORT_CHUNK, IMPORT_CHUNK_BYTES) : [[]]
  for (const [i, chunk] of chunks.entries()) {
    const metadata = chunk.map(({ iconHash, favicon, ...item }) => item)
    const res = await api.import(settings, metadata, i === 0 ? tags : [])
    await rememberImport(chunk.flatMap(({ url, iconHash }) => iconHash ? [{ url, hash: iconHash, expected: '', minVersion: res.version }] : []))
    imported += res.imported
    skipped += res.skipped
  }
  // Stashes list newest first; stepping the timestamps back keeps folder order top-down.
  const now = Date.now()
  for (const [i, s] of plan.stashes.entries()) {
    const metadata = s.items.map(({ url, title }) => ({ url, title }))
    await engine.enqueue(makeStashCreateOp(metadata, s.name, now - i))
    await rememberImport(s.items.flatMap(({ url, iconHash }) => iconHash ? [{ stash: true, url, hash: iconHash, expected: '' }] : []))
  }
  await patchItem('onboarding', { importDone: true })
  await engine.sync({ full: true })
  return { imported, skipped }
}

async function handle(msg: Message): Promise<unknown> {
  switch (msg.type) {
    case 'iconPriority': {
      const settings = await getItem('settings')
      if (isConfigured(settings)) await download(settings, msg.hash)
      return
    }
    case 'add':
      return addBookmark(msg)
    case 'update':
      return updateBookmark(msg.id, msg.patch)
    case 'delete':
      await engine.enqueue(makeDeleteOp(msg.id))
      syncSoon()
      return
    case 'ops':
      for (const op of msg.ops) {
        if (op.entity === 'stash' && op.type === 'create') {
          // A bookmark can still have an offline candidate when it moves to the stash.
          const items = op.payload.items.map(({ url, title }) => ({ url, title }))
          await engine.enqueue({ ...op, payload: { ...op.payload, items } })
          await icons.remember(op.payload.items.flatMap(({ url, iconHash }) =>
            iconHash ? [{ stash: true, url, hash: iconHash, expected: '' }] : []))
        } else await engine.enqueue(op)
      }
      syncSoon()
      return
    case 'stashWindow':
      return stashWindow(msg.windowId)
    case 'sync':
      void engine.sync()
      return
    case 'resync':
      await engine.resetAndResync()
      return
    case 'import':
      return runImport({ items: msg.items, tags: msg.tags, stashes: msg.stashes })
    case 'retryFailed':
      await engine.retryFailed()
      return
    case 'discardFailed':
      await engine.discardFailed()
      return
    case 'settingsChanged':
      if (msg.serverChanged) {
        await icons.reset()
        await engine.resetAndResync()
      } else await engine.sync({ full: true })
      return
  }
}

// ---------- event wiring (must be registered synchronously at top level) ----------

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  handle(msg).then(
    (data) => sendResponse({ ok: true, data } satisfies Reply<unknown>),
    (e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Reply<unknown>),
  )
  return true
})

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_PAGE, title: '添加到 LinkPark', contexts: ['page'] })
    chrome.contextMenus.create({ id: MENU_ADD_TAB, title: '收藏当前标签页', contexts: ['action'] })
    chrome.contextMenus.create({ id: MENU_STASH_TAB, title: '暂存当前标签页', contexts: ['action'] })
    chrome.contextMenus.create({ id: MENU_STASH, title: '暂存所有标签页', contexts: ['action'] })
    chrome.contextMenus.create({ id: MENU_SYNC, title: '立即同步', contexts: ['action'] })
  })
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/index.html') })
  }
})

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === MENU_SYNC) return engine.sync({ full: true })
  if (info.menuItemId === MENU_STASH || info.menuItemId === MENU_STASH_TAB) {
    try {
      let res: StashResult
      if (info.menuItemId === MENU_STASH_TAB) {
        res = await stashTabs(tab ? [tab] : [])
      } else {
        // Only reading other tabs needs the optional tabs permission.
        if (!(await chrome.permissions.request(TABS_PERMISSION))) return await flash('×', '#dc2626')
        res = await stashWindow(tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT)
      }
      if (res.status === 'stashed') await flash(res.count > 99 ? '99+' : String(res.count), '#16a34a')
      else if (res.status === 'empty') await flash('0', '#6b7280')
    } catch {
      await flash('×', '#dc2626')
    }
    return
  }
  if (info.menuItemId !== MENU_PAGE && info.menuItemId !== MENU_ADD_TAB) return
  const url = (info.menuItemId === MENU_PAGE && info.pageUrl) || tab?.url || ''
  const title = tab?.title || url
  try {
    const res = await addBookmark({ url, title, favicon: tab?.favIconUrl })
    if (res.status === 'exists') await flash('=', '#6b7280')
  } catch {
    await flash('×', '#dc2626')
  }
})

// No additional tabs permission: only refresh when Chrome exposes the page URL.
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  const url = tab.url
  if (!change.favIconUrl || !url || tab.incognito) return
  void getItem('cache').then(cache => {
    const bookmark = Object.values(cache.bookmarks).find(b => b.url === url)
    const items = Object.values(cache.stashes).flatMap(s => s.items.filter(i => i.url === url))
    if (items.length) void icons.captureStash(items, new Map([[url, change.favIconUrl]])).catch(() => undefined)
    if (bookmark) return icons.capture(bookmark, change.favIconUrl)
  }).catch(() => undefined)
})

// ---------- omnibox (keyword "lp") ----------

const HISTORY_PERMISSION: chrome.permissions.Permissions = { permissions: ['history'] }
const VISIT_CACHE_MS = 60_000

/** Visit counts only when that sort is selected. Asking for history here would leave keyword mode. */
async function visitCounts(sort: SortKey): Promise<Map<string, number> | undefined> {
  if (sort !== 'visits') return undefined
  try {
    if (!(await chrome.permissions.contains(HISTORY_PERMISSION))) return undefined
    if (visitCache && Date.now() - visitCache.at < VISIT_CACHE_MS) return visitCache.counts
    const counts = countVisits(await chrome.history.search({ text: '', startTime: 0, maxResults: 100_000 }))
    visitCache = { at: Date.now(), counts }
    return counts
  } catch {
    return undefined
  }
}

/** Later keystrokes supersede an in-flight suggestion. `suggest` is absent before the first change. */
function showOmnibox(text: string, suggest?: (rows: chrome.omnibox.SuggestResult[]) => void): void {
  const mine = ++omniboxSeq
  void (async () => {
    try {
      const [cache, outbox, prefs] = await Promise.all([getItem('cache'), getItem('outbox'), getItem('prefs')])
      const visits = await visitCounts(prefs.sort)
      if (mine !== omniboxSeq) return
      const result = omniboxResult(buildState(cache, outbox).bookmarks, text, prefs.sort, visits)
      await chrome.omnibox.setDefaultSuggestion({ description: result.defaultDescription })
      if (mine !== omniboxSeq || !suggest) return
      suggest(result.suggestions)
    } catch {
      if (mine !== omniboxSeq) return
      await chrome.omnibox.setDefaultSuggestion({ description: '暂时无法搜索书签' }).catch(() => undefined)
      suggest?.([])
    }
  })()
}

async function openFromOmnibox(text: string, disposition: `${chrome.omnibox.OnInputEnteredDisposition}`): Promise<void> {
  const [cache, outbox, prefs] = await Promise.all([getItem('cache'), getItem('outbox'), getItem('prefs')])
  const bookmarks = buildState(cache, outbox).bookmarks
  const typed = text.trim()
  // A chosen row submits its URL. The highlighted default row submits the query and opens the first hit.
  const exact = bookmarks.find((b) => b.url.trim() === typed)?.url.trim()
  const url = exact ?? omniboxResult(bookmarks, typed, prefs.sort, await visitCounts(prefs.sort)).enterUrl
  if (!url) return
  if (disposition === 'currentTab') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (tab?.id !== undefined) await chrome.tabs.update(tab.id, { url })
    else await chrome.tabs.create({ url })
  } else {
    await chrome.tabs.create({ url, active: disposition === 'newForegroundTab' })
  }
}

chrome.omnibox.onInputStarted.addListener(() => {
  void chrome.omnibox.setDefaultSuggestion({ description: '搜索书签标题、链接或标签' })
  showOmnibox('')
})

chrome.omnibox.onInputChanged.addListener((text, suggest) => showOmnibox(text, suggest))

chrome.omnibox.onInputEntered.addListener((text, disposition) => void openFromOmnibox(text, disposition))

chrome.omnibox.onInputCancelled.addListener(() => {
  omniboxSeq++
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM || alarm.name === PERIODIC_ALARM) void engine.sync()
})

chrome.runtime.onStartup.addListener(() => void engine.sync())

const DEFAULT_ICON = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png',
}

/** Toolbar icon does not survive a browser restart, so it is applied whenever the worker starts. */
async function applyToolbarIcon(dataUrl: string): Promise<void> {
  try {
    if (!dataUrl) {
      await chrome.action.setIcon({ path: DEFAULT_ICON })
      return
    }
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob())
    const imageData: Record<number, ImageData> = {}
    for (const size of [16, 32, 48, 128]) {
      const canvas = new OffscreenCanvas(size, size)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no canvas')
      ctx.drawImage(bitmap, 0, 0, size, size)
      imageData[size] = ctx.getImageData(0, 0, size, size)
    }
    bitmap.close()
    await chrome.action.setIcon({ imageData })
  } catch {
    await chrome.action.setIcon({ path: DEFAULT_ICON }).catch(() => undefined)
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if ('settings' in changes) void updateBadge()
  if ('icon' in changes) void getItem('icon').then((icon) => applyToolbarIcon(icon.dataUrl))
})
self.addEventListener('online', () => void engine.sync())

void (async () => {
  if (!(await chrome.alarms.get(PERIODIC_ALARM))) {
    await chrome.alarms.create(PERIODIC_ALARM, { periodInMinutes: 30 })
  }
  // Resume anything left over if the worker was restarted mid-retry.
  if ((await getItem('outbox')).length > 0 || (await getItem('iconMaintenance')).stashVersion !== 1) void engine.sync()
  await applyToolbarIcon((await getItem('icon')).dataUrl)
  await updateBadge()
})()
