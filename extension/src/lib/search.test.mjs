import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterBookmarks, byRelevance, matchDetails, tagToken } from './search.ts'
import { buildTagList, relatedTags } from './tags.ts'
import { splitMatches } from './highlight.ts'

const a = { title: '浏览器的工作方式', url: 'https://example.org/react', tags: ['技术', 'IT', '前端'] }
const b = { title: 'React 源码', url: 'https://example.org/', tags: ['技术', 'IT'] }
const c = { title: '找工作', url: 'https://example.org/jobs', tags: [] }
const view = [a, b, c]
const tags = buildTagList(view, {})

test('keywords can span title, URL and tags, with AND semantics', () => {
  assert.deepEqual(filterBookmarks(view, '  REACT   工作 前端 ', ['it', '技术']), [a])
  assert.deepEqual(filterBookmarks(view, '源码 工作', []), [])
  assert.deepEqual(filterBookmarks(view, '工作', ['']), [c])
})

test('removing tags restores global matches without losing the query', () => {
  const global = filterBookmarks(view, '工作', [])
  assert.deepEqual(global, [a, c])
  assert.deepEqual(filterBookmarks(global, '', ['技术', 'IT']), [a])
  assert.deepEqual(filterBookmarks(global, '', ['技术', '']), [])
})

test('suggestions narrow results; explicit # completion also includes universal tags', () => {
  assert.deepEqual(relatedTags([a, b], [], tags).map((t) => [t.name, t.count]), [['前端', 1]])
  assert.deepEqual(relatedTags([a], ['技术', 'it'], tags), [])
  assert.deepEqual(relatedTags([a], ['技术', 'it'], tags, true).map((t) => t.name), ['前端'])
  assert.deepEqual(relatedTags([], [], tags), [])
})

test('tag token keeps prior words and ignores fragments', () => {
  assert.deepEqual(tagToken('源码 #IT'), { prefix: '源码', term: 'it' })
  assert.deepEqual(tagToken('#'), { prefix: '', term: '' })
  assert.equal(tagToken('C#'), null)
  assert.equal(tagToken('https://example.org/#link'), null)
})

test('relevance prefers titles and preserves ties and original array', () => {
  assert.deepEqual(byRelevance([a, b], 'react'), [b, a])
  assert.deepEqual(byRelevance([b, a], '技术'), [b, a])
  assert.deepEqual(byRelevance(view, ''), [a, b, c])
})

test('hidden matches explain tag and long path hits', () => {
  const details = matchDetails({ ...a, url: 'https://example.org/some/long/path/react' }, '前端 工作 React')
  assert.deepEqual(details.tags, ['前端'])
  assert.ok(details.snippet.includes('react'))
  assert.equal(matchDetails(a, '工作').snippet, '')
})

test('literal highlighting respects punctuation and stash phrase mode', () => {
  const matched = (phrase) => splitMatches('C++ and [React]', 'c++ [react]', phrase).filter((s) => s.match).map((s) => s.text)
  assert.deepEqual(matched(false), ['C++', '[React]'])
  assert.deepEqual(matched(true), [])
})
