// Đọc `orders.json` của extension Posh NFG và tách đơn thành Dòng fulfill (E01-REQ-08..11, 25).
// Hàm thuần, không I/O (AD-13). Server dùng để quyết; trình duyệt không tự tách.
import { z } from 'zod'
import { parsePrice } from '../settings/general.ts'

// ---------- định dạng file ----------

/** Trường mềm: nhận mọi kiểu, chuẩn hoá sau. Extension có nhiều phiên bản (0.3.2 … 1.4.4). */
const loose = z.unknown().optional()

const itemSchema = z.looseObject({
  title: loose,
  size: loose,
  price: loose,
  image: loose,
  imageBack: loose,
  sides: loose,
})

/** Bắt buộc: `orderId` 24 hex, `buyer`, `labelDownloaded`. Còn lại không bắt buộc, trường lạ bỏ qua. */
const orderSchema = z.looseObject({
  orderId: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/)
    .transform((s) => s.toLowerCase()),
  buyer: z.string().trim().min(1).max(200),
  labelDownloaded: z.boolean(),
  title: loose,
  size: loose,
  price: loose,
  earning: loose,
  date: loose,
  image: loose,
  imageBack: loose,
  sides: loose,
  items: loose,
})

const fileSchema = z.looseObject({
  extVersion: z.string().max(40).optional(),
  shop: z.string().max(200).optional(),
  exportedAt: z.string().max(60).optional(),
  orders: z.array(orderSchema).max(2000),
})

type RawOrder = z.infer<typeof orderSchema>
type RawItem = z.infer<typeof itemSchema>

export interface OrdersFile {
  extVersion: string | null
  shop: string | null
  exportedAt: string | null
  orders: RawOrder[]
}

export type ParseResult = { ok: true; file: OrdersFile } | { ok: false; error: string }

const FIELD_LABEL: Record<string, string> = {
  orderId: 'mã đơn (orderId 24 ký tự hex)',
  buyer: 'buyer',
  labelDownloaded: 'labelDownloaded (true/false)',
  orders: 'danh sách orders',
}

/** E01-REQ-10, 25: nội dung `orders.json` → đơn, hoặc lời báo lỗi tiếng Việt. Không ném lỗi. */
export function parseOrdersFile(text: string): ParseResult {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, error: 'File không phải JSON hợp lệ.' }
  }
  const parsed = fileSchema.safeParse(data)
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? []
    if (path[0] === 'orders' && typeof path[1] === 'number') {
      const field = typeof path[2] === 'string' ? FIELD_LABEL[path[2]] ?? path[2] : null
      return { ok: false, error: `Đơn thứ ${path[1] + 1} ${field ? `thiếu hoặc sai ${field}` : 'sai định dạng'}.` }
    }
    return { ok: false, error: 'File không đúng định dạng orders.json của extension (thiếu danh sách orders).' }
  }
  const f = parsed.data
  return { ok: true, file: { extVersion: f.extVersion ?? null, shop: f.shop ?? null, exportedAt: f.exportedAt ?? null, orders: f.orders } }
}

// ---------- chuẩn hoá trường mềm ----------

const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
const url = (v: unknown): string | null => {
  const s = str(v)
  return /^https?:\/\//i.test(s) ? s : null
}
const money = (v: unknown): string | null => (typeof v === 'number' || typeof v === 'string' ? parsePrice(v) : null)
const sidesOf = (v: unknown): 1 | 2 | null => (v === 1 || v === 2 ? v : v === '1' || v === '2' ? (Number(v) as 1 | 2) : null)
const isoDate = (v: unknown): string | null => {
  const s = str(v)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
}

// ---------- tách đơn ----------

/** Một áo = một Dòng fulfill (INV-2). Khoá (`orderId`, `itemNo`). */
export interface PlannedRow {
  orderId: string
  /** Thứ tự áo trong đơn, từ 1. */
  itemNo: number
  title: string
  size: string
  /** Chuỗi `numeric(10,2)` hoặc null. */
  price: string | null
  image: string | null
  imageBack: string | null
  sides: 1 | 2 | null
  /** Tiền về của cả đơn, chỉ ở dòng 1 (bundle: các dòng sau null). */
  earning: string | null
}

export interface PlannedOrder {
  orderId: string
  buyer: string
  title: string
  /** Ngày đặt `yyyy-mm-dd` theo extension, hoặc null. */
  orderDate: string | null
  price: string | null
  earning: string | null
  itemCount: number
}

/**
 * E01-REQ-11: đơn → dòng, mỗi áo một dòng.
 * - `items` rỗng/không có: một dòng lấy tên, size, ảnh của đơn.
 * - Một áo: tên, size, ảnh của áo; áo có ảnh riêng (khác ảnh đơn) thì lấy số mặt và ảnh sau của áo, không thì của đơn (như app cũ).
 * - Bundle: mỗi áo một dòng `itemNo` 1..n với tên, size, giá, ảnh của áo đó; Earning chỉ ở dòng 1.
 */
export function expandOrder(o: RawOrder): PlannedRow[] {
  const earning = money(o.earning)
  const items = (Array.isArray(o.items) ? (o.items as unknown[]) : [])
    .map((x) => itemSchema.safeParse(x))
    .filter((r): r is { success: true; data: RawItem } => r.success && str(r.data.title) !== '')
    .map((r) => r.data)

  const base = { orderId: o.orderId, earning }
  if (items.length === 0)
    return [{ ...base, itemNo: 1, title: str(o.title), size: str(o.size, 40), price: money(o.price), image: url(o.image), imageBack: url(o.imageBack), sides: sidesOf(o.sides) }]

  if (items.length === 1) {
    const it = items[0]!
    const own = url(it.image) !== null && url(it.image) !== url(o.image)
    return [
      {
        ...base,
        itemNo: 1,
        title: str(it.title) || str(o.title),
        size: str(it.size, 40) || str(o.size, 40),
        price: money(it.price) ?? money(o.price),
        image: url(it.image) ?? url(o.image),
        imageBack: own ? url(it.imageBack) : url(it.imageBack) ?? url(o.imageBack),
        sides: own ? sidesOf(it.sides) : sidesOf(it.sides) ?? sidesOf(o.sides),
      },
    ]
  }

  return items.map((it, i) => ({
    orderId: o.orderId,
    itemNo: i + 1,
    title: str(it.title),
    size: str(it.size, 40),
    // Không lấy giá đơn cho áo trong bundle: đó là giá cả bundle.
    price: money(it.price),
    image: url(it.image) ?? url(o.image),
    imageBack: url(it.imageBack),
    sides: sidesOf(it.sides),
    earning: i === 0 ? earning : null,
  }))
}

export interface SkippedOrder {
  orderId: string
  buyer: string
}

export interface ImportPlan {
  orders: PlannedOrder[]
  rows: PlannedRow[]
  /** E01-REQ-08, 09: đơn chưa tải label, không có dòng. */
  skipped: SkippedOrder[]
}

/** E01-REQ-08..11: file đã đọc → đơn và dòng cần nạp, cùng đơn bị bỏ. Đơn trùng mã trong file: giữ lần đầu. */
export function planImport(file: OrdersFile): ImportPlan {
  const plan: ImportPlan = { orders: [], rows: [], skipped: [] }
  const seen = new Set<string>()
  for (const o of file.orders) {
    if (seen.has(o.orderId)) continue
    seen.add(o.orderId)
    if (!o.labelDownloaded) {
      plan.skipped.push({ orderId: o.orderId, buyer: o.buyer })
      continue
    }
    const rows = expandOrder(o)
    plan.rows.push(...rows)
    plan.orders.push({
      orderId: o.orderId,
      buyer: o.buyer,
      title: str(o.title),
      orderDate: isoDate(o.date),
      price: money(o.price),
      earning: money(o.earning),
      itemCount: rows.length,
    })
  }
  return plan
}
