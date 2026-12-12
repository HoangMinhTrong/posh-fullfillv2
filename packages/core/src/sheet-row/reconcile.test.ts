import { describe, expect, it } from 'vitest'
import { diffReadBack, sheetToApp } from './reconcile.ts'

const single = { first: true, groupSize: 1 }

describe('diffReadBack (E03-REQ-26, 27)', () => {
  it('chưa có đọc lại → không có gì đổi', () => {
    expect(diffReadBack(null, { color: 'Navy' })).toEqual([])
  })
  it('chỉ trường có trong cả hai và khác nhau; trường chưa có mốc thì bỏ', () => {
    expect(diffReadBack({ color: 'Black', size: 'L', tracking: '9400' }, { color: 'Navy', size: 'L', earning: '14,2', tracking: '9400' })).toEqual(['color'])
    expect(diffReadBack({ status: '' }, { status: 'Đã in' })).toEqual(['status'])
  })
})

describe('sheetToApp (E03-REQ-27)', () => {
  it('ô chữ → trường app, đã trim; quá dài → nhật ký', () => {
    expect(sheetToApp('color', ' Navy ', single)).toEqual({ kind: 'field', field: 'color', value: 'Navy' })
    expect(sheetToApp('size', 'XXXXXXXXXXXL', single)).toEqual({ kind: 'log' })
  })
  it('Earning số VN → numeric; không đọc được số → nhật ký', () => {
    expect(sheetToApp('earning', '14,2', single)).toEqual({ kind: 'field', field: 'earning', value: '14.20' })
    expect(sheetToApp('earning', 'mười bốn', single)).toEqual({ kind: 'log' })
    expect(sheetToApp('earning', '', single)).toEqual({ kind: 'log' })
  })
  it('bundle: Earning vào dòng đầu, Cost chỉ nhật ký; dòng sau của nhóm → nhật ký', () => {
    const bundle = { first: true, groupSize: 2 }
    expect(sheetToApp('earning', '30', bundle)).toEqual({ kind: 'field', field: 'earning', value: '30.00' })
    expect(sheetToApp('cost', '12', bundle)).toEqual({ kind: 'log' })
    expect(sheetToApp('cost', '6', single)).toEqual({ kind: 'field', field: 'cost', value: '6.00' })
    expect(sheetToApp('earning', '5', { first: false, groupSize: 2 })).toEqual({ kind: 'log' })
  })
  it('Tracking chuẩn hoá; sai định dạng → nhật ký', () => {
    expect(sheetToApp('tracking', '9434 6501 1083 7051 6849 91', single)).toEqual({ kind: 'tracking', value: '9434650110837051684991' })
    expect(sheetToApp('tracking', '12345', single)).toEqual({ kind: 'log' })
  })
  it('cột không có trong app → nhật ký', () => {
    for (const f of ['team', 'seller', 'orderId', 'status', 'imageFront', 'sleeveLeft', 'sleeveRight', 'month', 'label'] as const) expect(sheetToApp(f, 'x', single)).toEqual({ kind: 'log' })
  })
})
