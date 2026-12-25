/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

export type StoredIndex = {
  version: string
  offsets: [number, number, number, number][]
  vectors: number[][]
}
export type DocumentCache = {
  invalidate?: (ids: number[]) => Promise<void>
  get: (id: number) => Promise<StoredIndex | undefined>
  put: (id: number, value: StoredIndex) => Promise<void>
}

// A single atomic record per document and embedding configuration.
// Never store the source, credential, query or answer.
async function access<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('knowledge-vectors-v1', 1)
    open.addEventListener('upgradeneeded', () =>
      open.result.createObjectStore('documents')
    )
    open.addEventListener('success', () => resolve(open.result))
    open.addEventListener('error', () => reject(open.error))
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('documents', mode)
      const op = request(tx.objectStore('documents'))
      tx.addEventListener('complete', () => resolve(op.result))
      tx.addEventListener('abort', () => reject(tx.error))
    })
  } finally {
    db.close()
  }
}

export function documentCache(
  owner: number,
  model: string,
  credential: string
): DocumentCache {
  const key = (id: number) => [owner, id, model.trim(), credential]
  // One cache handle per search. A concurrent clear invalidates pending writes.
  let generation: Promise<number> | undefined
  return {
    invalidate: async (ids) => {
      await access('readwrite', (store) => {
        for (const id of ids) store.delete(key(id))
        return advanceGeneration(store, owner)
      })
    },
    get: async (id) => {
      generation ??= access<number | undefined>('readonly', (store) =>
        store.get(owner)
      ).then((value) => value ?? 0)
      await generation
      return access<StoredIndex | undefined>('readonly', (store) =>
        store.get(key(id))
      )
    },
    put: async (id, value) => {
      const expected = await generation
      await access('readwrite', (store) => {
        const current = store.get(owner)
        current.addEventListener('success', () => {
          if ((current.result ?? 0) === expected) store.put(value, key(id))
        })
        return current
      })
    },
  }
}

function advanceGeneration(store: IDBObjectStore, owner: number) {
  const current = store.get(owner)
  current.addEventListener('success', () =>
    store.put((current.result ?? 0) + 1, owner)
  )
  return current
}
export async function clearDocumentIndexes(owner: number, id?: number) {
  if (typeof indexedDB === 'undefined') return
  const prefix = id === undefined ? [owner] : [owner, id]
  await access('readwrite', (store) => {
    store.delete(IDBKeyRange.bound(prefix, [...prefix, []]))
    return advanceGeneration(store, owner)
  })
}
