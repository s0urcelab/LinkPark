import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { ArchiveIcon, ComfortableIcon, CompactIcon, SearchIcon, XIcon } from '../components/icons'
import { useDragReorder } from '../components/useDragReorder'
import { useLockedScroll } from '../components/useLockedScroll'
import { useStorage } from '../components/useStorage'
import { HISTORY_PERMISSION, useVisitCounts } from '../components/useVisitCounts'
import { send } from '../lib/messages'
import { buildState, filterBookmarks, makeUpdateOp, sortBookmarks, visitKey, type SortKey } from '../lib/ops'
import { rankBetween } from '../lib/rank'
import { getItem, isConfigured, setItem, type PopupState, type PopupTab } from '../lib/storage'
import { buildTagList, relatedTags, tagKey } from '../lib/tags'
import { BookmarkItem } from './BookmarkItem'
import { BookmarkMenu } from './BookmarkMenu'
import { SortMenu } from './SortMenu'
import { indexIcons } from '../lib/favicon'
import { stashIconKey } from '../lib/storage'
import { StashView } from './StashView'
import { tagToken } from '../lib/search'
import { openLink } from './LinkActions'
import { SelectedTags, TagBar } from './TagBar'
import { Toolbar } from './Toolbar'

const SAVE_DELAY_MS = 150

export function App() {
  const cache = useStorage('cache')
  const outbox = useStorage('outbox')
  const candidates = useStorage('iconCandidates')
  const settings = useStorage('settings')
  const prefs = useStorage('prefs')

  const [restored, setRestored] = useState(false)
  const [tab, setTab] = useState<PopupTab>('all')
  const [queries, setQueries] = useState<Record<PopupTab, string>>({ all: '', stash: '' })
  const [selected, setSelected] = useState<string[]>([])
  const [cursor, setCursor] = useState(-1)
  const [manualSearch, setManualSearch] = useState(false)
  const [stashOpen, setStashOpen] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  /**
   * Row the shared list menu acts on. Radix keeps the menu content mounted only while
   * open, so this must survive the right-click that opens it rather than being local to a
   * row.
   */
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  /**
   * Row id the pointer is currently over. Synced during `contextmenu` in a ref because
   * Radix opens the menu synchronously from that same event, before React re-renders, so
   * `menuFor` would still be the previous row when `onOpenChange` runs.
   */
  const menuForRef = useRef<string | null>(null)

  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingScroll = useRef<number | null>(null)
  const scrollTop = useRef(0)

  useEffect(() => {
    void send({ type: 'sync' }).catch(() => undefined)
    void getItem('popupState').then((s) => {
      setTab(s.tab === 'stash' ? 'stash' : 'all')
      setQueries({ all: s.queries?.all ?? '', stash: s.queries?.stash ?? '' })
      setSelected(s.tags)
      setManualSearch(!!s.manualSearch)
      setStashOpen(s.stashOpen)
      scrollTop.current = s.scrollTop
      pendingScroll.current = s.scrollTop
      setRestored(true)
    })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2000)
    return () => clearTimeout(t)
  }, [toast])

  const state = useMemo(() => (cache && outbox ? buildState(cache, outbox) : { bookmarks: [], stashes: [], tags: {} }), [cache, outbox])
  const view = useMemo(() => {
    if (!candidates?.length) return state.bookmarks
    const byUrl = new Map(candidates.filter(c => !c.stash).map(c => [c.url, c]))
    return state.bookmarks.map(b => {
      const c = byUrl.get(b.url)
      return c && (!c.id || c.id === b.id) && (b.iconHash || '') === c.expected ? { ...b, iconHash: c.hash } : b
    })
  }, [state.bookmarks, candidates])
  const stashIcons = useMemo(() => {
    const pending = new Map(candidates?.filter(c => c.stash).map(c => [stashIconKey(c.url, c.expected), c.hash]))
    const items = state.stashes.flatMap(s => s.items.map(item => ({
      url: item.url, iconHash: item.iconHash || pending.get(stashIconKey(item.url, item.iconHash)),
    })))
    return { ...indexIcons([...view, ...items]), pending }
  }, [view, state.stashes, candidates])
  const tags = useMemo(() => buildTagList(view, state.tags), [view, state.tags])
  const tagNames = useMemo(() => tags.filter((t) => !t.virtual).map((t) => t.name), [tags])
  const query = queries[tab]
  const token = tagToken(queries.all)
  const search = (token?.prefix ?? queries.all).trim()
  const filtering = !!search || selected.length > 0
  const globalMatches = useMemo(() => filterBookmarks(view, search, []), [view, search])
  const filtered = useMemo(() => filterBookmarks(globalMatches, '', selected), [globalMatches, selected])
  const completing = !!token
  const related = useMemo(() => filtering ? relatedTags(filtered, selected, tags, completing) : tags,
    [filtering, filtered, selected, tags, completing])
  const suggestions = token ? related.filter((t) => tagKey(t.label).includes(token.term)) : []
  const activeIndex = Math.min(Math.max(cursor, 0), suggestions.length - 1)
  const extra = globalMatches.length - filtered.length

  const sort = prefs?.sort ?? 'default'
  const { visits, granted: historyGranted } = useVisitCounts(tab === 'all' && sort === 'visits')
  const needsHistory = sort === 'visits' && historyGranted === false
  const effectiveSort: SortKey = needsHistory ? 'added' : sort
  const relevance = !!search && effectiveSort === 'default' && !manualSearch
  const sorted = useMemo(() => sortBookmarks(filtered, effectiveSort, visits, relevance ? search : ''),
    [filtered, effectiveSort, visits, relevance, search])
  const resultIndex = Math.min(cursor, sorted.length - 1)
  useLayoutEffect(() => {
    if (tab !== 'all' || cursor < 0) return
    const row = completing ? document.getElementById(`suggestion-${activeIndex}`) : listRef.current?.children[resultIndex]
    row?.scrollIntoView({ block: 'nearest' })
  }, [tab, cursor, completing, activeIndex, resultIndex])
  // Row the shared list menu acts on, resolved now that the order is known.
  const menuTarget = useMemo(() => sorted.find((b) => b.id === menuFor), [sorted, menuFor])
  // Visit-ordered lists reshuffle once history loads; restore scroll only after that.
  const orderSettled = effectiveSort !== 'visits' || visits !== undefined

  // ---- persistence of the popup view ----

  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef<Omit<PopupState, 'scrollTop'>>({ tab: 'all', queries: { all: '', stash: '' }, tags: [], stashOpen: [] })
  latest.current = { tab, queries, tags: selected, stashOpen, manualSearch }
  // Scrolling doesn't re-render, so read the live scroll ref at save time.
  const persist = () => void setItem('popupState', { ...latest.current, scrollTop: scrollTop.current })

  const scheduleSave = () => {
    if (!restored) return
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(persist, SAVE_DELAY_MS)
  }

  useEffect(scheduleSave, [tab, queries, selected, stashOpen, manualSearch, restored])

  useEffect(() => {
    // The popup can close at any moment; flush on hide as a best effort.
    const flush = () => restored && persist()
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [restored])

  // The list only mounts once every storage key has loaded, which may happen on a render
  // where `sorted` didn't change, so mounting itself must re-trigger the restore.
  const listMounted = !!(cache && outbox && settings && prefs && restored && isConfigured(settings) && tab === 'all')

  useLayoutEffect(() => {
    const el = listRef.current
    if (pendingScroll.current === null || !el || !orderSettled || sorted.length === 0) return
    el.scrollTop = pendingScroll.current
    pendingScroll.current = null
  }, [listMounted, sorted, orderSettled])

  // A floating editor is anchored to its row, so the list must not move under it.
  useLockedScroll(listRef, editing !== null, () => {
    const el = listRef.current
    // Opening the editor on a bookmark that was just added may leave its row off-screen.
    if (el && editing) el.querySelector(`[data-bookmark-id="${CSS.escape(editing)}"]`)?.scrollIntoView({ block: 'nearest' })
  })

  /** User-initiated changes to the result set start from the top again. */
  const resetPosition = () => {
    setCursor(-1)
    pendingScroll.current = null
    scrollTop.current = 0
    if (listRef.current) listRef.current.scrollTop = 0
  }

  const switchTab = (next: PopupTab) => {
    // Coming back to the list restores where it was left.
    if (next === 'all' && tab !== 'all') pendingScroll.current = scrollTop.current
    setEditing(null)
    setCursor(-1)
    setTab(next)
    searchRef.current?.focus()
  }

  const updateQuery = (q: string) => {
    if (tab === 'all' && !q.trim()) setManualSearch(false)
    setQueries((qs) => ({ ...qs, [tab]: q }))
    if (tab === 'all') resetPosition()
  }

  const updateSelected = (next: string[] | ((s: string[]) => string[])) => {
    setSelected(next)
    resetPosition()
  }

  const compact = prefs?.compact ?? false

  const toggleCompact = () => {
    resetPosition()
    void setItem('prefs', { sort, ...prefs, compact: !compact })
  }

  const changeSort = async (choice: SortKey | 'relevance') => {
    setManualSearch(!!search && choice === 'default')
    const key = choice === 'relevance' ? 'default' : choice
    // Request first so it runs inside the click gesture; the popup may close while
    // Chrome shows the prompt, so persist the choice before awaiting the answer.
    const request = key === 'visits' ? chrome.permissions.request(HISTORY_PERMISSION) : null
    resetPosition()
    await setItem('prefs', { compact, ...prefs, sort: key })
    if (request && !(await request.catch(() => false))) {
      setToast('未授权读取历史记录，暂按最近添加排序')
    }
  }

  // Drop selections for tags that no longer exist (e.g. after deleting the last bookmark).
  useEffect(() => {
    if (!cache || !outbox || !restored) return
    const keys = new Set(tags.map((t) => t.key))
    setSelected((s) => (s.every((t) => keys.has(tagKey(t))) ? s : s.filter((t) => keys.has(tagKey(t)))))
  }, [tags, cache, outbox, restored])

  const showTag = (name: string) => {
    if (token) updateQuery(token.prefix ? `${token.prefix} ` : '')
    updateSelected((prev) => prev.some((t) => tagKey(t) === tagKey(name)) ? prev : [...prev, name])
    searchRef.current?.focus()
  }

  const pending = useMemo(() => new Set(outbox?.filter((o) => o.entity === 'bookmark').map((o) => o.id)), [outbox])
  const byId = useMemo(() => new Map(view.map((b) => [b.id, b])), [view])
  // Manual order is the global order, so it can only be edited while viewing it.
  const reorder = useDragReorder(
    sorted.map((b) => b.id),
    (id, prev, next) => {
      const rank = rankBetween(prev && byId.get(prev)?.rank, next && byId.get(next)?.rank)
      void send({ type: 'ops', ops: [makeUpdateOp(id, { rank })] })
    },
    effectiveSort === 'default' && !relevance && !completing && editing === null,
  )

  if (!cache || !outbox || !settings || !prefs || !restored) return <div className="h-[560px] w-[380px]" />

  if (!isConfigured(settings)) {
    return (
      <div className="flex h-[560px] w-[380px] flex-col items-center justify-center gap-3 px-8 text-center text-sm text-charcoal/60 dark:text-zinc-400">
        <p>尚未连接服务端，请先填写服务端地址和 Token。</p>
        <button className="btn-primary" onClick={() => chrome.runtime.openOptionsPage()}>
          前往设置
        </button>
      </div>
    )
  }

  const inStash = tab === 'stash'
  const stashCount = state.stashes.length
  const LeadIcon = inStash ? ArchiveIcon : SearchIcon

  return (
    <div className="relative flex h-[560px] w-[380px] flex-col bg-white select-none dark:bg-zinc-900">
      <div className="flex items-center gap-1.5 px-3 pt-3">
        <div onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button, input')) searchRef.current?.focus()
        }} className="input relative flex min-w-0 flex-1 items-center gap-2 px-2.5 focus-within:border-forest focus-within:ring-2 focus-within:ring-mint/50 dark:focus-within:border-mint dark:focus-within:ring-mint/20">
          <LeadIcon width={15} height={15} className={`shrink-0 ${inStash ? 'text-forest dark:text-mint' : 'text-charcoal/40 dark:text-zinc-500'}`} />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {!inStash && <SelectedTags tags={tags} selected={selected} onRemove={(name) => {
              updateSelected(selected.filter((t) => t !== name))
              searchRef.current?.focus()
            }} />}
            <input
              id="popup-search"
              ref={searchRef}
              className="min-w-24 flex-1 bg-transparent outline-none placeholder:text-charcoal/40 dark:placeholder:text-zinc-500"
              aria-label={inStash ? '在暂存区中搜索' : '搜索书签，输入 # 选择标签'}
              placeholder={inStash ? '在暂存区中搜索' : selected.length ? '输入关键词' : '搜索标题、链接或 #标签'}
              value={query}
              onFocus={(e) => {
                if (!e.relatedTarget && !completing) e.currentTarget.select()
              }}
              onChange={(e) => updateQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') {
                  if (query) updateQuery(!inStash && token ? token.prefix : '')
                  else if (!inStash && selected.length) updateSelected([])
                  else return
                  e.preventDefault()
                  return
                }
                if (inStash) return
                if (e.key === 'Tab' && !e.shiftKey && !completing) {
                  const firstTag = document.querySelector<HTMLButtonElement>('[data-tag-bar] button')
                  if (firstTag) {
                    e.preventDefault()
                    firstTag.focus()
                  }
                }
                if (e.key === 'Backspace' && !query && selected.length) {
                  e.preventDefault()
                  if (!e.repeat) updateSelected(selected.slice(0, -1))
                }
                const count = completing ? suggestions.length : sorted.length
                if (!count) return
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  const from = completing ? activeIndex : resultIndex
                  setCursor(e.key === 'ArrowDown' ? (from + 1) % count : from <= 0 ? count - 1 : from - 1)
                }
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (e.repeat) return
                  if (completing) showTag(suggestions[activeIndex].name)
                  else void openLink(sorted[Math.max(0, resultIndex)].url, e.ctrlKey || e.metaKey ? 'background' : 'current', setToast)
                }
              }}
              autoFocus
            />
          </div>
          {!inStash && token && (
            <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
              {suggestions.map((t, i) => (
                <button key={t.key} id={`suggestion-${i}`} className={`hover-row flex w-full items-center justify-between rounded px-2 py-1.5 text-xs ${i === activeIndex ? 'bg-mint/30 dark:bg-mint/15' : ''}`} onClick={() => showTag(t.name)}>
                  <span className="truncate">{t.label}</span><span className="opacity-60">{t.count}</span>
                </button>
              ))}
              {!suggestions.length && <div className="p-2 text-xs opacity-70">没有匹配的标签，按 Esc 返回</div>}
            </div>
          )}
          {(query || (!inStash && selected.length > 0)) && (
            <button className="shrink-0 rounded p-1 text-charcoal/50 hover:bg-sage dark:text-zinc-400 dark:hover:bg-zinc-700" title={inStash ? '清空搜索' : '清空搜索和标签'} onClick={() => {
              updateQuery('')
              if (!inStash) updateSelected([])
              searchRef.current?.focus()
            }}>
              <XIcon width={12} height={12} />
            </button>
          )}
        </div>
        <button
          className="icon-btn"
          aria-pressed={inStash}
          title={inStash ? '返回书签' : stashCount ? `打开暂存区（${stashCount} 组）` : '打开暂存区'}
          onClick={() => switchTab(inStash ? 'all' : 'stash')}
        >
          <ArchiveIcon width={16} height={16} />
        </button>
      </div>

      {tab === 'all' && (
        <>
          {!completing && <TagBar tags={related} filtering={filtering} onAdd={showTag} />}
          <Toolbar summary={filtering ? `${filtered.length} 个结果 · 共 ${view.length} 个书签` : `${view.length} 个书签`}>
            {needsHistory && (
              <button className="tool-btn font-medium text-forest! dark:text-mint!" onClick={() => void changeSort('visits')}>
                授权历史记录
              </button>
            )}
            <SortMenu searching={!!search} value={relevance ? 'relevance' : sort} onChange={(k) => void changeSort(k)} />
            <span className="mx-0.5 h-3 w-px bg-sage dark:bg-zinc-700" />
            <button className="tool-btn px-1!" title={compact ? '切换到标准视图' : '切换到紧凑视图'} aria-pressed={compact} onClick={toggleCompact}>
              {compact ? <ComfortableIcon width={13} height={13} /> : <CompactIcon width={13} height={13} />}
            </button>
          </Toolbar>

          <ContextMenu
            open={menuOpen}
            onOpenChange={(next) => {
              // A right-click that missed every row must not open an all-disabled menu,
              // so only let the trigger open it after it targeted a row.
              if (next && !menuForRef.current) return
              setMenuOpen(next)
              if (!next) setMenuFor(null)
            }}
          >
            <ContextMenuTrigger asChild>
              <ul
                ref={listRef}
                className="scroll-area ml-3 mr-0.5 mt-1.5 mb-3 flex-1 pb-2"
                // The editor panel is anchored to its row, so freezing the list keeps the
                // two together; the popover itself still scrolls internally.
                data-frozen={editing !== null}
                onScroll={(e) => {
                  scrollTop.current = e.currentTarget.scrollTop
                  scheduleSave()
                }}
                // Runs before the trigger's own handler, so the menu already knows its row
                // when it opens. The trigger spans the whole list, gaps included, so no
                // right-click inside it can fall through to the browser's native menu.
                onContextMenu={(e) => {
                  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-bookmark-id]')
                  const id = row?.dataset.bookmarkId ?? null
                  menuForRef.current = id
                  setMenuFor(id)
                }}
              >
                {sorted.map((b, i) => (
                  <BookmarkItem
                    key={b.id}
                    bookmark={b}
                    compact={compact}
                    query={search}
                    visits={effectiveSort === 'visits' ? (visits?.get(visitKey(b.url)) ?? 0) : undefined}
                    pending={pending.has(b.id)}
                    editing={editing === b.id}
                    allTags={tagNames}
                    onDone={() => setEditing(null)}
                    notify={setToast}
                    onTagClick={showTag}
                    rowProps={reorder.rowProps(i)}
                    rowClass={`${reorder.rowClass(i)} ${!completing && i === resultIndex ? 'bg-mint/30 dark:bg-mint/15' : ''}`}
                  />
                ))}
                {filtered.length === 0 && (
                  <li className="py-16 text-center text-sm text-charcoal/40 dark:text-zinc-500">
                    {view.length === 0 ? '还没有书签，右键网页即可添加' : '没有匹配的书签'}
                  </li>
                )}
                {search && extra > 0 && (
                  <li className="py-3 text-center">
                    <button className="text-xs text-forest hover:underline dark:text-mint" onClick={() => {
                      updateSelected([])
                      searchRef.current?.focus()
                    }}>
                      {filtered.length ? `清除标签，查看另外 ${extra} 个结果` : `在全部书签中搜索（${extra}）`}
                    </button>
                  </li>
                )}
              </ul>
            </ContextMenuTrigger>
            <BookmarkMenu
              bookmark={menuTarget}
              bookmarks={view}
              onEdit={setEditing}
              onDismiss={(id) => setEditing((cur) => (cur === id ? null : cur))}
              onNotify={setToast}
            />
          </ContextMenu>
        </>
      )}

      {tab === 'stash' && (
        <StashView
          stashes={state.stashes}
          stashIcons={stashIcons}
          query={queries.stash}
          saved={new Set(view.map((b) => b.url))}
          open={new Set(stashOpen)}
          onToggle={(id) =>
            setStashOpen((o) => {
              const alive = o.filter((x) => x !== id && state.stashes.some((st) => st.id === x))
              return o.includes(id) ? alive : [...alive, id]
            })
          }
          notify={setToast}
        />
      )}

      {toast && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <span className="rounded-full bg-forest/95 px-3 py-1.5 text-xs text-white shadow-lg dark:bg-mint/95 dark:text-forest">{toast}</span>
        </div>
      )}
    </div>
  )
}
