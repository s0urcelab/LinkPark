import type { ImportItem, ImportResponse, Op, OpsResponse, PullResponse, Settings, TagMeta } from './types'

type ServerSettings = Pick<Settings, 'serverUrl' | 'token'>

/** status 0 means the request never got an HTTP response (offline, DNS, timeout...). */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }

  /** Network failures, server errors and throttling are worth retrying; other 4xx are not. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500
  }
}

const TIMEOUT_MS = 20_000

async function response(settings: ServerSettings, method: string, path: string, body?: unknown): Promise<Response> {
  let res: Response
  try {
    res = await fetch(settings.serverUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${settings.token}`,
        ...(body !== undefined ? { 'Content-Type': body instanceof Blob ? 'image/png' : 'application/json' } : {}),
      },
      body: body instanceof Blob ? body : body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    throw new ApiError(0, `无法连接服务端：${(e as Error).message}`)
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const data = await res.json()
      if (data?.error) msg = `${msg}: ${data.error}`
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, msg)
  }
  return res
}

async function request<T>(settings: ServerSettings, method: string, path: string, body?: unknown): Promise<T> {
  return (await response(settings, method, path, body)).json()
}

export const api = {
  missingIcons: (s: ServerSettings, hashes: string[]) => request<{ missing: string[] }>(s, 'POST', '/api/v1/icons/missing', { hashes }),
  uploadIcon: (s: ServerSettings, hash: string, blob: Blob) => response(s, 'PUT', `/api/v1/icons/${hash}`, blob),
  downloadIcon: async (s: ServerSettings, hash: string) => (await response(s, 'GET', `/api/v1/icons/${hash}`)).blob(),
  postOps: (s: ServerSettings, ops: Op[]) => request<OpsResponse>(s, 'POST', '/api/v1/ops', { ops }),
  pull: (s: ServerSettings, since: number) => request<PullResponse>(s, 'GET', `/api/v1/bookmarks?since=${since}`),
  import: (s: ServerSettings, bookmarks: ImportItem[], tags: TagMeta[] = []) =>
    request<ImportResponse>(s, 'POST', '/api/v1/import', { bookmarks, tags }),
  tags: (s: ServerSettings) => request<{ tags: { name: string; count: number }[] }>(s, 'GET', '/api/v1/tags'),
  stats: (s: ServerSettings) => request<{ bookmarks: number; stashes: number }>(s, 'GET', '/api/v1/stats'),
}
