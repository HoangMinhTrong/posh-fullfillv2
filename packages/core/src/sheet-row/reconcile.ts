// Đối chiếu sheet Team với sổ (story 3.4, AD-9, INV-12). Hàm thuần, không I/O (AD-13).
// So ô trên sheet với giá trị đọc lại lần trước (không với chuỗi app gửi: Google đổi định dạng), rồi quyết ô đổi vào app thế nào.
import { normalizeTracking } from '../label/tracking.ts'
import { TEXT_FIELDS, TEXT_MAX, type EditableField, type TextField } from '../ledger/ledger.ts'
import { parsePrice } from '../settings/general.ts'
import type { SheetCells } from './sheet-row.ts'
import { WRITE_FIELDS } from './sheet-row.ts'
import type { SheetFieldKey } from '../settings/columns.ts'

/**
 * E03-REQ-26, 27: trường có ô trên sheet khác giá trị đọc lại lần trước.
 * Trường chưa có trong `readBack` (chưa đọc, hoặc worker vừa ghi ô đó) chỉ lấy làm mốc, không tính là người sửa.
 */
export function diffReadBack(readBack: SheetCells | null | undefined, current: SheetCells): SheetFieldKey[] {
  if (!readBack) return []
  return WRITE_FIELDS.filter((k) => k in current && k in readBack && readBack[k] !== current[k])
}

export interface SheetToAppContext {
  /** Dòng đầu của nhóm (áo ghi sổ cùng lần): chỉ dòng này có giá trị ô gộp. */
  first: boolean
  /** Số áo của nhóm: Cost của bundle là tổng, không chia được. */
  groupSize: number
}

export type SheetToApp = { kind: 'field'; field: EditableField; value: string } | { kind: 'tracking'; value: string } | { kind: 'log' }

const isText = (k: string): k is TextField => (TEXT_FIELDS as readonly string[]).includes(k)

/**
 * E03-REQ-27: giá trị một ô người sửa trên sheet → thay đổi trong app.
 * - Ô chữ (Size, Color, …): giá trị đã trim; dài quá giới hạn → chỉ nhật ký.
 * - Earning: số kiểu VN ("14,2" → "14.20") vào dòng đầu nhóm; Cost: chỉ áo đơn (bundle là tổng) → chỉ nhật ký.
 * - Tracking: chuẩn hoá USPS/UPS; sai định dạng → chỉ nhật ký.
 * - Cột không có trong app (Team, Seller, ID Order, Trạng thái, Image MT, Sleeve, …) → chỉ nhật ký.
 */
export function sheetToApp(field: SheetFieldKey, value: string, ctx: SheetToAppContext): SheetToApp {
  if (isText(field)) {
    const v = value.trim()
    return v.length > TEXT_MAX[field] ? { kind: 'log' } : { kind: 'field', field, value: v }
  }
  if (field === 'earning' || field === 'cost') {
    if (!ctx.first || (field === 'cost' && ctx.groupSize > 1)) return { kind: 'log' }
    const price = parsePrice(value)
    return price === null ? { kind: 'log' } : { kind: 'field', field, value: price }
  }
  if (field === 'tracking' && ctx.first) {
    const t = normalizeTracking(value)
    return t ? { kind: 'tracking', value: t } : { kind: 'log' }
  }
  return { kind: 'log' }
}
