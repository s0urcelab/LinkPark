import type { TagMeta } from './types'
import { buildTagList, normalizeTag, tagKey, UNTAGGED_LABEL } from './tags'

/** How many tags a new bookmark gets from the model. */
export const AUTO_TAG_LIMIT = 3

/**
 * Gemini structured-output schema. Descriptions carry the preference for the existing
 * library; `reconcileTags` enforces it again, because a schema cannot express "copy one
 * of these strings, unless none fit".
 */
export const tagResponseSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tags: {
      type: 'array',
      description: '1 到 3 个书签标签。能对应上标签库时，必须原样使用库里的名称，不要新造。',
      minItems: 1,
      maxItems: AUTO_TAG_LIMIT,
      items: { type: 'string' },
    },
  },
  required: ['tags'],
} as const

/** Tags already in use, plus any kept in tag metadata, in library order. */
export function libraryTagNames(bookmarks: { tags: string[] }[], meta: Record<string, TagMeta>): string[] {
  const names = new Map<string, string>()
  for (const t of buildTagList(bookmarks, meta)) {
    if (!t.virtual && t.name) names.set(t.key, t.name)
  }
  for (const m of Object.values(meta)) {
    const name = normalizeTag(m.name)
    if (!name) continue
    const key = tagKey(name)
    if (!names.has(key)) names.set(key, name)
  }
  return [...names.values()]
}

export function buildTagPrompt(input: { title: string; url: string; library: string[] }): string {
  const libraryText = input.library.length ? input.library.map((t) => `- ${t}`).join('\n') : '（空）'
  return [
    '为下面的书签选择标签。',
    '',
    '标签库（优先从这里原样选用，不要改写、不要翻译）：',
    libraryText,
    '',
    `标题：${input.title || input.url}`,
    `链接：${input.url}`,
    '',
    '能用标签库里的标签就只用标签库里的，名称必须与某一项完全一致。',
    '只有标签库里没有任何合适的标签时，才新增一个简短标签。',
    '不要用网站名当标签，除非标签库里已经有这个名字。',
  ].join('\n')
}

/** Pulls the `tags` array out of a JSON object, tolerating a fence or surrounding text. */
export function parseTagResponse(text: string): string[] {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  try {
    const data = JSON.parse(trimmed.slice(start, end + 1)) as { tags?: unknown }
    if (!Array.isArray(data.tags)) return []
    return data.tags.filter((t): t is string => typeof t === 'string')
  } catch {
    return []
  }
}

/**
 * Keeps library tags under their existing spelling. Invented tags are used only when
 * nothing in the library matched, so a near-miss cannot sit beside the real tag.
 */
export function reconcileTags(raw: string[], library: string[]): string[] {
  const canonical = new Map<string, string>()
  for (const name of library) {
    const norm = normalizeTag(name)
    if (norm) canonical.set(tagKey(norm), norm)
  }
  const known: string[] = []
  const fresh: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const name = normalizeTag(item)
    if (!name || name === UNTAGGED_LABEL) continue
    const key = tagKey(name)
    if (seen.has(key)) continue
    seen.add(key)
    const hit = canonical.get(key)
    if (hit) known.push(hit)
    else fresh.push(name)
  }
  if (known.length) return known.slice(0, AUTO_TAG_LIMIT)
  // An empty library has nothing to reuse, so a few new tags are the whole answer.
  return fresh.slice(0, library.length ? 1 : AUTO_TAG_LIMIT)
}
