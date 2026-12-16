import { splitMatches } from './highlight'
import { filterBookmarks, sortBookmarks, type SortKey } from './ops'
import type { Bookmark } from './types'

/** Chrome shows the default row plus at most this many `suggest()` results. */
export const OMNIBOX_SUGGESTIONS = 6

export interface OmniboxSuggestion {
  content: string
  description: string
  deletable: false
}

export interface OmniboxResult {
  /** URL Enter opens for the typed query. Null leaves the current page alone. */
  enterUrl: string | null
  defaultDescription: string
  suggestions: OmniboxSuggestion[]
}

/** Address-bar results for one query: same match and sort as the popup search box, with no tag filter. */
export function omniboxResult(bookmarks: Bookmark[], query: string, sort: SortKey, visits?: Map<string, number>): OmniboxResult {
  const q = query.trim()
  // Visit order needs history. Without it the popup falls back to recently added.
  const effective: SortKey = sort === 'visits' && visits === undefined ? 'added' : sort
  const ranked = dedupeUrls(sortBookmarks(filterBookmarks(bookmarks, q, []), effective, visits, q))

  if (!q) {
    return {
      enterUrl: null,
      defaultDescription: ranked.length ? '搜索书签标题、链接或标签' : '还没有书签',
      suggestions: ranked.slice(0, OMNIBOX_SUGGESTIONS).map((b) => suggestion(b, q)),
    }
  }
  if (!ranked.length) return { enterUrl: null, defaultDescription: '没有匹配的书签', suggestions: [] }

  const [first, ...rest] = ranked
  const hidden = rest.length - OMNIBOX_SUGGESTIONS
  const more = hidden > 0 ? ` <dim>· 还有 ${hidden} 个</dim>` : ''
  return {
    enterUrl: first.url.trim(),
    defaultDescription: describeBookmark(first, q) + more,
    suggestions: rest.slice(0, OMNIBOX_SUGGESTIONS).map((b) => suggestion(b, q)),
  }
}

function suggestion(b: Bookmark, query: string): OmniboxSuggestion {
  return { content: b.url.trim(), description: describeBookmark(b, query), deletable: false }
}

/** One dropdown row: highlighted title, URL, and tags. Markup is the omnibox description XML. */
function describeBookmark(b: Bookmark, query: string): string {
  const title = oneLine(b.title).trim()
  const url = oneLine(b.url).trim()
  const showTitle = title !== '' && title !== url
  const main = showTitle ? highlighted(title, query) : `<url>${highlighted(url, query)}</url>`
  const link = showTitle && url ? ` <dim><url>${highlighted(url, query)}</url></dim>` : ''
  const tags = b.tags.length ? ` <dim>${b.tags.map((t) => highlighted(oneLine(t).trim(), query)).join(' · ')}</dim>` : ''
  return `${main}${link}${tags}` || highlighted(url || title || '书签', query)
}

function dedupeUrls(list: Bookmark[]): Bookmark[] {
  const seen = new Set<string>()
  return list.filter((b) => {
    const url = b.url.trim()
    if (!url || seen.has(url)) return false
    seen.add(url)
    return true
  })
}

function highlighted(text: string, query: string): string {
  return splitMatches(text, query)
    .map((s) => (s.match ? `<match>${xmlEscape(s.text)}</match>` : xmlEscape(s.text)))
    .join('')
}

function xmlEscape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&apos;'
    }
  })
}

function oneLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}
