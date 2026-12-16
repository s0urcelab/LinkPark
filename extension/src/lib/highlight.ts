import { keywords } from './search.ts'

export interface Segment {
  text: string
  match: boolean
}

/** Splits `text` around every case-insensitive occurrence of each literal keyword. */
export function splitMatches(text: string, query: string, phrase = false): Segment[] {
  const terms = phrase ? [query.trim()].filter(Boolean) : keywords(query).sort((a, b) => b.length - a.length)
  if (!terms.length) return [{ text, match: false }]
  const re = new RegExp(terms.map((q) => q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi')
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), match: false })
    out.push({ text: m[0], match: true })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), match: false })
  return out
}
