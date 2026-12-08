// Quyền đọc thư mục `Fullfill` (File System Access), lưu trong IndexedDB, mỗi máy một quyền (AD-3).
// E01-REQ-01, 04, 05. Chỉ đọc: không ghi, đổi tên hay xoá file nào.
import type { ScanDir, ScanEntry } from '@pf/core'

/** Phần của File System Access app dùng. TS lib DOM chưa có đủ (`queryPermission`, `values`, `showDirectoryPicker`). */
interface FsFileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
}
export interface FsDirHandle {
  kind: 'directory'
  name: string
  values(): AsyncIterable<FsFileHandle | FsDirHandle>
  queryPermission(opts: { mode: 'read' }): Promise<PermissionState>
  requestPermission(opts: { mode: 'read' }): Promise<PermissionState>
}
type Picker = (opts: { id?: string; mode: 'read' }) => Promise<FsDirHandle>

const picker = () => (globalThis as { showDirectoryPicker?: Picker }).showDirectoryPicker

/** E01-REQ-05: Chrome, Edge trên máy tính. Safari, Firefox, điện thoại không có. */
export const folderSupported = () => typeof picker() === 'function' && typeof indexedDB !== 'undefined'

// ---------- IndexedDB ----------

const DB_NAME = 'posh-fulfill'
const STORE = 'handles'
const KEY = 'fullfill'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

/** Thư mục đã chọn trên máy này, hoặc null. */
export async function savedFolder(): Promise<FsDirHandle | null> {
  const h = await withStore<unknown>('readonly', (s) => s.get(KEY))
  return h && typeof h === 'object' && (h as FsDirHandle).kind === 'directory' ? (h as FsDirHandle) : null
}

/** E01-REQ-01: mở hộp chọn thư mục (chỉ đọc) và nhớ lại. Người bấm Huỷ → null. */
export async function pickFolder(): Promise<FsDirHandle | null> {
  const show = picker()
  if (!show) return null
  try {
    const h = await show({ id: 'posh-fulfill', mode: 'read' })
    await withStore('readwrite', (s) => s.put(h, KEY))
    return h
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null
    throw e
  }
}

/** E01-REQ-04: Chrome có thể hỏi lại quyền sau khi mở lại trình duyệt. */
export const folderPermission = (h: FsDirHandle) => h.queryPermission({ mode: 'read' })

/** Phải gọi trong lúc người bấm nút (Chrome đòi cử chỉ người dùng). */
export const askPermission = (h: FsDirHandle) => h.requestPermission({ mode: 'read' })

/** Bọc thư mục trình duyệt thành `ScanDir` của `core`. */
export function asScanDir(h: FsDirHandle): ScanDir {
  return {
    kind: 'directory',
    name: h.name,
    async *children(): AsyncIterable<ScanEntry> {
      for await (const child of h.values()) {
        if (child.kind === 'directory') yield asScanDir(child)
        else
          yield {
            kind: 'file',
            name: child.name,
            text: async () => (await child.getFile()).text(),
            bytes: async () => new Uint8Array(await (await child.getFile()).arrayBuffer()),
          }
      }
    },
  }
}
