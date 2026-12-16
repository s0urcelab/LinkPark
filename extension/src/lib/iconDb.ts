const STORE = 'icons'
const CHANNEL = 'linkpark:icons'
const RETENTION = 30 * 24 * 60 * 60 * 1000
let connection: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('linkpark-icons', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE)
      store.createIndex('savedAt', 'savedAt')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onclose = db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  }).catch((err) => {
    connection = undefined
    throw err
  })
}

// Resolve writes only after commit: another extension context can immediately read the blob.
async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    tx.onabort = () => reject(tx.error ?? new Error('Icon transaction aborted'))
    const request = run(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request.result)
  })
}

export async function hashIcon(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export async function getIcon(hash: string): Promise<Blob | undefined> {
  const row = await transact('readonly', store => store.get(hash))
  return row?.blob
}

export async function putIcon(hash: string, blob: Blob): Promise<void> {
  await transact('readwrite', store => store.put({ blob, savedAt: Date.now() }, hash))
  // A separate sender also reaches subscribers in the writing context.
  if (typeof BroadcastChannel !== 'undefined') {
    const sender = new BroadcastChannel(CHANNEL)
    sender.postMessage(hash)
    sender.close()
  }
}

let receiver: BroadcastChannel | undefined
const listeners = new Map<string, Set<() => void>>()

export function onIcon(hash: string, callback: () => void): () => void {
  if (!receiver && typeof BroadcastChannel !== 'undefined') {
    receiver = new BroadcastChannel(CHANNEL)
    receiver.onmessage = ({ data }) => listeners.get(data)?.forEach(fn => fn())
  }
  const callbacks = listeners.get(hash) ?? new Set<() => void>()
  callbacks.add(callback)
  listeners.set(hash, callbacks)
  return () => {
    callbacks.delete(callback)
    if (!callbacks.size) listeners.delete(hash)
    if (!listeners.size) {
      receiver?.close()
      receiver = undefined
    }
  }
}

export async function iconKeys(): Promise<string[]> {
  return await transact('readonly', store => store.getAllKeys()) as string[]
}

export async function pruneIcons(keep: Set<string>): Promise<void> {
  await transact('readwrite', store => {
    const old = IDBKeyRange.upperBound(Date.now() - RETENTION, true)
    const request = store.index('savedAt').openKeyCursor(old)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      if (!keep.has(cursor.primaryKey as string)) store.delete(cursor.primaryKey)
      cursor.continue()
    }
    return request
  })
}
