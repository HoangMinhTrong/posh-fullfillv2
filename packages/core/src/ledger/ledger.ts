// Sổ Dòng fulfill (E03-REQ-01..09): sửa ô có nguồn, giá vốn theo bảng, dòng sẵn sàng, ghi sổ theo đơn.
// Hàm thuần, không I/O (AD-13). Server dùng để quyết; trình duyệt chỉ hiển thị kết quả.
import { parsePrice, type CostEntry } from '../settings/general.ts'

// ---------- trường và nguồn ----------

/** Trường chữ người sửa được trên Dòng fulfill (E03-REQ-01). */
export const TEXT_FIELDS = ['size', 'color', 'garmentType', 'printTech', 'designFront', 'designBack', 'mockupFront', 'mockupBack', 'variant', 'note'] as const
/** Trường tiền (USD, `numeric(10,2)`): chuỗi "13.60" hoặc null. */
export const MONEY_FIELDS = ['earning', 'cost'] as const
export const EDITABLE_FIELDS = [...TEXT_FIELDS, ...MONEY_FIELDS] as const

export type TextField = (typeof TEXT_FIELDS)[number]
export type MoneyField = (typeof MONEY_FIELDS)[number]
export type EditableField = (typeof EDITABLE_FIELDS)[number]

/** Độ dài lớn nhất của ô chữ (link Drive dài nhất khoảng 100 ký tự; ghi chú dài hơn). */
export const TEXT_MAX: Record<TextField, number> = {
  size: 10,
  color: 60,
  garmentType: 60,
  printTech: 30,
  designFront: 500,
  designBack: 500,
  mockupFront: 500,
  mockupBack: 500,
  variant: 100,
  note: 500,
}

export const FIELD_LABEL: Record<EditableField, string> = {
  size: 'Size',
  color: 'Màu',
  garmentType: 'Loại áo',
  printTech: 'Công nghệ in',
  designFront: 'Design MT',
  designBack: 'Design MS',
  mockupFront: 'Mockup MT',
  mockupBack: 'Mockup MS',
  variant: 'Variant',
  note: 'Ghi chú',
  earning: 'Earning',
  cost: 'Giá vốn',
}

/** Nguồn của một ô (AD-11): người nhập > catalog > tự động. Trường chưa có nguồn = chưa ai đặt (giá trị từ orders.json hoặc trống). */
export const SOURCES = ['nguoi', 'catalog', 'tu_dong'] as const
export type Source = (typeof SOURCES)[number]
export type Sources = Partial<Record<EditableField, Source>>

const RANK: Record<Source, number> = { tu_dong: 1, catalog: 2, nguoi: 3 }

/** INV-5: `a` đứng trên `b` (chưa có nguồn đứng dưới mọi nguồn). */
export const outranks = (a: Source, b: Source | undefined) => RANK[a] > (b ? RANK[b] : 0)

/** Giá trị nguồn `next` được thay giá trị nguồn `current` khi bằng hoặc cao hơn. */
export const canReplace = (next: Source, current: Source | undefined) => !current || !outranks(current, next)

// ---------- sửa ô ----------

export type LedgerFields = Record<TextField, string> & Record<MoneyField, string | null>

export interface EditableRow extends LedgerFields {
  sources: Sources
}

/** Giá trị người gửi: chữ cho trường chữ; chữ, số hoặc null (xoá) cho trường tiền. */
export type RowPatch = Partial<Record<EditableField, string | number | null>>

export interface FieldChange {
  field: EditableField
  oldValue: string | null
  newValue: string | null
}

export type EditResult = { ok: true; row: EditableRow; changes: FieldChange[] } | { ok: false; field: EditableField; error: string }

const isText = (f: string): f is TextField => (TEXT_FIELDS as readonly string[]).includes(f)

const norm = (s: string) => s.trim().toLowerCase()

/** E03-REQ-04: giá vốn của loại áo + size trong bảng (không phân biệt hoa thường), hoặc null. */
export function lookupCost(costs: readonly CostEntry[], garmentType: string, size: string): string | null {
  if (!garmentType.trim() || !size.trim()) return null
  const hit = costs.find((c) => norm(c.garmentType) === norm(garmentType) && norm(c.size) === norm(size))
  return hit ? hit.price : null
}

/**
 * E03-REQ-01, 02, 04, INV-5: áp các ô người sửa lên dòng.
 * - Ô đổi giá trị thì lấy nguồn `nguoi`; gửi lại đúng giá trị cũ thì không đổi gì.
 * - Trường tiền nhận "13,6", "13.60", 13.6; chuỗi rỗng hoặc null là xoá.
 * - Sau đó, nếu giá vốn không do nguồn cao hơn `tu_dong` đặt, giá vốn lấy lại từ bảng theo loại + size.
 *   Người xoá giá vốn thì giá vốn quay về bảng.
 * Trả mọi ô đổi (kể cả giá vốn tự tính) để ghi nhật ký.
 */
export function applyEdit(row: EditableRow, patch: RowPatch, costs: readonly CostEntry[]): EditResult {
  const next: EditableRow = { ...row, sources: { ...row.sources } }
  const changes: FieldChange[] = []
  const set = (field: EditableField, value: string | null, source: Source | undefined) => {
    const old = next[field]
    if (old === value) return
    ;(next as unknown as Record<EditableField, string | null>)[field] = value
    if (source) next.sources[field] = source
    else delete next.sources[field]
    const prev = changes.find((c) => c.field === field)
    if (prev) prev.newValue = value
    else changes.push({ field, oldValue: old, newValue: value })
  }

  // Người gõ lại đúng giá trị máy/catalog đặt: giá trị thành của người (INV-5), ghi nhật ký.
  const confirm = (field: EditableField) => {
    const value = next[field]
    if (value == null || value === '' || next.sources[field] === 'nguoi') return
    next.sources[field] = 'nguoi'
    changes.push({ field, oldValue: value, newValue: value })
  }

  for (const field of EDITABLE_FIELDS) {
    if (!(field in patch)) continue
    const raw = patch[field]
    if (isText(field)) {
      if (typeof raw !== 'string') return { ok: false, field, error: `${FIELD_LABEL[field]} phải là chữ.` }
      const value = raw.trim()
      if (value.length > TEXT_MAX[field]) return { ok: false, field, error: `${FIELD_LABEL[field]} dài quá ${TEXT_MAX[field]} ký tự.` }
      if (value !== next[field]) set(field, value, value === '' ? undefined : 'nguoi')
      else confirm(field)
      continue
    }
    const text = raw == null ? '' : String(raw).trim()
    if (text === '') {
      set(field, null, undefined)
      continue
    }
    const value = parsePrice(text)
    if (value === null) return { ok: false, field, error: `${FIELD_LABEL[field]} không hợp lệ: cần số không âm, tối đa 2 chữ số lẻ, ví dụ 13,60.` }
    if (value !== next[field]) set(field, value, 'nguoi')
    else confirm(field)
  }

  // E03-REQ-04: giá vốn theo bảng khi người (hoặc catalog) chưa đặt.
  if (canReplace('tu_dong', next.sources.cost)) {
    const price = lookupCost(costs, next.garmentType, next.size)
    if (price !== null) set('cost', price, 'tu_dong')
    else if (next.sources.cost === 'tu_dong') set('cost', null, undefined)
  }
  return { ok: true, row: next, changes }
}

// ---------- dòng sẵn sàng ----------

/** Ô thiếu, theo thứ tự hiện cho người. `bundleItems`: đơn chưa nạp đủ áo. */
export const MISSING_KEYS = ['order', 'ledgeredOrder', 'label', 'tracking', 'shopCode', 'size', 'color', 'garmentType', 'earning', 'bundleItems'] as const
export type MissingKey = (typeof MISSING_KEYS)[number]

export const MISSING_LABEL: Record<MissingKey, string> = {
  order: 'Đơn chưa có trong orders.json',
  ledgeredOrder: 'Đơn đã ghi sổ một phần',
  label: 'Label',
  tracking: 'Tracking',
  shopCode: 'Mã acc',
  size: 'Size',
  color: 'Màu',
  garmentType: 'Loại áo',
  earning: 'Earning',
  bundleItems: 'Áo của bundle',
}

export interface ReadinessRow {
  itemNo: number
  size: string
  color: string
  garmentType: string
  earning: string | null
}

export interface ReadinessContext {
  /** Đơn có label. */
  hasLabel: boolean
  tracking: string | null
  /** Mã acc của shop trong cài đặt chung; null = shop chưa có trong cài đặt. */
  shopCode: string | null
  /** Đơn tạo từ label lạc, chưa có trong orders.json: lần nạp sau sẽ điền đơn, nên chưa ghi sổ được. */
  placeholder: boolean
}

/**
 * E03-REQ-05: ô còn thiếu để dòng sẵn sàng. Rỗng = sẵn sàng.
 * Cần: label, tracking, mã acc của shop, size, màu, loại áo; earning chỉ ở dòng 1 (dòng sau của bundle không cần).
 */
export function missingFields(row: ReadinessRow, ctx: ReadinessContext): MissingKey[] {
  const out: MissingKey[] = []
  if (ctx.placeholder) out.push('order')
  if (!ctx.hasLabel) out.push('label')
  else if (!ctx.tracking?.trim()) out.push('tracking')
  if (!ctx.shopCode?.trim()) out.push('shopCode')
  if (!row.size.trim()) out.push('size')
  if (!row.color.trim()) out.push('color')
  if (!row.garmentType.trim()) out.push('garmentType')
  if (row.itemNo === 1 && row.earning == null) out.push('earning')
  return out
}

// ---------- ghi sổ ----------

export type RowStatus = 'draft' | 'ledgered'

export interface LedgerOrderInput {
  orderId: string
  itemCount: number
  rows: { id: string; status: RowStatus; missing: readonly MissingKey[] }[]
}

export interface HeldOrder {
  orderId: string
  missing: MissingKey[]
}

export interface LedgerPlan {
  /** Đơn ghi sổ được: mọi dòng nháp của đơn. */
  ready: { orderId: string; rowIds: string[] }[]
  /** Đơn còn dòng nháp nhưng chưa ghi sổ được (INV-8), kèm ô thiếu gộp của mọi áo. */
  held: HeldOrder[]
}

/**
 * E03-REQ-06, 07, 08, INV-8: chia đơn thành ghi sổ được / giữ lại. Theo đơn, không theo dòng.
 * - Đơn không còn dòng nháp: bỏ qua (ghi sổ một lần).
 * - Đơn chưa đủ dòng theo `itemCount`, hoặc một dòng nháp còn thiếu ô: giữ cả đơn.
 */
export function planLedger(orders: readonly LedgerOrderInput[]): LedgerPlan {
  const plan: LedgerPlan = { ready: [], held: [] }
  for (const o of orders) {
    const drafts = o.rows.filter((r) => r.status === 'draft')
    if (drafts.length === 0) continue
    const missing = new Set<MissingKey>(drafts.flatMap((r) => r.missing))
    if (o.rows.length < o.itemCount) missing.add('bundleItems')
    // INV-8: đơn đã ghi sổ một phần (nạp thêm áo sau khi ghi sổ) không ghi sổ áo mới riêng lẻ; sửa sau ghi sổ thuộc story 3.3.
    if (drafts.length < o.rows.length) missing.add('ledgeredOrder')
    if (missing.size > 0) plan.held.push({ orderId: o.orderId, missing: MISSING_KEYS.filter((k) => missing.has(k)) })
    else plan.ready.push({ orderId: o.orderId, rowIds: drafts.map((r) => r.id) })
  }
  return plan
}

/** Việc outbox của một đơn đã ghi sổ: tải label lên Drive rồi ghi sheet Team (AD-7, story 3.2). */
export const OUTBOX_SYNC = 'sync_order'
