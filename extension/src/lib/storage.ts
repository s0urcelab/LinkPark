import type { SortKey } from './ops'
import type { Cache, FailedBatch, Onboarding, Op, Settings, SyncState } from './types'

export interface Prefs {
  sort: SortKey
  /** Title-only rows. */
  compact: boolean
}

export type PopupTab = 'all' | 'stash'

/** Last popup view, restored the next time it opens. */
export interface PopupState {
  tab: PopupTab
  /** Each view keeps its own search. */
  queries: Record<PopupTab, string>
  tags: string[]
  manualSearch?: boolean
  scrollTop: number
  /** Expanded stash groups; the rest show only their header. */
  stashOpen: string[]
}

/** Custom toolbar icon. An empty data URL uses the built-in mark. */
export interface ToolbarIcon {
  dataUrl: string
}

export interface IconCandidate {
  stash?: boolean
  minVersion?: number
  id?: string
  url: string
  hash: string
  expected: string
}

export function stashIconKey(url: string, expected = '') {
  return 'stash:' + expected + ':' + url
}

export interface StorageSchema {
  iconCandidates: IconCandidate[]
  iconMaintenance: { at: number; stashVersion?: number }
  prefs: Prefs
  popupState: PopupState
  settings: Settings
  cache: Cache
  outbox: Op[]
  failed: FailedBatch[]
  syncState: SyncState
  onboarding: Onboarding
  icon: ToolbarIcon
}

export type StorageKey = keyof StorageSchema

export const defaults: StorageSchema = {
  iconCandidates: [],
  iconMaintenance: { at: 0 },
  prefs: { sort: 'default', compact: false },
  popupState: { tab: 'all', queries: { all: '', stash: '' }, tags: [], scrollTop: 0, stashOpen: [] },
  settings: { serverUrl: '', token: '', aiUrl: '', aiKey: '' },
  cache: { version: 0, bookmarks: {}, stashes: {}, tags: {} },
  outbox: [],
  failed: [],
  syncState: { status: 'idle', attempt: 0 },
  onboarding: { completed: false, importDone: false },
  icon: { dataUrl: '' },
}

export async function getItem<K extends StorageKey>(key: K): Promise<StorageSchema[K]> {
  const res = await chrome.storage.local.get(key)
  const stored = res[key] as StorageSchema[K] | undefined
  const def = defaults[key]
  if (stored === undefined) return def
  // Fill fields added after the value was first stored.
  if (!Array.isArray(def) && typeof stored === 'object' && stored !== null) return { ...def, ...stored }
  return stored
}

export async function setItem<K extends StorageKey>(key: K, value: StorageSchema[K]): Promise<void> {
  await chrome.storage.local.set({ [key]: value })
}

export async function patchItem<K extends StorageKey>(key: K, patch: Partial<StorageSchema[K]>): Promise<void> {
  const cur = await getItem(key)
  await setItem(key, { ...cur, ...patch })
}

export function isConfigured(s: Settings): boolean {
  return s.serverUrl.trim() !== '' && s.token.trim() !== ''
}

/** Automatic tagging runs only when the user has supplied both an API address and a key. */
export function isAiConfigured(s: Settings): boolean {
  return s.aiUrl.trim() !== '' && s.aiKey.trim() !== ''
}

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}
