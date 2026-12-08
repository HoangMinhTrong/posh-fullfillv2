// Cài đặt chung và giá vốn (E05-REQ-11, 12, 13). Hàm thuần, không I/O (AD-13).

export interface Shop {
  /** Tên closet Poshmark, chữ thường, ví dụ `danielle78999`. */
  closet: string
  /** Mã acc ghi vào cột "Tên acc", ví dụ `DE40`. */
  code: string
}

export interface GeneralSettings {
  team: string
  shops: Shop[]
  sheetId: string
  tabName: string
  /** Thư mục Drive chứa label theo ngày. */
  labelFolderId: string
  /** Thư mục Drive designer trả design. */
  designFolderId: string
}

/** Giá trị app cũ (`storage.ts` DEFAULT_SETTINGS). Dùng khi DB chưa có bản lưu. */
export const DEFAULT_GENERAL: GeneralSettings = {
  team: 'Trọng',
  shops: [
    { closet: 'danielle78999', code: 'DE40' },
    { closet: 'trudismith965', code: 'HT22' },
  ],
  sheetId: '11YmEoDk3KukKlmtoHzMJ1WkWIs2FTab6lYFND-s3Oxo',
  tabName: 'Team Trọng',
  labelFolderId: '1iltjzrRomj59C249usfI6hl3tIP8OcQh',
  designFolderId: '1Vrb6ssT7TEgbCHnKLqAb2_l9N51gsY2r',
}

/** Bản lưu (có thể thiếu trường mới thêm sau) → đủ trường, trường thiếu lấy mặc định. */
export function completeGeneral(stored: Partial<GeneralSettings> | null | undefined): GeneralSettings {
  return { ...DEFAULT_GENERAL, ...(stored ?? {}) }
}

export const normalizeCloset = (closet: string) => closet.trim().toLowerCase()

/** E05-REQ-12: Shop trùng closet hoặc trùng mã acc → lời báo; null = hợp lệ. */
export function checkShops(shops: readonly Shop[]): string | null {
  const closets = new Set<string>()
  const codes = new Set<string>()
  for (const s of shops) {
    const closet = normalizeCloset(s.closet)
    const code = s.code.trim().toLowerCase()
    if (closets.has(closet)) return `Shop ${closet} bị trùng.`
    if (codes.has(code)) return `Mã acc ${s.code.trim()} bị trùng.`
    closets.add(closet)
    codes.add(code)
  }
  return null
}

/** Loại áo có bảng màu ở app cũ (`chart-data.ts` STYLE). Gợi ý khi nhập giá vốn. */
export const GARMENT_TYPES = [
  'Classic T-Shirt',
  'Sweatshirt',
  'Hoodie',
  'Comfort color T-shirt',
  'Comfort color Sweatshirt',
  'Comfort color Hoodie',
] as const

export const SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'] as const

/** Giá lớn nhất `numeric(10,2)` giữ được. */
const MAX_PRICE = 99_999_999.99

/**
 * E05-REQ-13: chuỗi giá kiểu VN hoặc kiểu Mỹ → chuỗi `numeric(10,2)`.
 * "5,49" → "5.49", "5" → "5.00". Giá âm, không phải số, quá 2 chữ số lẻ → null.
 */
export function parsePrice(input: string | number): string | null {
  const text = String(input).trim().replace(/\s+/g, '')
  const m = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(text)
  if (!m) return null
  const value = Number(`${m[1]}.${m[2] ?? '0'}`)
  if (!Number.isFinite(value) || value < 0 || value > MAX_PRICE) return null
  return value.toFixed(2)
}

export interface CostEntry {
  garmentType: string
  size: string
  /** Chuỗi `numeric(10,2)`, ví dụ "5.49". */
  price: string
}

/** Khoá nhật ký và khoá tra giá: `Loại|Size`. */
export const costKey = (c: Pick<CostEntry, 'garmentType' | 'size'>) => `${c.garmentType}|${c.size}`

/** E05-REQ-13: hai dòng cùng loại + size (không phân biệt hoa thường) → lời báo; null = hợp lệ. */
export function checkCosts(costs: readonly Pick<CostEntry, 'garmentType' | 'size'>[]): string | null {
  const seen = new Set<string>()
  for (const c of costs) {
    const k = `${c.garmentType.trim().toLowerCase()}|${c.size.trim().toLowerCase()}`
    if (seen.has(k)) return `Giá vốn ${c.garmentType.trim()} size ${c.size.trim()} bị nhập hai lần.`
    seen.add(k)
  }
  return null
}

/** JSON với khoá object sắp xếp, để so hai giá trị không phụ thuộc thứ tự khoá (jsonb đổi thứ tự khoá). */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(value ?? null)
}

export interface Change {
  field: string
  oldValue: unknown
  newValue: unknown
}

/**
 * E05-REQ-11: các khoá thêm, đổi hoặc xoá giữa hai bản ghi, để ghi nhật ký.
 * Khoá mới có `oldValue` null; khoá bị xoá có `newValue` null. Không đổi gì → mảng rỗng.
 */
export function diffRecord(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>): Change[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const changes: Change[] = []
  for (const field of keys) {
    const oldValue = before[field] ?? null
    const newValue = after[field] ?? null
    if (stableJson(oldValue) !== stableJson(newValue)) changes.push({ field, oldValue, newValue })
  }
  return changes
}
