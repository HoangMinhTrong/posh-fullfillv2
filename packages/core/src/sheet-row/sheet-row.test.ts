import { describe, expect, it } from 'vitest'
import { WRITE_FIELDS, buildOrderCells, changedFields, orderIdFormula, sheetDate, vnNum, type SheetOrderContext, type SheetRowItem } from './sheet-row.ts'

const item = (over: Partial<SheetRowItem> = {}): SheetRowItem => ({
  itemNo: 1,
  sheetRow: 121,
  size: 'L',
  color: 'Black',
  garmentType: 'Hoodie',
  printTech: 'DTG',
  designFront: '',
  designBack: '',
  mockupFront: '',
  mockupBack: '',
  variant: '',
  note: '',
  image: 'https://cdn/1.jpg',
  earning: null,
  cost: null,
  ...over,
})

const ctx = (over: Partial<SheetOrderContext> = {}): SheetOrderContext => ({
  orderDate: '2026-12-08',
  today: '2026-12-09',
  team: 'Trọng',
  seller: 'Lan',
  account: 'DE40',
  buyer: 'anna',
  itemCount: 1,
  labelLink: 'https://drive/l',
  tracking: '9400111',
  letters: { account: 'F', customerId: 'G', date: 'C' },
  ...over,
})

describe('vnNum, sheetDate, orderIdFormula', () => {
  it('số kiểu VN', () => {
    expect(vnNum('13.60')).toBe('13,6')
    expect(vnNum('5.49')).toBe('5,49')
    expect(vnNum('18.00')).toBe('18')
    expect(vnNum(null)).toBe('')
    expect(vnNum('x')).toBe('')
  })
  it('cùng năm d/m, khác năm d/m/yyyy', () => {
    expect(sheetDate('2026-12-08', '2026-12-09')).toBe('8/12')
    expect(sheetDate('2025-12-30', '2026-01-02')).toBe('30/12/2025')
  })
  it('công thức theo chữ cột đã tìm, dấu ;', () => {
    expect(orderIdFormula(121, { account: 'F', customerId: 'G', date: 'C' })).toBe('=F121&"_"&SUBSTITUTE(G121;"_";"")&"_"&TEXT(C121;"DDMMYY")')
    expect(orderIdFormula(5, { account: 'G', customerId: 'F', date: 'B' })).toBe('=G5&"_"&SUBSTITUTE(F5;"_";"")&"_"&TEXT(B5;"DDMMYY")')
  })
})

describe('buildOrderCells (E03-REQ-20, 21)', () => {
  it('một áo: mọi ô đúng định dạng, không có ROI', () => {
    const [cells] = buildOrderCells([item({ earning: '13.60', cost: '5.49' })], ctx())
    expect(cells).toEqual({
      month: '12',
      date: '8/12',
      team: 'Trọng',
      seller: 'Lan',
      account: 'DE40',
      customerId: 'anna',
      orderId: '=F121&"_"&SUBSTITUTE(G121;"_";"")&"_"&TEXT(C121;"DDMMYY")',
      size: 'L',
      color: 'Black',
      earning: '13,6',
      cost: '5,49',
      quantity: '1',
      status: '',
      garmentType: 'Hoodie',
      label: 'https://drive/l',
      printTech: 'DTG',
      designFront: '',
      designBack: '',
      mockupFront: 'https://cdn/1.jpg',
      mockupBack: '',
      imageFront: '',
      sleeveLeft: '',
      sleeveRight: '',
      variant: '',
      note: '',
      tracking: "'9400111",
    })
    expect(Object.keys(cells!)).not.toContain('roi')
    expect(WRITE_FIELDS).not.toContain('roi')
  })

  it('khác năm: Date có năm; Mockup MT người nhập thắng ảnh đơn', () => {
    const [cells] = buildOrderCells([item({ mockupFront: 'https://m' })], ctx({ orderDate: '2025-12-30', today: '2026-01-01' }))
    expect(cells).toMatchObject({ month: '12', date: '30/12/2025', mockupFront: 'https://m' })
  })

  it('bundle 3 áo: theo item_no, tổng ở dòng 1, dòng sau trống ô gộp, ghi chú Bundle i/n', () => {
    const rows = [item({ itemNo: 3, sheetRow: 123, cost: '7.00' }), item({ itemNo: 1, sheetRow: 121, earning: '30.00', cost: '5.00' }), item({ itemNo: 2, sheetRow: 122, cost: '6.00', note: 'gói riêng' })]
    const cells = buildOrderCells(rows, ctx({ itemCount: 3 }))
    expect(cells.map((c) => [c.earning, c.cost, c.customerId, c.label, c.tracking, c.note])).toEqual([
      ['30', '18', 'anna', 'https://drive/l', "'9400111", 'Bundle 1/3'],
      ['', '', '', '', '', 'gói riêng'],
      ['', '', '', '', '', 'Bundle 3/3'],
    ])
    expect(cells[0]!.orderId).toContain('F121')
    expect(cells[1]!.orderId).toBe('')
    expect(cells.map((c) => c.size)).toEqual(['L', 'L', 'L'])
  })

  it('áo thêm sau ghi sổ: thành dòng riêng có buyer, công thức, cost của chính nó', () => {
    const [cells] = buildOrderCells([item({ itemNo: 3, sheetRow: 200, cost: '7.00' })], ctx({ itemCount: 3 }))
    expect(cells).toMatchObject({ customerId: 'anna', earning: '', cost: '7', note: 'Bundle 3/3' })
    expect(cells!.orderId).toContain('F200')
  })
})

describe('changedFields', () => {
  it('chỉ trường khác ảnh chụp; thiếu = rỗng', () => {
    const [cells] = buildOrderCells([item()], ctx())
    expect(changedFields(cells!, cells)).toEqual([])
    expect(changedFields({ ...cells, color: 'White' }, cells)).toEqual(['color'])
    const { status: _s, ...noEmpty } = cells!
    expect(changedFields(cells!, noEmpty)).toEqual([])
    expect(changedFields(cells!, null)).toEqual(WRITE_FIELDS.filter((k) => cells![k] !== ''))
  })
})
