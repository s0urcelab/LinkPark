import { useMemo, useRef, useState, type HTMLAttributes } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useRowDrag } from '../components/useDragReorder'
import { Favicon } from '../components/Favicon'
import { Highlight } from '../components/Highlight'
import { ArchiveIcon, ChevronRightIcon, EditIcon, ExternalLinkIcon, StarIcon } from '../components/icons'
import { send } from '../lib/messages'
import { makeDeleteOp, makeStashUpdateOp } from '../lib/ops'
import { defaultStashName, filterStashes, MAX_STASH_ITEMS, stashLabel, TABS_PERMISSION } from '../lib/stash'
import type { indexIcons } from '../lib/favicon'
import { stashIconKey } from '../lib/storage'
import type { Stash, StashItem } from '../lib/types'
import { DeleteMenuItem, LinkHandle, LinkMenu, linkButtonProps } from './LinkActions'
import { Toolbar } from './Toolbar'

interface Props {
  stashes: Stash[]
  stashIcons: ReturnType<typeof indexIcons> & { pending: Map<string, string> }
  query: string
  /** URLs that are already bookmarked. */
  saved: Set<string>
  /** Expanded groups. */
  open: Set<string>
  onToggle(id: string): void
  notify(msg: string): void
}

function removeItemOp(stash: Stash, index: number) {
  const items = stash.items.filter((_, i) => i !== index)
  return items.length ? makeStashUpdateOp(stash.id, { items }) : makeDeleteOp(stash.id, 'stash')
}

export function StashView({ stashes, stashIcons, query, saved, open, onToggle, notify }: Props) {
  const [busy, setBusy] = useState(false)
  const searching = query.trim() !== ''
  const matches = useMemo(() => filterStashes(stashes, query), [stashes, query])

  const drag = useRowDrag<StashItem>(async (from, targetId, slot) => {
    const target = stashes.find((s) => s.id === targetId)
    const source = stashes.find((s) => s.id === from.group)
    const item = source?.items[from.index]
    if (!target || !source || !item || item.url !== from.item.url || item.title !== from.item.title) {
      return notify('暂存条目已变更，请重新拖动')
    }
    const sameGroup = source.id === target.id
    if (!sameGroup && target.items.length >= MAX_STASH_ITEMS) return notify(`目标组已满（最多 ${MAX_STASH_ITEMS} 条）`)
    const items = [...target.items]
    if (sameGroup) {
      // Removing the original shifts all later insertion slots left by one.
      if (slot > from.index) slot--
      if (slot === from.index) return
      items.splice(from.index, 1)
    }
    items.splice(slot, 0, item)
    // Queue the destination first so a cross-group move adds before removing.
    const ops = [makeStashUpdateOp(target.id, { items })]
    if (!sameGroup) ops.push(removeItemOp(source, from.index))
    try {
      await send({ type: 'ops', ops })
      if (sameGroup) return
      notify(`已移至「${stashLabel(target)}」`)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    }
  })

  const stashWindow = async () => {
    // Request inside the click gesture. Chrome may close the popup while prompting;
    // the user then simply clicks again.
    const granted = await chrome.permissions.request(TABS_PERMISSION).catch(() => false)
    if (!granted) return notify('需要授权读取标签页才能暂存')
    setBusy(true)
    try {
      const win = await chrome.windows.getCurrent()
      const res = await send({ type: 'stashWindow', windowId: win.id ?? chrome.windows.WINDOW_ID_CURRENT })
      if (res.status === 'stashed') notify(`已暂存 ${res.count} 个标签页`)
      else if (res.status === 'empty') notify('当前窗口没有可暂存的网页')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const total = stashes.reduce((n, s) => n + s.items.length, 0)
  const found = matches.reduce((n, m) => n + m.hits.length, 0)
  const summary = (
    <>
      <span className="font-semibold text-forest dark:text-mint">暂存区</span>
      {' · '}
      {searching ? `找到 ${found} 个标签页` : stashes.length ? `${stashes.length} 组 · ${total} 个标签页` : '空'}
    </>
  )

  return (
    <>
      <Toolbar summary={summary}>
        <button className="tool-btn h-6" disabled={busy} onClick={() => void stashWindow()}>
          <ArchiveIcon width={13} height={13} />
          <span className="text-box-cap">暂存当前窗口</span>
        </button>
      </Toolbar>
      <ul className="scroll-area ml-3 mr-0.5 mt-2 flex-1 space-y-2 pb-2">
        {matches.map(({ stash: s, hits }) => (
          <StashCard
            key={s.id}
            stash={s}
            stashIcons={stashIcons}
            drag={drag}
            hits={hits}
            query={query}
            saved={saved}
            open={searching || open.has(s.id)}
            onToggle={searching ? undefined : () => onToggle(s.id)}
            notify={notify}
          />
        ))}
        {stashes.length === 0 && (
          <li className="py-16 text-center text-sm text-charcoal/40 dark:text-zinc-500">暂存区是空的。右键工具栏图标，选择「暂存所有标签页」</li>
        )}
        {stashes.length > 0 && matches.length === 0 && (
          <li className="py-16 text-center text-sm text-charcoal/40 dark:text-zinc-500">没有匹配的暂存标签页</li>
        )}
      </ul>
    </>
  )
}

function StashCard({ stash: s, stashIcons, hits, query, saved, open, onToggle, notify, drag }: {
  stash: Stash
  stashIcons: Props['stashIcons']
  drag: ReturnType<typeof useRowDrag<StashItem>>
  /** Indices of the items to show. */
  hits: number[]
  query: string
  saved: Set<string>
  open: boolean
  /** Absent while searching: matching groups stay expanded. */
  onToggle?(): void
  notify(msg: string): void
}) {
  const [renaming, setRenaming] = useState(false)
  const [menuFor, setMenuFor] = useState<number | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  /**
   * Item index the pointer is over. Synced during `contextmenu` in a ref because Radix
   * opens the menu synchronously from that same event, before React re-renders.
   */
  const menuForRef = useRef<number | null>(null)

  const selected = menuFor !== null ? s.items[menuFor] : undefined
  const alreadySaved = !!selected && saved.has(selected.url)
  const partial = hits.length < s.items.length

  const openAll = () => {
    for (const i of hits) void chrome.tabs.create({ url: s.items[i].url, active: false })
    notify(`已打开 ${hits.length} 个标签页`)
  }

  const remove = () => {
    void send({ type: 'ops', ops: [makeDeleteOp(s.id, 'stash')] })
  }

  const removeItem = (index: number) => {
    void send({ type: 'ops', ops: [removeItemOp(s, index)] })
  }

  // Pending images are display-only: reordering must not publish an unuploaded hash.
  const iconFor = (item: StashItem) => item.iconHash || stashIcons.pending.get(stashIconKey(item.url, item.iconHash)) || stashIcons.exact.get(item.url)

  const bookmarkItem = async (index: number) => {
    const item = s.items[index]
    if (!item) return
    try {
      const res = await send({ type: 'add', url: item.url, title: item.title, iconHash: iconFor(item) })
      if (res.status === 'unconfigured') return
      removeItem(index)
      notify(res.status === 'exists' ? '该页面已收藏' : '已收藏')
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e))
    }
  }

  const rename = (raw: string) => {
    setRenaming(false)
    // Clearing the name falls back to the creation time, like a new group.
    const name = raw.trim() || defaultStashName(s.created_at)
    if (name !== s.name) void send({ type: 'ops', ops: [makeStashUpdateOp(s.id, { name })] })
  }

  const hoverOnly = 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'

  return (
    <li
      className={`overflow-hidden rounded-lg border border-sage bg-white dark:border-zinc-800 dark:bg-zinc-900 ${drag.groupClass(s.id)}`}
      {...drag.groupProps(s.id, s.items.length)}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild disabled={renaming}>
          <div
            className={`group flex items-center gap-1.5 py-1.5 pr-2 pl-1.5 ${open ? 'border-b border-sage bg-sage/40 dark:border-zinc-800 dark:bg-zinc-800/40' : ''}`}
          >
            {renaming ? (
              <input
                className="input h-7 min-w-0 flex-1 py-0 text-sm"
                defaultValue={stashLabel(s)}
                maxLength={200}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => rename(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') setRenaming(false)
                }}
              />
            ) : (
              <>
                <button
                  className={`flex min-w-0 flex-1 items-center gap-1.5 text-left ${onToggle ? '' : 'cursor-default'}`}
                  onClick={onToggle}
                  aria-expanded={open}
                  title={onToggle ? (open ? '收起' : '展开') : undefined}
                >
                  <ChevronRightIcon width={14} height={14} className={`shrink-0 text-charcoal/40 transition dark:text-zinc-500 ${open ? 'rotate-90' : ''}`} />
                  <span className="truncate text-sm leading-normal font-medium text-forest dark:text-zinc-100">
                    <Highlight phrase text={stashLabel(s)} query={query} />
                  </span>
                  <span className="shrink-0 text-xs leading-none text-charcoal/45 dark:text-zinc-500">{partial ? `${hits.length}/${s.items.length}` : s.items.length}</span>
                </button>
                <button className={`btn-ghost shrink-0 p-1 ${hoverOnly}`} title="重命名" onClick={() => setRenaming(true)}>
                  <EditIcon width={14} height={14} />
                </button>
              </>
            )}
            <button
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-mint/45 py-1 pr-2 pl-1.5 text-xs font-medium text-forest transition hover:bg-forest hover:text-white dark:bg-mint/15 dark:text-mint dark:hover:bg-mint dark:hover:text-forest"
              title="在新标签页中打开"
              onClick={openAll}
            >
              <ExternalLinkIcon width={12} height={12} />
              <span className="leading-none">{partial ? `打开 ${hits.length} 个` : '全部打开'}</span>
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <DeleteMenuItem
            label="删除这组暂存"
            confirmLabel={`确认删除整组（${s.items.length} 项）`}
            onDelete={remove}
          />
        </ContextMenuContent>
      </ContextMenu>
      {open && (
        <ContextMenu
          open={menuOpen}
          onOpenChange={(next) => {
            if (next && menuForRef.current === null) return
            setMenuOpen(next)
            if (!next) setMenuFor(null)
          }}
        >
          <ContextMenuTrigger asChild>
            <ul
              className="px-1 py-1"
              onContextMenu={(e) => {
                const row = (e.target as HTMLElement).closest<HTMLElement>('[data-stash-index]')
                const raw = row?.dataset.stashIndex
                const index = raw === undefined ? null : Number(raw)
                menuForRef.current = index !== null && Number.isInteger(index) ? index : null
                setMenuFor(menuForRef.current)
              }}
            >
              {hits.map((i) => {
                const it = s.items[i]
                return (
                  <StashRow
                    key={`${i}-${it.url}`}
                    item={it}
                    notify={notify}
                    iconHash={iconFor(it)}
                    stored={stashIcons.stored.get(it.url)}
                    hostHash={stashIcons.hostHash(it.url)}
                    index={i}
                    query={query}
                    rowProps={drag.rowProps(s.id, i, it)}
                    rowClass={drag.rowClass(s.id, i)}
                  />
                )
              })}
            </ul>
          </ContextMenuTrigger>
          <LinkMenu
            item={selected && menuFor !== null ? { ...selected, index: menuFor } : undefined}
            notify={notify}
            deleteKey={JSON.stringify([menuFor, selected?.url, selected?.title])}
            onDelete={({ index, url, title }) => {
              const current = s.items[index]
              if (!current || current.url !== url || current.title !== title) return notify('暂存条目已变更，请重新选择')
              removeItem(index)
            }}
          >
            <ContextMenuItem
              disabled={!selected || alreadySaved}
              onSelect={() => {
                const index = menuForRef.current
                if (index !== null && selected && !alreadySaved) void bookmarkItem(index)
              }}
            >
              <StarIcon className={alreadySaved ? 'text-amber-500' : undefined} fill={alreadySaved ? 'currentColor' : 'none'} />
              {alreadySaved ? '已收藏' : '收藏'}
            </ContextMenuItem>
          </LinkMenu>
        </ContextMenu>
      )}
    </li>
  )
}

function StashRow({ notify, item, iconHash, stored, hostHash, index, query, rowProps, rowClass }: {
  notify(msg: string): void
  item: StashItem
  iconHash?: string
  stored?: string
  hostHash?: string
  index: number
  query: string
  rowProps: HTMLAttributes<HTMLElement>
  rowClass: string
}) {
  const { draggable, ...row } = rowProps
  return (
    <li
      data-stash-index={index}
      {...row}
      className={`hover-row flex items-center gap-2.5 rounded-md px-2 py-1.5 ${rowClass}`}
    >
      <LinkHandle draggable={draggable} url={item.url} notify={notify}>
        <Favicon url={item.url} stored={stored} iconHash={iconHash} hostHash={hostHash} size={16} />
      </LinkHandle>
      <button
        className="row-link flex min-w-0 flex-1 items-center self-stretch text-left"
        {...linkButtonProps(item.url, notify)}
        title={`${item.title}\n${item.url}`}
      >
        <span className="min-w-0 truncate text-sm leading-normal">
          <Highlight phrase text={item.title || item.url} query={query} />
        </span>
      </button>
    </li>
  )
}
