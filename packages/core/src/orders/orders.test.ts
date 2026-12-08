import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { expandOrder, parseOrdersFile, planImport, type OrdersFile } from './orders.ts'

// Fixture từ hai file thật ngày 08-12-2026, buyer đã ẩn.
const fixture = (v: string) => readFileSync(new URL(`./fixtures/orders-${v}.json`, import.meta.url), 'utf8')

const parsed = (text: string): OrdersFile => {
  const r = parseOrdersFile(text)
  if (!r.ok) throw new Error(r.error)
  return r.file
}

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const order = (extra: Record<string, unknown> = {}) => ({ orderId: ID, buyer: 'b1', labelDownloaded: true, ...extra })
const one = (extra: Record<string, unknown>) => parsed(JSON.stringify({ orders: [order(extra)] })).orders[0]!

describe('parseOrdersFile (E01-REQ-10, 25)', () => {
  it('đọc được bản 1.4.2: 5 đơn', () => {
    const f = parsed(fixture('1.4.2'))
    expect(f.extVersion).toBe('1.4.2')
    expect(f.shop).toBe('trudismith965')
    expect(f.orders).toHaveLength(5)
  })
  it('đọc được bản 1.4.4 (có labelAt, khoá xếp khác)', () => {
    const f = parsed(fixture('1.4.4'))
    expect(f.extVersion).toBe('1.4.4')
    expect(f.orders).toHaveLength(1)
  })
  it('orderId chữ hoa → chữ thường', () => {
    expect(one({ orderId: ID.toUpperCase() }).orderId).toBe(ID)
  })
  it('trường lạ và trường mềm sai kiểu không làm hỏng file', () => {
    const o = one({ newField: 1, price: 'abc', sides: 'x', items: null, image: 42 })
    expect(expandOrder(o)).toEqual([expect.objectContaining({ price: null, sides: null, image: null })])
  })
  it('không phải JSON → lỗi', () => {
    expect(parseOrdersFile('{oops')).toEqual({ ok: false, error: 'File không phải JSON hợp lệ.' })
  })
  it('thiếu orders → lỗi', () => {
    const r = parseOrdersFile('{"shop":"x"}')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/thiếu danh sách orders/)
  })
  it('đơn sai orderId, thiếu buyer, thiếu labelDownloaded → lỗi chỉ đơn thứ mấy', () => {
    const bad = [
      [{ ...order(), orderId: '123' }, /Đơn thứ 1 .*orderId/],
      [{ orderId: ID, labelDownloaded: true }, /Đơn thứ 1 .*buyer/],
      [{ orderId: ID, buyer: 'x' }, /Đơn thứ 1 .*labelDownloaded/],
    ] as const
    for (const [o, msg] of bad) {
      const r = parseOrdersFile(JSON.stringify({ orders: [o] }))
      expect(r.ok).toBe(false)
      expect(!r.ok && r.error).toMatch(msg)
    }
    const r = parseOrdersFile(JSON.stringify({ orders: [order(), { ...order(), buyer: '' }] }))
    expect(!r.ok && r.error).toMatch(/Đơn thứ 2/)
  })
})

describe('expandOrder (E01-REQ-11)', () => {
  it('đơn một áo: tên, size, ảnh lấy từ items[0]', () => {
    const rows = expandOrder(one({ title: 'Đơn', size: 'M', image: 'https://x/o.jpg', price: 20, earning: 16, items: [{ title: 'Áo', size: 'L', price: 20, image: 'https://x/a.jpg' }] }))
    expect(rows).toEqual([{ orderId: ID, itemNo: 1, title: 'Áo', size: 'L', price: '20.00', image: 'https://x/a.jpg', imageBack: null, sides: null, earning: '16.00' }])
  })
  it('đơn một áo cùng ảnh với đơn: lấy số mặt, ảnh sau của đơn nếu áo không có', () => {
    const rows = expandOrder(one({ image: 'https://x/o.jpg', sides: 2, imageBack: 'https://x/b.jpg', items: [{ title: 'Áo', size: 'S', image: 'https://x/o.jpg' }] }))
    expect(rows[0]).toMatchObject({ sides: 2, imageBack: 'https://x/b.jpg' })
  })
  it('đơn một áo có ảnh riêng: không lấy số mặt của đơn', () => {
    const rows = expandOrder(one({ image: 'https://x/o.jpg', sides: 2, items: [{ title: 'Áo', size: 'S', image: 'https://x/a.jpg' }] }))
    expect(rows[0]).toMatchObject({ sides: null, imageBack: null })
  })
  it('items rỗng → lấy tên, size, ảnh của đơn', () => {
    const rows = expandOrder(one({ title: 'Đơn', size: 'XL', image: 'https://x/o.jpg', price: 17, earning: 13.6, sides: 2, items: [] }))
    expect(rows).toEqual([{ orderId: ID, itemNo: 1, title: 'Đơn', size: 'XL', price: '17.00', image: 'https://x/o.jpg', imageBack: null, sides: 2, earning: '13.60' }])
  })
  it('bundle 3 áo: 3 dòng, item_no 1..3, mỗi dòng của áo đó, Earning chỉ dòng 1', () => {
    const items = [1, 2, 3].map((i) => ({ title: `Áo ${i}`, size: ['S', 'M', 'L'][i - 1], price: 10 + i, image: `https://x/${i}.jpg`, ...(i === 2 ? { sides: 2, imageBack: 'https://x/2b.jpg' } : {}) }))
    const rows = expandOrder(one({ title: 'Bundle', price: 36, earning: 28.8, image: 'https://x/1.jpg', items }))
    expect(rows.map((r) => [r.itemNo, r.title, r.size, r.price, r.image, r.sides, r.earning])).toEqual([
      [1, 'Áo 1', 'S', '11.00', 'https://x/1.jpg', null, '28.80'],
      [2, 'Áo 2', 'M', '12.00', 'https://x/2.jpg', 2, null],
      [3, 'Áo 3', 'L', '13.00', 'https://x/3.jpg', null, null],
    ])
    expect(rows[1]!.imageBack).toBe('https://x/2b.jpg')
  })
  it('áo không có tên trong items bị bỏ qua', () => {
    const rows = expandOrder(one({ title: 'Đơn', items: [{ title: '' }, { title: 'Áo', size: 'M' }] }))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.title).toBe('Áo')
  })
})

describe('planImport (E01-REQ-06..09)', () => {
  it('1.4.2: 5 đơn → 6 dòng (một bundle 2 áo)', () => {
    const plan = planImport(parsed(fixture('1.4.2')))
    expect(plan.orders).toHaveLength(5)
    expect(plan.rows).toHaveLength(6)
    expect(plan.skipped).toEqual([])
    const bundle = plan.rows.filter((r) => r.orderId === '6b174fb17dc2b3c6b22163d6')
    expect(bundle.map((r) => [r.itemNo, r.size, r.earning])).toEqual([
      [1, 'L', '27.88'],
      [2, 'L', null],
    ])
    expect(bundle[0]).toMatchObject({ title: 'BAD TASTE Sleeve Black Graphic T-Shirt', sides: 2, price: '22.00' })
    expect(bundle[1]).toMatchObject({ title: 'Crushed Blue Star Sleeve Black Gildan 5000 T-Shirt', sides: null, price: '19.00' })
    expect(plan.orders.find((o) => o.orderId === '6b174fb17dc2b3c6b22163d6')).toMatchObject({ itemCount: 2, earning: '27.88', orderDate: '2026-12-07' })
  })
  it('1.4.4: 1 dòng', () => {
    const plan = planImport(parsed(fixture('1.4.4')))
    expect(plan.rows).toEqual([expect.objectContaining({ orderId: '6b17608cd989608a633d943e', itemNo: 1, size: 'M', earning: '12.00' })])
  })
  it('đơn chưa có label: không có dòng, ghi vào danh sách bỏ kèm buyer', () => {
    const f = parsed(JSON.stringify({ orders: [order(), { ...order(), orderId: 'b'.repeat(24), buyer: 'chua_label', labelDownloaded: false }] }))
    const plan = planImport(f)
    expect(plan.rows.map((r) => r.orderId)).toEqual([ID])
    expect(plan.skipped).toEqual([{ orderId: 'b'.repeat(24), buyer: 'chua_label' }])
  })
  it('đơn trùng mã trong file: giữ lần đầu', () => {
    const plan = planImport(parsed(JSON.stringify({ orders: [order({ title: 'A' }), order({ title: 'B' })] })))
    expect(plan.orders).toHaveLength(1)
    expect(plan.rows[0]!.title).toBe('A')
  })
})
