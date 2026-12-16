// node --experimental-test-module-mocks --test src/background/icons.test.mjs
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mock, test } from 'node:test'
import { hashIcon } from '../lib/iconDb.ts'

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('.') && !specifier.endsWith('.ts')) specifier += '.ts'
  return next(specifier, context)
} })
const local = new Map()
const remote = new Map()
const state = { settings: { serverUrl: 'https://test', token: 'token' }, syncState: { status: 'idle' },
  cache: { version: 1, bookmarks: {} }, iconMaintenance: { at: Date.now() } }
globalThis.chrome = { storage: { local: {
  get: async key => ({ [key]: structuredClone(state[key]) }),
  set: async values => Object.assign(state, structuredClone(values)),
} } }
mock.module('../lib/iconDb.ts', { exports: {
  hashIcon, getIcon: async key => local.get(key), putIcon: async (key, blob) => local.set(key, blob),
  iconKeys: async () => [...local.keys()], pruneIcons: async () => {},
} })
let fail = true, uploads = 0, downloads = 0
const api = {
  missingIcons: async (_, hashes) => ({ missing: hashes.filter(h => !remote.has(h)) }),
  uploadIcon: async (_, hash, blob) => {
    if (fail) throw Error('offline')
    uploads++
    remote.set(hash, blob)
  },
  downloadIcon: async (_, hash) => { downloads++; return remote.get(hash) },
  postOps: async (_, ops) => {
    for (const { id, payload } of ops) {
      const b = state.cache.bookmarks[id]
      assert.equal(payload.expectedUrl, b.url)
      assert.equal(payload.expectedIconHash, b.iconHash || '')
      assert.ok(remote.has(payload.iconHash))
      b.iconHash = payload.iconHash
    }
  },
}
mock.module('../lib/api.ts', { exports: { api, ApiError: Error } })
const { createIconSync } = await import('./icons.ts')
const engine = { withLock: task => task(), sync: async () => {} }

test('offline queue survives restart, shared image transfers once and a second client restores it', async () => {
  const blob = new Blob(['test image'])
  const hash = await hashIcon(blob)
  local.set(hash, blob)
  const a = createIconSync(engine)
  const rows = ['a', 'b'].map(id => ({ id, url: 'https://test/' + id }))
  await a.importWriter()(rows.map(({ url }) => ({ url, hash, expected: '', minVersion: 2 })))
  await a.schedule()
  assert.equal(state.iconCandidates.length, 2)
  state.cache = { version: 2, bookmarks: Object.fromEntries(rows.map(b => [b.id, b])) }
  await a.schedule()
  assert.equal(state.iconCandidates.length, 2)
  assert.equal(rows[0].iconHash, undefined)
  fail = false
  await createIconSync(engine).schedule()
  assert.equal(uploads, 1)
  assert.equal(state.iconCandidates.length, 0)
  assert.deepEqual(rows.map(b => b.iconHash), [hash, hash])
  local.clear()
  const b = createIconSync(engine)
  await b.schedule()
  await b.schedule()
  assert.equal(downloads, 1)
  assert.equal(local.get(hash), blob)
  await b.importWriter()([{ url: rows[0].url, hash: 'a'.repeat(64), expected: '' }])
  await b.schedule()
  assert.equal(rows[0].iconHash, hash)
  assert.equal(state.iconCandidates.length, 0)
  local.clear()
  remote.set(hash, new Blob(['wrong image']))
  await b.schedule()
  assert.equal(local.size, 0)
})
