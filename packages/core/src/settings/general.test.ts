import { describe, expect, it } from 'vitest'
import { DEFAULT_GENERAL, GARMENT_TYPES, checkCosts, checkShops, completeGeneral, diffRecord, parsePrice, stableJson } from './general.ts'

describe('DEFAULT_GENERAL (E05-REQ-12)', () => {
  it('giá trị app cũ', () => {
    expect(DEFAULT_GENERAL).toMatchObject({
      team: 'Trọng',
      tabName: 'Team Trọng',
      sheetId: '11YmEoDk3KukKlmtoHzMJ1WkWIs2FTab6lYFND-s3Oxo',
      labelFolderId: '1iltjzrRomj59C249usfI6hl3tIP8OcQh',
      designFolderId: '1Vrb6ssT7TEgbCHnKLqAb2_l9N51gsY2r',
    })
    expect(DEFAULT_GENERAL.shops).toEqual([
      { closet: 'danielle78999', code: 'DE40' },
      { closet: 'trudismith965', code: 'HT22' },
    ])
  })
  it('completeGeneral: bản lưu thiếu trường → lấy mặc định', () => {
    expect(completeGeneral({ tabName: 'Team B' })).toEqual({ ...DEFAULT_GENERAL, tabName: 'Team B' })
    expect(completeGeneral(null)).toEqual(DEFAULT_GENERAL)
  })
  it('6 loại áo của bảng màu app cũ', () => {
    expect(GARMENT_TYPES).toHaveLength(6)
    expect(GARMENT_TYPES).toContain('Classic T-Shirt')
  })
})

describe('checkShops', () => {
  it('closet trùng (khác hoa thường, khoảng trắng) → báo', () => {
    expect(checkShops([{ closet: 'abc', code: 'A1' }, { closet: ' ABC ', code: 'B2' }])).toMatch(/Shop abc bị trùng/)
  })
  it('mã acc trùng → báo', () => {
    expect(checkShops([{ closet: 'a', code: 'DE40' }, { closet: 'b', code: 'de40' }])).toMatch(/Mã acc/)
  })
  it('hợp lệ', () => {
    expect(checkShops(DEFAULT_GENERAL.shops)).toBeNull()
    expect(checkShops([])).toBeNull()
  })
})

describe('parsePrice (E05-REQ-13)', () => {
  it('kiểu VN và kiểu Mỹ', () => {
    expect(parsePrice('5,49')).toBe('5.49')
    expect(parsePrice('5.49')).toBe('5.49')
    expect(parsePrice(' 5,5 ')).toBe('5.50')
    expect(parsePrice('5')).toBe('5.00')
    expect(parsePrice(0)).toBe('0.00')
    expect(parsePrice(12.3)).toBe('12.30')
  })
  it('giá âm, không phải số, quá 2 số lẻ, quá lớn → null', () => {
    for (const bad of ['-1', '-5,49', 'abc', '', '5,499', '1.000,00', '5e2', '123456789', 'NaN', '5,']) expect(parsePrice(bad), bad).toBeNull()
  })
})

describe('checkCosts', () => {
  it('cặp loại + size trùng → báo', () => {
    expect(checkCosts([{ garmentType: 'Hoodie', size: 'S' }, { garmentType: 'hoodie ', size: 's' }])).toMatch(/hoodie size s bị nhập hai lần/i)
  })
  it('khác size thì hợp lệ', () => {
    expect(checkCosts([{ garmentType: 'Hoodie', size: 'S' }, { garmentType: 'Hoodie', size: 'M' }])).toBeNull()
  })
})

describe('diffRecord (E05-REQ-11)', () => {
  it('thêm, đổi, xoá', () => {
    expect(diffRecord({ a: '1', b: '2' }, { b: '3', c: '4' })).toEqual([
      { field: 'a', oldValue: '1', newValue: null },
      { field: 'b', oldValue: '2', newValue: '3' },
      { field: 'c', oldValue: null, newValue: '4' },
    ])
  })
  it('không đổi gì → rỗng, kể cả khi thứ tự khoá trong object khác (jsonb)', () => {
    expect(diffRecord(DEFAULT_GENERAL as never, { ...DEFAULT_GENERAL, shops: DEFAULT_GENERAL.shops.map((s) => ({ code: s.code, closet: s.closet })) } as never)).toEqual([])
  })
  it('mảng đổi thứ tự là có đổi', () => {
    expect(diffRecord({ s: [1, 2] }, { s: [2, 1] })).toHaveLength(1)
  })
  it('stableJson sắp khoá', () => {
    expect(stableJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}')
  })
})
