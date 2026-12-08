// Duyệt thư mục `Fullfill`: `<dd-mm-yyyy>/<shop>/orders.json` (E01-REQ-02, 03).
// Chỉ đọc qua một interface thư mục tối thiểu, để test bằng thư mục giả và để trình duyệt bọc File System Access.

export interface ScanFile {
  kind: 'file'
  name: string
  text(): Promise<string>
}

export interface ScanDir {
  kind: 'directory'
  name: string
  children(): AsyncIterable<ScanEntry>
}

export type ScanEntry = ScanFile | ScanDir

export const ORDERS_FILE = 'orders.json'

/** Số ngày quét: hôm nay, hôm qua, hôm kia theo giờ Việt Nam (quyết định 2026-12-08). */
export const IMPORT_WINDOW_DAYS = 3

/** Tên thư mục Shop = closet Poshmark. Chặn tên lạ lọt vào DB. */
export const SHOP_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/

const VN_OFFSET_MS = 7 * 60 * 60 * 1000 // Asia/Ho_Chi_Minh, không có giờ mùa hè

/** Các ngày `yyyy-mm-dd` trong cửa sổ quét, mới nhất trước. */
export function importWindow(now: Date, days = IMPORT_WINDOW_DAYS): string[] {
  const today = new Date(now.getTime() + VN_OFFSET_MS)
  return Array.from({ length: days }, (_, i) => new Date(today.getTime() - i * 86_400_000).toISOString().slice(0, 10))
}

/** `08-12-2026` → `2026-12-08`; tên không phải ngày thật → null. */
export function folderToDate(name: string): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(name)
  if (!m) return null
  const iso = `${m[3]}-${m[2]}-${m[1]}`
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}

/** `2026-12-08` → `08-12-2026`. */
export const dateToFolder = (iso: string) => iso.split('-').reverse().join('-')

export interface FoundFile {
  /** Tên thư mục Shop, chữ thường. */
  shop: string
  /** Ngày của thư mục, `yyyy-mm-dd`. */
  date: string
  /** Đường dẫn trong thư mục gốc, để hiện cho người: `08-12-2026/trudismith965/orders.json`. */
  fileName: string
  file: ScanFile
}

/**
 * Tìm `orders.json` của các thư mục ngày nằm trong `dates`. Thư mục ngày cũ hơn, thư mục khác (`Bao-cao`…),
 * thư mục Shop không có `orders.json` hay tên lạ: bỏ qua. Chỉ đọc, không mở file.
 * Kết quả: ngày mới trước, trong ngày theo tên Shop.
 */
export async function scanRoot(root: ScanDir, dates: readonly string[]): Promise<FoundFile[]> {
  const wanted = new Set(dates)
  const found: FoundFile[] = []
  for await (const dayDir of root.children()) {
    if (dayDir.kind !== 'directory') continue
    const date = folderToDate(dayDir.name)
    if (!date || !wanted.has(date)) continue
    for await (const shopDir of dayDir.children()) {
      if (shopDir.kind !== 'directory') continue
      const shop = shopDir.name.trim().toLowerCase()
      if (!SHOP_NAME.test(shop)) continue
      for await (const entry of shopDir.children()) {
        if (entry.kind === 'file' && entry.name === ORDERS_FILE) {
          found.push({ shop, date, fileName: `${dayDir.name}/${shopDir.name}/${ORDERS_FILE}`, file: entry })
          break
        }
      }
    }
  }
  return found.sort((a, b) => b.date.localeCompare(a.date) || a.shop.localeCompare(b.shop))
}
