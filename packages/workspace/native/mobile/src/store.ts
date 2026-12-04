import { emptyWorkspace, upgradeWorkspace, size, type Workspace } from './model.ts'

const STORE = 'workspace'
let database: Promise<IDBDatabase> | undefined
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('alfred-workspace-mobile', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onerror = () => { database = undefined; reject(new Error('No se puede abrir el almacenamiento local.')) }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); database = undefined }
      resolve(db)
    }
  })
}

export async function transact(change?: (workspace: Workspace) => void): Promise<Workspace> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, change ? 'readwrite' : 'readonly', { durability: 'strict' })
    const store = tx.objectStore(STORE)
    const read = store.get('current')
    let current: Workspace
    let failure: unknown
    read.onsuccess = () => {
      current = upgradeWorkspace(read.result ?? emptyWorkspace())
      if (!change) return
      try {
        change(current)
        if (size(JSON.stringify(current)) > 16 * 1024 * 1024) throw new Error('El almacenamiento del MVP llegó a su límite de 16 MiB.')
        store.put(current, 'current')
      } catch (error) { failure = error; tx.abort() }
    }
    tx.oncomplete = () => resolve(current)
    tx.onabort = () => reject(failure ?? new Error('No se pudo guardar en este dispositivo.'))
  })
}
