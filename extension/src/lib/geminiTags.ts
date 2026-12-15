import { buildTagPrompt, parseTagResponse, reconcileTags, tagResponseSchema } from './autotag'

/** Fast Gemini model on the configured gateway. */
const MODEL = 'gemini-3.8-flash'
// Tagging is silent and the gateway can be slow; give up rather than wait forever.
const TIMEOUT_MS = 90_000

interface GeminiPart {
  text?: string
  thought?: boolean
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] } }[]
  error?: { message?: string }
}

function responseText(data: GeminiResponse): string {
  const parts = data.candidates?.[0]?.content?.parts ?? []
  return parts.flatMap((p) => (p.text && !p.thought ? [p.text] : [])).join('')
}

/**
 * Asks Gemini for tags and folds the answer onto the existing library.
 * A missing address or key means tagging is off: no request is sent.
 */
export async function suggestBookmarkTags(input: {
  base: string
  key: string
  title: string
  url: string
  library: string[]
}): Promise<string[]> {
  const base = input.base.trim().replace(/\/+$/, '')
  const key = input.key.trim()
  if (!base || !key) return []

  const res = await fetch(`${base}/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: '你只给书签打标签。输出必须是符合 schema 的 JSON。' }] },
      contents: [{ role: 'user', parts: [{ text: buildTagPrompt(input) }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseJsonSchema: tagResponseSchema,
      },
    }),
  })
  const data = (await res.json()) as GeminiResponse
  if (!res.ok) throw new Error(data.error?.message || `Gemini 请求失败（${res.status}）`)
  return reconcileTags(parseTagResponse(responseText(data)), input.library)
}
