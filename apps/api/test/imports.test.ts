import { readFileSync } from 'node:fs'
import { importWindow } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, orders, users } from '@pf/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

// Fixture thật (buyer đã ẩn) của `core`: 1.4.2 trudismith965 (5 đơn, 1 bundle 2 áo), 1.4.4 danielle78999 (1 đơn).
const fixture = (v: string) => readFileSync(new URL(`../../../packages/core/src/orders/fixtures/orders-${v}.json`, import.meta.url), 'utf8')
const F142 = fixture('1.4.2')
const F144 = fixture('1.4.4')

const [TODAY, YESTERDAY] = importWindow(new Date()) as [string, string, string]
const folder = (iso: string) => iso.split('-').reverse().join('-')

async function withUsers() {
  const t = await setup()
  const admin = await t.login(ADMIN_EMAIL)
  const fulfill = await t.login('fulfill@example.com')
  const designer = await t.login('designer@example.com')
  await t.db.update(users).set({ role: 'designer' }).where(eq(users.email, 'designer@example.com'))
  const idOf = async (cookie: string) => (await json(await t.get('/api/me', cookie))).user.id as string
  const send = (cookie: string, shop: string, content: string, date = TODAY) =>
    t.post('/api/imports', { shop, date, fileName: `${folder(date)}/${shop}/orders.json`, content }, cookie)
  return { ...t, admin: admin.cookie, fulfill: fulfill.cookie, designer: designer.cookie, fulfillId: await idOf(fulfill.cookie), send }
}

const countRows = async (t: Awaited<ReturnType<typeof withUsers>>) => (await t.db.select().from(fulfillmentRows)).length
const audits = (t: Awaited<ReturnType<typeof withUsers>>) => t.db.select().from(auditLog).where(eq(auditLog.entity, 'import_batch'))

describe('POST /api/imports', () => {
  it('nạp lô mới 1.4.2: một Lô nạp, 6 dòng, người nạp, scanned_at, một dòng nhật ký (E01-REQ-06, 07, 13, INV-6)', async () => {
    const t = await withUsers()
    const res = await t.send(t.fulfill, 'trudismith965', F142)
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ status: 'created', newOrders: 5, newRows: 6, error: null })

    const [batch, ...more] = await t.db.select().from(importBatches)
    expect(more).toEqual([])
    expect(batch).toMatchObject({ shop: 'trudismith965', batchDate: TODAY, importedBy: t.fulfillId, scannedBy: t.fulfillId, extVersion: '1.4.2', error: null, skipped: [] })
    expect(batch!.scannedAt).toBeInstanceOf(Date)

    const rows = await t.db.select().from(fulfillmentRows)
    expect(rows).toHaveLength(6)
    expect(rows.every((r) => r.createdBy === t.fulfillId)).toBe(true)
    const bundle = rows.filter((r) => r.orderId === '6b174fb17dc2b3c6b22163d6').sort((a, b) => a.itemNo - b.itemNo)
    expect(bundle.map((r) => [r.itemNo, r.earning])).toEqual([
      [1, '27.88'],
      [2, null],
    ])
    const [order] = await t.db.select().from(orders).where(eq(orders.orderId, '6b174fb17dc2b3c6b22163d6'))
    expect(order).toMatchObject({ itemCount: 2, buyer: 'buyer_142_3', createdBy: t.fulfillId, orderDate: '2026-12-07' })

    const log = await audits(t)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorId: t.fulfillId, entityId: batch!.id, field: 'import', oldValue: null, newValue: expect.objectContaining({ newOrders: 5, newRows: 6 }) })
  })

  it('định dạng 1.4.4: đọc được, 1 dòng (E01-REQ-25)', async () => {
    const t = await withUsers()
    expect(await json(await t.send(t.admin, 'danielle78999', F144))).toMatchObject({ status: 'created', newRows: 1 })
    expect(await countRows(t)).toBe(1)
  })

  it('bundle 3 áo: 3 dòng item_no 1..3, Earning chỉ dòng 1 (E01-REQ-11)', async () => {
    const t = await withUsers()
    const content = JSON.stringify({
      orders: [
        {
          orderId: 'c'.repeat(24),
          buyer: 'b3',
          labelDownloaded: true,
          earning: 30,
          items: ['S', 'M', 'L'].map((size, i) => ({ title: `Áo ${i + 1}`, size, price: 12, image: `https://x/${i}.jpg` })),
        },
      ],
    })
    await t.send(t.fulfill, 'shop1', content)
    const rows = (await t.db.select().from(fulfillmentRows)).sort((a, b) => a.itemNo - b.itemNo)
    expect(rows.map((r) => [r.itemNo, r.title, r.size, r.image, r.earning])).toEqual([
      [1, 'Áo 1', 'S', 'https://x/0.jpg', '30.00'],
      [2, 'Áo 2', 'M', 'https://x/1.jpg', null],
      [3, 'Áo 3', 'L', 'https://x/2.jpg', null],
    ])
  })

  it('đơn chưa có label: không có dòng; lô ghi đơn bị bỏ và buyer (E01-REQ-08, 09)', async () => {
    const t = await withUsers()
    const data = JSON.parse(F142)
    data.orders[0].labelDownloaded = false
    const res = await json(await t.send(t.fulfill, 'trudismith965', JSON.stringify(data)))
    expect(res).toMatchObject({ status: 'created', newOrders: 4 })
    const [batch] = await t.db.select().from(importBatches)
    expect(batch!.skipped).toEqual([{ orderId: data.orders[0].orderId, buyer: 'buyer_142_1' }])
    expect(await t.db.select().from(orders).where(eq(orders.orderId, data.orders[0].orderId))).toEqual([])
  })

  it('file hỏng: 200, lô đánh dấu lỗi có tên file, không tạo dòng (E01-REQ-10)', async () => {
    const t = await withUsers()
    for (const [shop, content] of [
      ['shopa', '{not json'],
      ['shopb', JSON.stringify({ orders: [{ orderId: 'xyz', buyer: 'a', labelDownloaded: true }] })],
    ] as const) {
      const res = await t.send(t.fulfill, shop, content)
      expect(res.status).toBe(200)
      const body = await json(res)
      expect(body.status).toBe('error')
      expect(body.error).toContain(`${folder(TODAY)}/${shop}/orders.json`)
    }
    expect(await countRows(t)).toBe(0)
    const batches = await t.db.select().from(importBatches)
    expect(batches).toHaveLength(2)
    expect(batches.every((b) => b.error?.includes('orders.json'))).toBe(true)
  })

  it('quét lại file hỏng chưa sửa: vẫn báo lỗi, không ghi nhật ký thêm', async () => {
    const t = await withUsers()
    await t.send(t.fulfill, 'shopa', '{not json')
    const body = await json(await t.send(t.fulfill, 'shopa', '{not json'))
    expect(body).toMatchObject({ status: 'error', newRows: 0 })
    expect(body.error).toContain('orders.json')
    expect(await audits(t)).toHaveLength(1)
  })

  it('file nhiều áo (300 đơn × 3 áo): nạp đủ 900 dòng trong một lần', async () => {
    const t = await withUsers()
    const base = JSON.parse(F142)
    const item = (n: number) => ({ title: `Shirt ${n}`, size: 'M', price: '$20', image: 'https://example.com/a.jpg' })
    const many = Array.from({ length: 300 }, (_, i) => ({
      ...base.orders[0],
      orderId: i.toString(16).padStart(24, '0'),
      labelDownloaded: true,
      items: [item(1), item(2), item(3)],
    }))
    const body = await json(await t.send(t.fulfill, 'shopbig', JSON.stringify({ ...base, orders: many })))
    expect(body).toMatchObject({ status: 'created', newOrders: 300, newRows: 900 })
    expect(await countRows(t)).toBe(900)
  })

  it('quét lại cùng nội dung: không đổi, không ghi gì, không ghi nhật ký (E01-REQ-12)', async () => {
    const t = await withUsers()
    await t.send(t.fulfill, 'trudismith965', F142)
    const [before] = await t.db.select().from(importBatches)
    const res = await json(await t.send(t.admin, 'trudismith965', F142))
    expect(res).toMatchObject({ status: 'unchanged', newRows: 0 })
    expect(await countRows(t)).toBe(6)
    expect(await audits(t)).toHaveLength(1)
    const [after] = await t.db.select().from(importBatches)
    expect(after).toEqual(before)
  })

  it('quét lại khi extension thêm đơn: dòng cũ giữ nguyên, chỉ đơn mới có dòng (E01-REQ-12, INV-2)', async () => {
    const t = await withUsers()
    const data = JSON.parse(F142)
    const firstFour = { ...data, orders: data.orders.slice(0, 4) }
    await t.send(t.fulfill, 'trudismith965', JSON.stringify(firstFour))
    const oldRows = await t.db.select().from(fulfillmentRows)
    const res = await json(await t.send(t.admin, 'trudismith965', F142))
    expect(res).toMatchObject({ status: 'updated', newOrders: 1, newRows: 1 })
    const rows = await t.db.select().from(fulfillmentRows)
    expect(rows).toHaveLength(oldRows.length + 1)
    for (const r of oldRows) expect(rows).toContainEqual(r)
    const [batch] = await t.db.select().from(importBatches)
    expect(batch).toMatchObject({ importedBy: t.fulfillId })
    expect(batch!.scannedBy).not.toBe(t.fulfillId)
    expect(await audits(t)).toHaveLength(2)
  })

  it('hai lô khác ngày cùng chứa một đơn: không trùng dòng', async () => {
    const t = await withUsers()
    await t.send(t.fulfill, 'trudismith965', F142, YESTERDAY)
    await t.send(t.fulfill, 'trudismith965', F142)
    expect(await countRows(t)).toBe(6)
    expect(await t.db.select().from(importBatches)).toHaveLength(2)
  })

  it('đơn trước bị bỏ (chưa label) nay có label: có dòng, hết bị bỏ', async () => {
    const t = await withUsers()
    const data = JSON.parse(F144)
    data.orders[0].labelDownloaded = false
    await t.send(t.fulfill, 'danielle78999', JSON.stringify(data))
    expect(await countRows(t)).toBe(0)
    await t.send(t.fulfill, 'danielle78999', F144)
    expect(await countRows(t)).toBe(1)
    const [batch] = await t.db.select().from(importBatches)
    expect(batch!.skipped).toEqual([])
  })

  it('designer 403; chưa đăng nhập 401; không ghi gì', async () => {
    const t = await withUsers()
    const res = await t.send(t.designer, 'trudismith965', F142)
    expect(res.status).toBe(403)
    expect((await json(res)).error.code).toBe('FORBIDDEN')
    expect((await t.get('/api/imports', t.designer)).status).toBe(403)
    expect((await t.send('', 'trudismith965', F142)).status).toBe(401)
    expect(await t.db.select().from(importBatches)).toEqual([])
  })

  it('ngoài cửa sổ 3 ngày, shop lạ, thiếu trường → 400', async () => {
    const t = await withUsers()
    expect((await json(await t.send(t.fulfill, 'trudismith965', F142, '2020-01-01'))).error.code).toBe('OUT_OF_WINDOW')
    expect((await t.send(t.fulfill, '../x', F142)).status).toBe(400)
    expect((await t.post('/api/imports', { shop: 'a', date: TODAY }, t.fulfill)).status).toBe(400)
    expect(await t.db.select().from(importBatches)).toEqual([])
  })
})

describe('GET /api/imports', () => {
  it('trả lô và dòng trong cửa sổ, kèm tên người nạp', async () => {
    const t = await withUsers()
    const empty = await json(await t.get('/api/imports', t.fulfill))
    expect(empty).toEqual({ window: importWindow(new Date()), batches: [], rows: [], labels: [] })

    await t.send(t.fulfill, 'trudismith965', F142)
    await t.send(t.fulfill, 'danielle78999', F144)
    await t.send(t.fulfill, 'broken', '{')
    const body = await json(await t.get('/api/imports', t.admin))
    expect(body.batches.map((b: { shop: string }) => b.shop)).toEqual(['broken', 'danielle78999', 'trudismith965'])
    const trudi = body.batches.find((b: { shop: string }) => b.shop === 'trudismith965')
    expect(trudi).toMatchObject({ date: TODAY, orderCount: 5, rowCount: 6, importedBy: 'fulfill', error: null })
    expect(body.batches[0].error).toMatch(/JSON/)
    expect(body.rows).toHaveLength(7)
    expect(body.rows[0]).toMatchObject({ shop: 'danielle78999', itemNo: 1, itemCount: 1, buyer: 'buyer_144_1', createdBy: 'fulfill', date: TODAY })
    const bundle = body.rows.filter((r: { orderId: string }) => r.orderId === '6b174fb17dc2b3c6b22163d6')
    expect(bundle.map((r: { itemNo: number }) => r.itemNo)).toEqual([1, 2])
  })
})
