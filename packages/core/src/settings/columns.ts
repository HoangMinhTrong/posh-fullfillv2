// Ánh xạ cột sheet Team (E05-REQ-14, 16, 17). Hàm thuần, không I/O (AD-13).
// Tìm cột theo tên tiêu đề, không theo vị trí (INV-3). Thiếu tên thì báo, không đoán (INV-4).

export interface SheetField {
  key: string
  /** Nhãn tiếng Việt hiện trên màn hình. */
  label: string
  /** Cột trong sheet Team lúc viết app cũ (B..AB). Chỉ để tham khảo; app tìm cột theo tên. */
  column: string
  /** Tên tiêu đề app cũ dùng (`rows.ts` HEADER). */
  header: string
  /** false: sheet tự tính hoặc người khác điền, E03 không ghi cột này (INV-9). */
  appWrites: boolean
}

export const SHEET_FIELDS = [
  { key: 'month', label: 'Tháng', column: 'B', header: 'Month', appWrites: true },
  { key: 'date', label: 'Ngày', column: 'C', header: 'Date', appWrites: true },
  { key: 'team', label: 'Team', column: 'D', header: 'Team', appWrites: true },
  { key: 'seller', label: 'Người ghi (Seller)', column: 'E', header: 'Seller', appWrites: true },
  { key: 'account', label: 'Mã acc', column: 'F', header: 'Tên acc', appWrites: true },
  { key: 'customerId', label: 'Buyer', column: 'G', header: 'ID Cus.', appWrites: true },
  { key: 'orderId', label: 'ID Order (công thức)', column: 'H', header: 'ID Order', appWrites: true },
  { key: 'size', label: 'Size', column: 'I', header: 'Size', appWrites: true },
  { key: 'color', label: 'Màu', column: 'J', header: 'Color', appWrites: true },
  { key: 'earning', label: 'Earning', column: 'K', header: 'Earning', appWrites: true },
  { key: 'cost', label: 'Giá vốn', column: 'L', header: 'Cost', appWrites: true },
  { key: 'roi', label: 'ROI (sheet tự tính)', column: 'M', header: 'ROI', appWrites: false },
  { key: 'quantity', label: 'Số lượng', column: 'N', header: 'SL', appWrites: true },
  { key: 'status', label: 'Trạng thái', column: 'O', header: 'Trạng thái', appWrites: true },
  { key: 'garmentType', label: 'Loại áo', column: 'P', header: 'Loại', appWrites: true },
  { key: 'label', label: 'Link label', column: 'Q', header: 'Label', appWrites: true },
  { key: 'printTech', label: 'Công nghệ in', column: 'R', header: 'Công Nghệ IN', appWrites: true },
  { key: 'designFront', label: 'Design mặt trước', column: 'S', header: 'Design MT', appWrites: true },
  { key: 'designBack', label: 'Design mặt sau', column: 'T', header: 'Design MS', appWrites: true },
  { key: 'mockupFront', label: 'Mockup mặt trước', column: 'U', header: 'Mockup MT', appWrites: true },
  { key: 'mockupBack', label: 'Mockup mặt sau', column: 'V', header: 'Mockup MS', appWrites: true },
  { key: 'imageFront', label: 'Image mặt trước', column: 'W', header: 'Image MT', appWrites: true },
  { key: 'sleeveLeft', label: 'Tay trái', column: 'X', header: 'Sleeve Left', appWrites: true },
  { key: 'sleeveRight', label: 'Tay phải', column: 'Y', header: 'Sleeve Right', appWrites: true },
  { key: 'variant', label: 'Variant', column: 'Z', header: 'Variant', appWrites: true },
  { key: 'note', label: 'Ghi chú đơn', column: 'AA', header: 'Note đơn', appWrites: true },
  { key: 'tracking', label: 'Tracking', column: 'AB', header: 'Tracking', appWrites: true },
] as const satisfies readonly SheetField[]

export type SheetFieldKey = (typeof SHEET_FIELDS)[number]['key']
export const SHEET_FIELD_KEYS = SHEET_FIELDS.map((f) => f.key) as SheetFieldKey[]

/** Trường → tên tiêu đề trong sheet Team. */
export type ColumnMap = Record<SheetFieldKey, string>

export const DEFAULT_COLUMN_MAP = Object.fromEntries(SHEET_FIELDS.map((f) => [f.key, f.header])) as ColumnMap

/** Trim, gộp khoảng trắng, không phân biệt hoa thường: "  Công  Nghệ in " khớp "Công nghệ IN". */
export const normalizeHeader = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** Ánh xạ đã lưu (có thể thiếu trường mới thêm sau) → đủ mọi trường, trường thiếu lấy mặc định. */
export function completeColumnMap(stored: Partial<Record<string, unknown>> | null | undefined): ColumnMap {
  const out = { ...DEFAULT_COLUMN_MAP }
  for (const key of SHEET_FIELD_KEYS) {
    const v = stored?.[key]
    if (typeof v === 'string' && v.trim()) out[key] = v
  }
  return out
}

/** E05-REQ-14: tên trống hoặc hai trường cùng một tên (sau khi chuẩn hoá) → lời báo; null = hợp lệ. */
export function checkColumnMap(map: ColumnMap): string | null {
  const seen = new Map<string, SheetFieldKey>()
  for (const f of SHEET_FIELDS) {
    const name = normalizeHeader(map[f.key] ?? '')
    if (!name) return `Tên cột của "${f.label}" đang trống.`
    const other = seen.get(name)
    if (other) {
      const otherLabel = SHEET_FIELDS.find((x) => x.key === other)!.label
      return `"${otherLabel}" và "${f.label}" cùng dùng tên cột "${map[f.key].trim()}".`
    }
    seen.set(name, f.key)
  }
  return null
}

export interface ResolvedColumns {
  /** Trường → chỉ số cột (0 = cột A) trong dòng tiêu đề. Chỉ có trường tìm thấy. */
  index: Partial<Record<SheetFieldKey, number>>
  /** Tên tiêu đề (như trong ánh xạ) không có trong dòng tiêu đề, theo thứ tự trường. */
  missing: string[]
}

/**
 * E05-REQ-17: tìm cột của từng trường theo tên tiêu đề. Cột đổi chỗ vẫn tìm đúng.
 * Tiêu đề lặp lại trong sheet thì lấy cột đầu tiên.
 */
export function resolveColumns(headerRow: readonly unknown[], map: ColumnMap): ResolvedColumns {
  const positions = new Map<string, number>()
  headerRow.forEach((cell, i) => {
    const name = normalizeHeader(cell == null ? '' : String(cell))
    if (name && !positions.has(name)) positions.set(name, i)
  })
  const index: ResolvedColumns['index'] = {}
  const missing: string[] = []
  for (const key of SHEET_FIELD_KEYS) {
    const i = positions.get(normalizeHeader(map[key] ?? ''))
    if (i === undefined) missing.push(map[key])
    else index[key] = i
  }
  return { index, missing }
}

/** 0 → "A", 27 → "AB". */
export function columnLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}
