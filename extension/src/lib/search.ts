import { hasTag, tagKey } from './tags.ts'
import type { Bookmark } from './types'

export function keywords(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))]
}

export function filterBookmarks(view: Bookmark[], query: string, selectedTags: string[]): Bookmark[] {
  const terms = keywords(query)
  const keys = selectedTags.map(tagKey)
  if (!terms.length && !keys.length) return view
  return view.filter((b) => {
    if (!keys.every((key) => hasTag(b, key))) return false
    if (!terms.length) return true
    const fields = [b.title, b.url, ...b.tags].map((s) => s.toLowerCase())
    return terms.every((term) => fields.some((field) => field.includes(term)))
  })
}

/** Stable ties preserve the user's manual order. Only score already matched bookmarks. */
export function byRelevance(ordered: Bookmark[], query: string): Bookmark[] {
  const terms = keywords(query)
  const phrase = terms.join(' ')
  if (!phrase) return ordered
  return ordered.map((bookmark) => {
    const title = bookmark.title.toLowerCase()
    const tags = bookmark.tags.map(tagKey)
    let score = title === phrase ? 12 : title.startsWith(phrase) ? 6 : title.includes(phrase) ? 3 : 0
    for (const term of terms) {
      if (title.includes(term)) score += 4
      else if (tags.includes(term)) score += 3
      else if (tags.some((tag) => tag.includes(term))) score += 2
    }
    return { bookmark, score }
  }).sort((a, b) => b.score - a.score).map((row) => row.bookmark)
}

/** Only a standalone trailing #word starts completion, never a URL fragment or C#. */
export function tagToken(query: string) {
  const match = /(?:^|\s)#([^\s#]*)$/.exec(query)
  return match ? { prefix: query.slice(0, match.index).trimEnd(), term: tagKey(match[1]) } : null
}

export function matchDetails(b: Bookmark, query: string) {
  const title = (b.title || b.url).toLowerCase()
  const missing = keywords(query).filter((term) => !title.includes(term))
  const tags = b.tags.filter((tag) => missing.some((term) => tagKey(tag).includes(term)))
  const urlTerms = missing.filter((term) => !tags.some((tag) => tagKey(tag).includes(term)))
  const url = b.url.toLowerCase()
  const fragments = urlTerms.map((term) => {
    const i = url.indexOf(term)
    return i > 18 ? '…' + b.url.slice(i - 10, i + term.length + 12) : b.url.slice(0, i + term.length + 12)
  })
  return { tags, urlTerms, snippet: fragments.join(' · ') }
}
