import type { HTMLAttributes } from 'react'
import { Favicon } from '../components/Favicon'
import { Highlight } from '../components/Highlight'
import { matchDetails } from '../lib/search'
import type { Bookmark } from '../lib/types'
import { LinkHandle, linkButtonProps } from './LinkActions'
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
  notify(msg: string): void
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
export function BookmarkItem({ bookmark: b, pending, compact, visits, query, editing, allTags, notify, onDone, onTagClick, rowProps, rowClass = '' }: Props) {
  const { draggable, ...row } = rowProps ?? {}
  const link = linkButtonProps(b.url, notify)

  const details = query ? matchDetails(b, query) : null
  if (compact) {
    const reason = details && [...details.tags.map((t) => `#${t}`), details.snippet].filter(Boolean).join(' · ')
    return (
      <li {...row} data-bookmark-id={b.id} className={`hover-row relative flex select-none items-center gap-2.5 rounded-md px-2 py-1.5 ${rowClass}`}>
        <LinkHandle draggable={draggable} url={b.url} notify={notify}>
          <Favicon url={b.url} stored={b.favicon} iconHash={b.iconHash} size={16} />
        </LinkHandle>
        <button
          className="row-link flex min-w-0 flex-1 flex-col justify-center self-stretch text-left"
          {...link}
          title={[b.title, b.url, visits !== undefined ? `访问 ${visits} 次` : ''].filter(Boolean).join('\n')}
        >
          <span className="min-w-0 truncate text-sm leading-normal">
            <Highlight text={b.title || b.url} query={query} />
          </span>
          {reason && <span className="truncate text-xs text-charcoal/60 dark:text-zinc-400"><Highlight text={reason} query={query} /></span>}
        </button>
        {editing && <BookmarkEditor bookmark={b} allTags={allTags} onDone={onDone} />}
      </li>
    )
  }

  const host = hostname(b.url)
  const address = details?.urlTerms.some((term) => !host.toLowerCase().includes(term)) ? details.snippet : host
  return (
    <li {...row} data-bookmark-id={b.id} className={`hover-row relative flex select-none items-start gap-3 rounded-lg px-2 py-2 ${rowClass}`}>
      {/* Same height as the title line (`text-sm` / `leading-normal`), so the icon centers on the glyphs instead of the top of the line box. */}
      <div className="flex h-[calc(0.875rem*1.5)] shrink-0 items-center">
        <LinkHandle draggable={draggable} url={b.url} notify={notify}>
          <Favicon url={b.url} stored={b.favicon} iconHash={b.iconHash} />
        </LinkHandle>
      </div>
      <div className="min-w-0 flex-1">
        <button className="row-link block w-full text-left" {...link} title={b.url}>
          <div className="truncate text-sm leading-normal font-medium">
            <Highlight text={b.title || b.url} query={query} />
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-charcoal/50 dark:text-zinc-400">
            {pending && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="待同步" />}
            <span className="truncate">
              <Highlight text={address} query={query} />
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
                className="relative z-1 rounded bg-mint/35 px-1.5 py-px text-[11px] text-forest/80 hover:bg-mint hover:text-forest dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-mint/20 dark:hover:text-mint"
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
