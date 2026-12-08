// Duyệt thư mục `Fullfill`: `<dd-mm-yyyy>/<shop>/orders.json` và label `*.pdf` (E01-REQ-02, 03, 14).
// Chỉ đọc qua một interface thư mục tối thiểu, để test bằng thư mục giả và để trình duyệt bọc File System Access.

export interface ScanFile {
  kind: 'file'
  name: string
  text(): Promise<string>
  bytes(): Promise<Uint8Array>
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

/** Đuôi file label. Extension lưu `<orderId>.pdf`. */
export const LABEL_EXT = /\.pdf$/i

export interface FoundFile {
  /** `orders`: `orders.json`; `label`: một file PDF trong thư mục Shop. */
  kind: 'orders' | 'label'
  /** Tên file, không có thư mục: `6b16baa5cb00f344aaa1a661.pdf`. */
  name: string
  /** Tên thư mục Shop, chữ thường. */
  shop: string
  /** Ngày của thư mục, `yyyy-mm-dd`. */
  date: string
  /** Đường dẫn trong thư mục gốc, để hiện cho người: `08-12-2026/trudismith965/orders.json`. */
  fileName: string
  file: ScanFile
}

/**
 * Tìm `orders.json` và label PDF của các thư mục ngày nằm trong `dates`. Thư mục ngày cũ hơn, thư mục khác (`Bao-cao`…),
 * thư mục Shop tên lạ, file ẩn: bỏ qua. Thư mục Shop chỉ có label (chưa có `orders.json`) vẫn trả label.
 * Chỉ đọc, không mở file. Kết quả: ngày mới trước, trong ngày theo tên Shop; trong Shop `orders.json` trước, label theo tên.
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
        if (entry.kind !== 'file' || entry.name.startsWith('.')) continue
        const kind = entry.name === ORDERS_FILE ? 'orders' : LABEL_EXT.test(entry.name) ? 'label' : null
        if (kind) found.push({ kind, name: entry.name, shop, date, fileName: `${dayDir.name}/${shopDir.name}/${entry.name}`, file: entry })
      }
    }
  }
  const rank = (f: FoundFile) => (f.kind === 'orders' ? 0 : 1)
  return found.sort((a, b) => b.date.localeCompare(a.date) || a.shop.localeCompare(b.shop) || rank(a) - rank(b) || a.name.localeCompare(b.name))
}
