import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COLUMN_MAP,
  SHEET_FIELDS,
  checkColumnMap,
  columnLetter,
  completeColumnMap,
  normalizeHeader,
  resolveColumns,
} from './columns.ts'

const OLD_HEADER = ['Month', 'Date', 'Team', 'Seller', 'Tên acc', 'ID Cus.', 'ID Order', 'Size', 'Color', 'Earning', 'Cost', 'ROI', 'SL', 'Trạng thái', 'Loại', 'Label', 'Công Nghệ IN', 'Design MT', 'Design MS', 'Mockup MT', 'Mockup MS', 'Image MT', 'Sleeve Left', 'Sleeve Right', 'Variant', 'Note đơn', 'Tracking']

describe('SHEET_FIELDS, DEFAULT_COLUMN_MAP (E05-REQ-16)', () => {
  it('đủ 27 trường B..AB, tên tiêu đề đúng app cũ', () => {
    expect(SHEET_FIELDS).toHaveLength(27)
    expect(SHEET_FIELDS.map((f) => f.header)).toEqual(OLD_HEADER)
    expect(SHEET_FIELDS[0]!.column).toBe('B')
    expect(SHEET_FIELDS.at(-1)!.column).toBe('AB')
    expect(SHEET_FIELDS.map((f) => f.column)).toEqual(Array.from({ length: 27 }, (_, i) => columnLetter(i + 1)))
    expect(Object.values(DEFAULT_COLUMN_MAP)).toEqual(OLD_HEADER)
  })
  it('khoá camelCase duy nhất; chỉ ROI là cột app không ghi (INV-9)', () => {
    const keys = SHEET_FIELDS.map((f) => f.key)
    expect(new Set(keys).size).toBe(27)
    for (const k of keys) expect(k).toMatch(/^[a-z][a-zA-Z]*$/)
    expect(SHEET_FIELDS.filter((f) => !f.appWrites).map((f) => f.key)).toEqual(['roi'])
  })
  it('ánh xạ mặc định hợp lệ', () => {
    expect(checkColumnMap(DEFAULT_COLUMN_MAP)).toBeNull()
  })
})

describe('normalizeHeader', () => {
  it('trim, gộp khoảng trắng, không phân biệt hoa thường', () => {
    expect(normalizeHeader('  Công  Nghệ\tIN ')).toBe(normalizeHeader('Công nghệ in'))
  })
})

describe('resolveColumns (E05-REQ-17)', () => {
  it('tiêu đề app cũ bắt đầu ở cột B → Month = 1, Tracking = 27', () => {
    const r = resolveColumns(['', ...OLD_HEADER], DEFAULT_COLUMN_MAP)
    expect(r.missing).toEqual([])
    expect(r.index.month).toBe(1)
    expect(r.index.tracking).toBe(27)
  })
  it('cột đổi chỗ, khác hoa thường, thừa khoảng trắng → vẫn đúng chỉ số', () => {
    const header = ['  tracking ', 'MONTH', ...OLD_HEADER.filter((h) => h !== 'Tracking' && h !== 'Month').map((h) => ` ${h.toUpperCase()}  `)]
    const r = resolveColumns(header, DEFAULT_COLUMN_MAP)
    expect(r.missing).toEqual([])
    expect(r.index.tracking).toBe(0)
    expect(r.index.month).toBe(1)
    expect(r.index.date).toBe(2)
  })
  it('E05-REQ-15: sheet không còn cột "Tracking" → missing = ["Tracking"]', () => {
    const r = resolveColumns(OLD_HEADER.filter((h) => h !== 'Tracking'), DEFAULT_COLUMN_MAP)
    expect(r.missing).toEqual(['Tracking'])
    expect(r.index.tracking).toBeUndefined()
  })
  it('đổi tên trong ánh xạ thì tìm theo tên mới (OKR-5)', () => {
    const header = OLD_HEADER.map((h) => (h === 'Tracking' ? 'Tracking số' : h))
    expect(resolveColumns(header, DEFAULT_COLUMN_MAP).missing).toEqual(['Tracking'])
    expect(resolveColumns(header, { ...DEFAULT_COLUMN_MAP, tracking: 'Tracking số' }).missing).toEqual([])
  })
  it('dòng tiêu đề trống → thiếu tất cả; ô rỗng hoặc số không làm lỗi', () => {
    expect(resolveColumns([], DEFAULT_COLUMN_MAP).missing).toHaveLength(27)
    expect(resolveColumns([null, 5, undefined], DEFAULT_COLUMN_MAP).missing).toHaveLength(27)
  })
  it('tiêu đề lặp lại → lấy cột đầu', () => {
    expect(resolveColumns(['Size', 'Size'], DEFAULT_COLUMN_MAP).index.size).toBe(0)
  })
})

describe('checkColumnMap (E05-REQ-14)', () => {
  it('tên trống → báo', () => {
    expect(checkColumnMap({ ...DEFAULT_COLUMN_MAP, tracking: '  ' })).toMatch(/Tracking.*trống/)
  })
  it('trùng tên sau khi chuẩn hoá → báo', () => {
    expect(checkColumnMap({ ...DEFAULT_COLUMN_MAP, note: ' tracking ' })).toMatch(/cùng dùng tên cột/)
  })
})

describe('completeColumnMap', () => {
  it('bản lưu thiếu trường → lấy mặc định; bỏ khoá lạ', () => {
    const map = completeColumnMap({ tracking: 'Tracking số', bogus: 'x' })
    expect(map.tracking).toBe('Tracking số')
    expect(map.month).toBe('Month')
    expect(Object.keys(map)).toHaveLength(27)
  })
})

describe('columnLetter', () => {
  it('chuyển chỉ số sang chữ cột', () => {
    expect([0, 1, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })
})
