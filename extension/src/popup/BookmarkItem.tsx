import type { HTMLAttributes, KeyboardEvent, MouseEvent } from 'react'
import { Favicon } from '../components/Favicon'
import { Highlight } from '../components/Highlight'
import type { Bookmark } from '../lib/types'
import { BookmarkEditor } from './BookmarkEditor'

interface Props {
  bookmark: Bookmark
  pending: boolean
  /** Title-only single-line row. */
  compact?: boolean
  /** Shown only when sorting by visit frequency. */
  visits?: number
  /** Current search, highlighted in the row. */
  query: string
  /** This row's floating editor is open. */
  editing: boolean
  allTags: string[]
  onDone(): void
  onTagClick(tag: string): void
  /** Extra attributes (e.g. drag handlers) and classes for the row element. */
  rowProps?: HTMLAttributes<HTMLElement>
  rowClass?: string
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * One bookmark row. The edit/delete actions live in the list's shared context menu
 * (see `App`), so a right-click anywhere in the list opens the same menu positioned at
 * the pointer, and no row can leak the browser's native menu.
 */
export function BookmarkItem({ bookmark: b, pending, compact, visits, query, editing, allTags, onDone, onTagClick, rowProps, rowClass = '' }: Props) {
  const open = (e: MouseEvent) => {
    // `auxclick` also fires for the right button, which belongs to the context menu.
    if (e.button !== 0 && e.button !== 1) return
    const background = e.ctrlKey || e.metaKey || e.button === 1
    void chrome.tabs.create({ url: b.url, active: !background })
    if (!background) window.close()
  }

  /**
   * Rows open by right-click, but the title button is the only focusable target, so
   * forward the keyboard gestures (menu key / Shift+F10) as a synthetic right-click
   * that bubbles up to the list's menu trigger.
   */
  const openMenuFromKeyboard = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 24, clientY: r.top + r.height / 2 }))
  }

  if (compact) {
    return (
      <li {...rowProps} data-bookmark-id={b.id} className={`hover-row relative flex items-center gap-2.5 rounded-md px-2 py-1.5 ${rowClass}`}>
        <Favicon url={b.url} stored={b.favicon} iconHash={b.iconHash} size={16} />
        <button
          className="flex min-w-0 flex-1 items-center self-stretch text-left"
          onClick={open}
          onAuxClick={open}
          onKeyDown={openMenuFromKeyboard}
          title={[b.title, b.url, visits !== undefined ? `访问 ${visits} 次` : ''].filter(Boolean).join('\n')}
        >
          <span className="min-w-0 truncate text-sm leading-normal">
            <Highlight text={b.title || b.url} query={query} />
          </span>
        </button>
        {editing && <BookmarkEditor bookmark={b} allTags={allTags} onDone={onDone} />}
      </li>
    )
  }

  return (
    <li {...rowProps} data-bookmark-id={b.id} className={`hover-row relative flex items-start gap-3 rounded-lg px-2 py-2 ${rowClass}`}>
      {/* Same height as the title line (`text-sm` / `leading-normal`), so the icon centers on the glyphs instead of the top of the line box. */}
      <div className="flex h-[calc(0.875rem*1.5)] shrink-0 items-center">
        <Favicon url={b.url} stored={b.favicon} iconHash={b.iconHash} />
      </div>
      <div className="min-w-0 flex-1">
        <button className="block w-full text-left" onClick={open} onAuxClick={open} onKeyDown={openMenuFromKeyboard} title={b.url}>
          <div className="truncate text-sm leading-normal font-medium">
            <Highlight text={b.title || b.url} query={query} />
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-charcoal/50 dark:text-zinc-400">
            {pending && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="待同步" />}
            <span className="truncate">
              <Highlight text={hostname(b.url)} query={query} />
            </span>
            {visits !== undefined && <span className="shrink-0">· 访问 {visits} 次</span>}
          </div>
        </button>
        {b.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {b.tags.map((t) => (
              <button
                key={t}
                onClick={() => onTagClick(t)}
                className="rounded bg-mint/35 px-1.5 py-px text-[11px] text-forest/80 hover:bg-mint hover:text-forest dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-mint/20 dark:hover:text-mint"
              >
                <Highlight text={t} query={query} />
              </button>
            ))}
          </div>
        )}
      </div>
      {editing && <BookmarkEditor bookmark={b} allTags={allTags} onDone={onDone} />}
    </li>
  )
}
