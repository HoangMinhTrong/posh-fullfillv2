import { describe, expect, it } from 'vitest'
import type { CostEntry } from '../settings/general.ts'
import { applyEdit, canReplace, missingFields, outranks, planLedger, type EditableRow, type LedgerOrderInput, type ReadinessContext } from './ledger.ts'

const blank = (over: Partial<EditableRow> = {}): EditableRow => ({
  size: 'L',
  color: '',
  garmentType: '',
  printTech: '',
  designFront: '',
  designBack: '',
  mockupFront: '',
  mockupBack: '',
  variant: '',
  note: '',
  earning: '27.88',
  cost: null,
  sources: {},
  ...over,
})

const COSTS: CostEntry[] = [
  { garmentType: 'Hoodie', size: 'L', price: '11.50' },
  { garmentType: 'Classic T-Shirt', size: 'L', price: '5.49' },
]

const edit = (row: EditableRow, patch: Parameters<typeof applyEdit>[1]) => {
  const r = applyEdit(row, patch, COSTS)
  if (!r.ok) throw new Error(r.error)
  return r
}

describe('outranks (AD-11, INV-5)', () => {
  it('nguoi > catalog > tu_dong > chưa có nguồn', () => {
    expect(outranks('nguoi', 'catalog')).toBe(true)
    expect(outranks('catalog', 'tu_dong')).toBe(true)
    expect(outranks('tu_dong', undefined)).toBe(true)
    expect(outranks('tu_dong', 'nguoi')).toBe(false)
    expect(outranks('nguoi', 'nguoi')).toBe(false)
  })
  it('canReplace: cùng nguồn hoặc cao hơn thì thay được', () => {
    expect(canReplace('tu_dong', 'tu_dong')).toBe(true)
    expect(canReplace('tu_dong', 'catalog')).toBe(false)
    expect(canReplace('nguoi', 'catalog')).toBe(true)
  })
})

describe('applyEdit (E03-REQ-01, 02, 04)', () => {
  it('sửa màu: giá trị mới, nguồn nguoi, một thay đổi cũ "" mới Black', () => {
    const r = edit(blank(), { color: ' Black ' })
    expect(r.row.color).toBe('Black')
    expect(r.row.sources.color).toBe('nguoi')
    expect(r.changes).toEqual([{ field: 'color', oldValue: '', newValue: 'Black' }])
  })
  it('gửi lại đúng giá trị cũ → không đổi gì', () => {
    const r = edit(blank({ color: 'Black', sources: { color: 'nguoi' } }), { color: 'Black' })
    expect(r.changes).toEqual([])
  })
  it('earning "abc" → lỗi; earning "13,6" → "13.60"', () => {
    const bad = applyEdit(blank(), { earning: 'abc' }, COSTS)
    expect(bad).toMatchObject({ ok: false, field: 'earning' })
    expect(edit(blank(), { earning: '13,6' }).row.earning).toBe('13.60')
  })
  it('chữ quá dài hoặc không phải chữ → lỗi', () => {
    expect(applyEdit(blank(), { size: 'x'.repeat(11) }, COSTS).ok).toBe(false)
    expect(applyEdit(blank(), { color: 5 }, COSTS).ok).toBe(false)
  })
  it('đặt loại Hoodie, size L → giá vốn 11.50 từ bảng, nguồn tu_dong', () => {
    const r = edit(blank(), { garmentType: 'Hoodie' })
    expect(r.row.cost).toBe('11.50')
    expect(r.row.sources.cost).toBe('tu_dong')
    expect(r.changes.map((c) => c.field)).toEqual(['garmentType', 'cost'])
  })
  it('bảng tra không phân biệt hoa thường', () => {
    expect(edit(blank({ size: 'l' }), { garmentType: 'hoodie' }).row.cost).toBe('11.50')
  })
  it('đổi loại → giá tự tính theo loại mới; loại không có trong bảng → giá tự tính bị xoá', () => {
    const hoodie = edit(blank(), { garmentType: 'Hoodie' }).row
    expect(edit(hoodie, { garmentType: 'Classic T-Shirt' }).row.cost).toBe('5.49')
    const none = edit(hoodie, { garmentType: 'Tank' }).row
    expect(none.cost).toBeNull()
    expect(none.sources.cost).toBeUndefined()
  })
  it('INV-5: người nhập giá 9,00 rồi đổi loại → giá giữ 9.00', () => {
    const typed = edit(blank(), { cost: '9,00' }).row
    expect(typed).toMatchObject({ cost: '9.00', sources: { cost: 'nguoi' } })
    const r = edit(typed, { garmentType: 'Hoodie' })
    expect(r.row.cost).toBe('9.00')
    expect(r.row.sources.cost).toBe('nguoi')
  })
  it('INV-5: giá catalog không bị bảng ghi đè', () => {
    const r = edit(blank({ cost: '7.00', sources: { cost: 'catalog' } }), { garmentType: 'Hoodie' })
    expect(r.row.cost).toBe('7.00')
  })
  it('người xoá giá vốn → quay về giá bảng', () => {
    const typed = edit(blank({ garmentType: 'Hoodie' }), { cost: '9' }).row
    const r = edit(typed, { cost: '' })
    expect(r.row).toMatchObject({ cost: '11.50', sources: { cost: 'tu_dong' } })
    expect(r.changes).toEqual([{ field: 'cost', oldValue: '9.00', newValue: '11.50' }])
  })
  it('người gõ lại đúng giá bảng → nguồn thành nguoi, có thay đổi để nhật ký; đổi loại sau đó giữ giá', () => {
    const auto = edit(blank(), { garmentType: 'Hoodie' }).row
    const r = edit(auto, { cost: '11,5' })
    expect(r.row.sources.cost).toBe('nguoi')
    expect(r.changes).toEqual([{ field: 'cost', oldValue: '11.50', newValue: '11.50' }])
    expect(edit(r.row, { garmentType: 'Classic T-Shirt' }).row.cost).toBe('11.50')
  })
  it('gõ lại giá trị chưa có nguồn (từ orders.json) → nguồn nguoi', () => {
    const r = edit(blank(), { size: 'L' })
    expect(r.row.sources.size).toBe('nguoi')
    expect(r.changes).toEqual([{ field: 'size', oldValue: 'L', newValue: 'L' }])
  })
  it('xoá ô chữ → bỏ nguồn', () => {
    const r = edit(blank({ color: 'Black', sources: { color: 'nguoi' } }), { color: '' })
    expect(r.row.color).toBe('')
    expect(r.row.sources.color).toBeUndefined()
  })
})

describe('missingFields (E03-REQ-05)', () => {
  const ok: ReadinessContext = { hasLabel: true, tracking: '9434650110837051554720', shopCode: 'HT22', placeholder: false }
  const full = { itemNo: 1, size: 'L', color: 'Black', garmentType: 'Hoodie', earning: '27.88' }
  it('đủ ô → sẵn sàng', () => {
    expect(missingFields(full, ok)).toEqual([])
  })
  it('dòng không màu, label không tracking → màu, tracking', () => {
    expect(missingFields({ ...full, color: '' }, { ...ok, tracking: null })).toEqual(['tracking', 'color'])
  })
  it('không có label → label', () => {
    expect(missingFields(full, { ...ok, hasLabel: false, tracking: null })).toEqual(['label'])
  })
  it('bundle dòng 2 earning trống → không thiếu earning; dòng 1 thì thiếu', () => {
    expect(missingFields({ ...full, itemNo: 2, earning: null }, ok)).toEqual([])
    expect(missingFields({ ...full, earning: null }, ok)).toEqual(['earning'])
  })
  it('shop chưa có mã acc → mã acc', () => {
    expect(missingFields(full, { ...ok, shopCode: null })).toEqual(['shopCode'])
  })
  it('đơn từ label lạc (chưa có trong orders.json) → không bao giờ sẵn sàng', () => {
    expect(missingFields(full, { ...ok, placeholder: true })).toEqual(['order'])
  })
  it('size, loại trống → size, loại áo', () => {
    expect(missingFields({ ...full, size: ' ', garmentType: '' }, ok)).toEqual(['size', 'garmentType'])
  })
})

describe('planLedger (E03-REQ-06, 07, 08, INV-8)', () => {
  const row = (id: string, missing: LedgerOrderInput['rows'][number]['missing'] = [], status: 'draft' | 'ledgered' = 'draft') => ({ id, status, missing })
  it('bundle 3 áo, áo 2 thiếu màu → giữ cả đơn, không dòng nào ghi sổ', () => {
    const plan = planLedger([{ orderId: 'a', itemCount: 3, rows: [row('a1'), row('a2', ['color']), row('a3')] }])
    expect(plan.ready).toEqual([])
    expect(plan.held).toEqual([{ orderId: 'a', missing: ['color'] }])
  })
  it('bundle item_count 3 mà chỉ có 2 dòng → giữ cả đơn', () => {
    const plan = planLedger([{ orderId: 'a', itemCount: 3, rows: [row('a1'), row('a2')] }])
    expect(plan.ready).toEqual([])
    expect(plan.held).toEqual([{ orderId: 'a', missing: ['bundleItems'] }])
  })
  it('2 đơn sẵn sàng (1 bundle 2 áo) → 3 dòng, 2 đơn', () => {
    const plan = planLedger([
      { orderId: 'a', itemCount: 1, rows: [row('a1')] },
      { orderId: 'b', itemCount: 2, rows: [row('b1'), row('b2')] },
    ])
    expect(plan.ready).toEqual([
      { orderId: 'a', rowIds: ['a1'] },
      { orderId: 'b', rowIds: ['b1', 'b2'] },
    ])
    expect(plan.held).toEqual([])
  })
  it('đơn đã ghi sổ → bỏ qua (ghi sổ một lần)', () => {
    const plan = planLedger([{ orderId: 'a', itemCount: 2, rows: [row('a1', [], 'ledgered'), row('a2', [], 'ledgered')] }])
    expect(plan).toEqual({ ready: [], held: [] })
  })
  it('đơn đã ghi sổ một phần có áo mới nháp đủ ô → ghi sổ áo mới (story 3.3); thiếu ô thì giữ', () => {
    const plan = planLedger([{ orderId: 'a', itemCount: 3, rows: [row('a1', [], 'ledgered'), row('a2', [], 'ledgered'), row('a3')] }])
    expect(plan).toEqual({ ready: [{ orderId: 'a', rowIds: ['a3'] }], held: [] })
    expect(planLedger([{ orderId: 'a', itemCount: 2, rows: [row('a1', [], 'ledgered'), row('a2', ['color'])] }]).held).toEqual([{ orderId: 'a', missing: ['color'] }])
  })
  it('ô thiếu gộp của mọi áo, theo thứ tự cố định', () => {
    const plan = planLedger([{ orderId: 'a', itemCount: 2, rows: [row('a1', ['garmentType']), row('a2', ['tracking', 'color'])] }])
    expect(plan.held[0]!.missing).toEqual(['tracking', 'color', 'garmentType'])
  })
})
