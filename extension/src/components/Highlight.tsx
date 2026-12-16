import { splitMatches } from '../lib/highlight'

export function Highlight({ text, query, phrase }: { phrase?: boolean; text: string; query: string }) {
  if (!query.trim()) return text
  return splitMatches(text, query, phrase).map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : s.text))
}
