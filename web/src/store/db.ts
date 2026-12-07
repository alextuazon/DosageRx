// Minimal promise wrapper over IndexedDB. Two stores:
//   meta    : the vault meta record (salts, wrapped key, lockout counters). Not secret.
//   records : encrypted records { id, kind, v, iv, ct }.

export const DB_NAME = 'dosagerx'

export interface Db {
  get<T>(store: 'meta' | 'records', key: string): Promise<T | undefined>
  getAll<T>(store: 'meta' | 'records'): Promise<T[]>
  put(store: 'meta' | 'records', value: unknown): Promise<void>
  putMany(store: 'records', values: unknown[], clearFirst: boolean): Promise<void>
  delete(store: 'meta' | 'records', key: string): Promise<void>
  close(): void
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })

const done = (t: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('transaction aborted'))
  })

export async function openDb(name = DB_NAME, factory: IDBFactory = indexedDB): Promise<Db> {
  const r = factory.open(name, 1)
  r.onupgradeneeded = () => {
    const db = r.result
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' })
    if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' })
  }
  const db = await req(r)
  let closed = false
  // Another tab or a wipe wants to delete/upgrade: let go so it is not blocked.
  db.onversionchange = () => {
    closed = true
    db.close()
  }
  const tx = (store: 'meta' | 'records', mode: IDBTransactionMode = 'readonly') => {
    if (closed) throw new Error('Storage was closed by another window or an erase. Reload DosageRx.')
    return db.transaction(store, mode)
  }
  return {
    get: async (store, key) => req(tx(store).objectStore(store).get(key)),
    getAll: async (store) => req(tx(store).objectStore(store).getAll()),
    async put(store, value) {
      const t = tx(store, 'readwrite')
      t.objectStore(store).put(value)
      await done(t)
    },
    async putMany(store, values, clearFirst) {
      const t = tx(store, 'readwrite')
      const s = t.objectStore(store)
      if (clearFirst) s.clear()
      for (const v of values) s.put(v)
      await done(t)
    },
    async delete(store, key) {
      const t = tx(store, 'readwrite')
      t.objectStore(store).delete(key)
      await done(t)
    },
    close: () => {
      closed = true
      db.close()
    },
  }
}

/** Deletes the whole database. Close every open connection first, or this stays blocked. */
export function deleteDb(name = DB_NAME, factory: IDBFactory = indexedDB): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = factory.deleteDatabase(name)
    r.onsuccess = () => resolve()
    r.onerror = () => reject(r.error)
    // 'blocked' only means other connections are still closing (they close on versionchange);
    // success follows once they have.
    r.onblocked = () => {}
  })
}
