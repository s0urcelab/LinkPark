// node --experimental-test-module-mocks --test src/lib/favicon.test.mjs
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { hashIcon } from './iconDb.ts'

const saved = new Map()
mock.module('./iconDb.ts', { exports: { hashIcon, putIcon: (hash, blob) => saved.set(hash, blob) } })
const { captureIcon, pickFaviconSrc } = await import('./favicon.ts')
const page = 'https://example.org/'
const requests = []
const fetchData = globalThis.fetch
globalThis.chrome = {
  runtime: { getURL: path => 'chrome-extension://test' + path },
  permissions: { contains: async () => false },
}
globalThis.fetch = async url => {
  requests.push(url)
  if (url.startsWith('data:')) return fetchData(url)
  return new Response('globe', { headers: { 'content-type': 'image/png' } })
}

test('SHA-256 uses padded lowercase hex', async () => {
  assert.equal(await hashIcon(new Blob(['abc'])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('rejects generic globe, never fetches unpermitted tab URL', async () => {
  assert.equal(await captureIcon(page, 'https://example.org/icon.png'), undefined)
  assert.equal(await pickFaviconSrc(page, '', 32), '')
  assert.ok(requests.every(url => url.startsWith('chrome-extension://test/_favicon/')))
})

test('centers a non-square image, hashes the normalized PNG, and enforces size limit', async () => {
  const source = 'data:image/png;base64,YWJj'
  let output = new Blob(['normalized'], { type: 'image/png' })
  let dimensions, draw, closed = 0
  globalThis.createImageBitmap = async () => ({ width: 40, height: 20, close() { closed++ } })
  globalThis.OffscreenCanvas = class {
    constructor(...args) { dimensions = args }
    getContext() { return { drawImage: (_, ...args) => { draw = args } } }
    async convertToBlob() { return output }
  }
  const hash = await captureIcon(page, source)
  assert.equal(hash, await hashIcon(output))
  assert.equal(saved.get(hash), output)
  assert.deepEqual(dimensions, [32, 32])
  assert.deepEqual(draw, [0, 8, 32, 16])
  output = new Blob([new Uint8Array(16385)], { type: 'image/png' })
  assert.equal(await captureIcon(page, source), undefined)
  assert.equal(closed, 2)
  assert.equal(saved.size, 1)
})
