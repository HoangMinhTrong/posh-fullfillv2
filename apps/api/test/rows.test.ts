import { readFileSync } from 'node:fs'
import { OUTBOX_SYNC, importWindow } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, orders, outboxJobs, users } from '@pf/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

// orders.json thật 1.4.2 (buyer đã ẩn): 5 đơn, 1 bundle 2 áo (L, L), shop trudismith965 (mã acc mặc định HT22).
const core = (p: string) => readFileSync(new URL(`../../../packages/core/src/${p}`, import.meta.url))
const F142 = core('orders/fixtures/orders-1.4.2.json').toString('utf8')
const BUNDLE = '6b174fb17dc2b3c6b22163d6'
const SINGLE_L = '6b16d8d425362143e9c32c34'
const ORDER_IDS = ['6b177ea7260ae2ad14c44a1e', '6b17541523d7269912073392', BUNDLE, SINGLE_L, '6b16baa5cb00f344aaa1a661']
const LABEL = new Uint8Array(core(`label/fixtures/${BUNDLE}.pdf`))
const CROPPED = new TextEncoder().encode('%PDF-1.7\n% bản cắt giả\n%%EOF\n')
const T1 = '9434650110837051554720'
/** Label lạc: có PDF nhưng không có trong F142. */
const STRAY = '6b17608cd989608a633d943e'

/** F142 sửa đi: `change` chỉnh danh sách đơn (thêm đơn, thêm áo). */
const f142With = (change: (orders: Record<string, unknown>[]) => void) => {
  const data = JSON.parse(F142) as { orders: Record<string, unknown>[] }
  change(data.orders)
  return JSON.stringify(data)
}

const [TODAY] = importWindow(new Date()) as [string, string, string]
const folder = (iso: string) => iso.split('-').reverse().join('-')

async function withBatch(shop = 'trudismith965') {
  const t = await setup()
  const admin = await t.login(ADMIN_EMAIL)
  const fulfill = await t.login('fulfill@example.com')
  const designer = await t.login('designer@example.com')
  await t.db.update(users).set({ role: 'designer' }).where(eq(users.email, 'designer@example.com'))
  const fulfillId = (await json(await t.get('/api/me', fulfill.cookie))).user.id as string

  const reimport = async (content: string) =>
    json(await t.post('/api/imports', { shop, date: TODAY, fileName: `${folder(TODAY)}/${shop}/orders.json`, content }, fulfill.cookie))
  const imported = await reimport(F142)
  const batchId = imported.batchId as string

  const sendLabel = (orderId: string, tracking = T1) => {
    const form = new FormData()
    form.set('shop', shop)
    form.set('date', TODAY)
    form.set('fileName', `${orderId}.pdf`)
    form.set('tracking', tracking)
    form.set('review', '')
    form.set('original', new Blob([LABEL as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    form.set('cropped', new Blob([CROPPED as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    return t.app.request('/api/labels', { method: 'POST', headers: { cookie: fulfill.cookie }, body: form })
  }

  const rowsOf = async (orderId: string) =>
    t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.orderId, orderId)).orderBy(fulfillmentRows.itemNo)
  const rowId = async (orderId: string, itemNo = 1) => (await rowsOf(orderId))[itemNo - 1]!.id
  const edit = (id: string, body: unknown, cookie = fulfill.cookie) => t.patch(`/api/rows/${id}`, body, cookie)
  const ledger = (ids = [batchId], cookie = fulfill.cookie) => t.post('/api/rows/ledger', { batchIds: ids }, cookie)
  const view = async () => json(await t.get('/api/imports', fulfill.cookie))
  /** Điền màu + loại cho mọi dòng của đơn. */
  const fill = async (orderId: string) => {
    for (const r of await rowsOf(orderId)) expect((await edit(r.id, { color: 'Black', garmentType: 'Hoodie' })).status).toBe(200)
  }
  const jobs = () => t.db.select().from(outboxJobs)

  return { ...t, reimport, admin: admin.cookie, fulfill: fulfill.cookie, designer: designer.cookie, fulfillId, batchId, sendLabel, rowsOf, rowId, edit, ledger, view, fill, jobs }
}

describe('PATCH /api/rows/:id (E03-REQ-01..04)', () => {
  it('sửa màu: lưu Black, nguồn nguoi, một dòng nhật ký cũ "" mới Black', async () => {
    const t = await withBatch()
    const id = await t.rowId(SINGLE_L)
    const res = await t.edit(id, { color: 'Black' })
    expect(res.status).toBe(200)
    expect((await json(res)).row).toMatchObject({ id, color: 'Black', sources: { color: 'nguoi' }, status: 'draft' })
    const [row] = await t.rowsOf(SINGLE_L)
    expect(row).toMatchObject({ color: 'Black', sources: { color: 'nguoi' } })
    const audits = await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'fulfillment_row'), eq(auditLog.entityId, id)))
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ actorId: t.fulfillId, field: 'color', oldValue: '', newValue: 'Black' })
  })

  it('gửi lại cùng giá trị → không thêm nhật ký', async () => {
    const t = await withBatch()
    const id = await t.rowId(SINGLE_L)
    await t.edit(id, { color: 'Black' })
    expect((await t.edit(id, { color: 'Black' })).status).toBe(200)
    expect(await t.db.select().from(auditLog).where(eq(auditLog.entityId, id))).toHaveLength(1)
  })

  it('earning "abc", trường lạ, thân rỗng → 400 INVALID_INPUT, không đổi gì', async () => {
    const t = await withBatch()
    const id = await t.rowId(SINGLE_L)
    const before = (await t.rowsOf(SINGLE_L))[0]
    for (const body of [{ earning: 'abc' }, { color: 'Black', buyer: 'x' }, {}, { size: 'x'.repeat(50) }]) {
      const res = await t.edit(id, body)
      expect(res.status).toBe(400)
      expect((await json(res)).error.code).toBe('INVALID_INPUT')
    }
    expect((await t.rowsOf(SINGLE_L))[0]).toEqual(before)
    expect(await t.db.select().from(auditLog).where(eq(auditLog.entityId, id))).toHaveLength(0)
  })

  it('dòng không có → 404', async () => {
    const t = await withBatch()
    expect((await t.edit('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', { color: 'Black' })).status).toBe(404)
    expect((await t.edit('khong-phai-uuid', { color: 'Black' })).status).toBe(404)
  })

  it('giá vốn theo bảng: loại Hoodie, size L → 11.50 nguồn tu_dong; người nhập 9,00 rồi đổi loại → giữ 9.00 (INV-5)', async () => {
    const t = await withBatch()
    expect((await t.put('/api/admin/settings/costs', { costs: [{ garmentType: 'Hoodie', size: 'L', price: '11,50' }, { garmentType: 'Sweatshirt', size: 'L', price: '8' }] }, t.admin)).status).toBe(200)
    const id = await t.rowId(SINGLE_L)
    const auto = (await json(await t.edit(id, { garmentType: 'Hoodie' }))).row
    expect(auto).toMatchObject({ cost: '11.50', sources: { garmentType: 'nguoi', cost: 'tu_dong' } })
    const audits = await t.db.select().from(auditLog).where(eq(auditLog.entityId, id))
    expect(audits.map((a) => [a.field, a.oldValue, a.newValue])).toEqual([
      ['garmentType', '', 'Hoodie'],
      ['cost', null, 11.5],
    ])

    await t.edit(id, { cost: '9,00' })
    const kept = (await json(await t.edit(id, { garmentType: 'Sweatshirt' }))).row
    expect(kept).toMatchObject({ cost: '9.00', garmentType: 'Sweatshirt', sources: { cost: 'nguoi' } })
  })

  it('designer → 403; chưa đăng nhập → 401', async () => {
    const t = await withBatch()
    const id = await t.rowId(SINGLE_L)
    expect((await t.edit(id, { color: 'Black' }, t.designer)).status).toBe(403)
    expect((await t.edit(id, { color: 'Black' }, '')).status).toBe(401)
    expect((await t.rowsOf(SINGLE_L))[0]!.color).toBe('')
  })
})

describe('GET /api/imports: ô thiếu và số dòng sẵn sàng (E03-REQ-05)', () => {
  it('dòng không màu, label không tracking → missing = tracking, màu', async () => {
    const t = await withBatch()
    await t.sendLabel(SINGLE_L, '')
    await t.edit(await t.rowId(SINGLE_L), { garmentType: 'Hoodie' })
    const row = (await t.view()).rows.find((r: { orderId: string }) => r.orderId === SINGLE_L)
    expect(row.missing).toEqual(['tracking', 'color'])
    expect(row).toMatchObject({ status: 'draft', garmentType: 'Hoodie', sources: { garmentType: 'nguoi' }, ledgeredAt: null })
  })

  it('bundle dòng 2 earning trống → không thiếu earning', async () => {
    const t = await withBatch()
    await t.sendLabel(BUNDLE)
    await t.fill(BUNDLE)
    const rows = (await t.view()).rows.filter((r: { orderId: string }) => r.orderId === BUNDLE)
    expect(rows.map((r: { itemNo: number; earning: string | null; missing: string[] }) => [r.itemNo, r.earning, r.missing])).toEqual([
      [1, '27.88', []],
      [2, null, []],
    ])
    expect((await t.view()).batches[0]).toMatchObject({ readyCount: 2, draftCount: 6, ledgeredAt: null })
  })

  it('shop chưa có mã acc trong cài đặt → missing có mã acc', async () => {
    const t = await withBatch('shopla123')
    await t.sendLabel(SINGLE_L)
    await t.fill(SINGLE_L)
    const row = (await t.view()).rows.find((r: { orderId: string }) => r.orderId === SINGLE_L)
    expect(row.missing).toEqual(['shopCode'])
    expect((await t.view()).batches[0].readyCount).toBe(0)
  })
})

describe('POST /api/rows/ledger (E03-REQ-06..09)', () => {
  it('bundle có áo thiếu màu → không dòng nào của đơn ghi sổ, đơn nằm trong danh sách giữ lại (INV-8)', async () => {
    const t = await withBatch()
    await t.sendLabel(BUNDLE)
    await t.edit(await t.rowId(BUNDLE, 1), { color: 'Black', garmentType: 'Hoodie' })
    await t.edit(await t.rowId(BUNDLE, 2), { garmentType: 'Hoodie' })
    const res = await t.ledger()
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.ledgered).toBe(0)
    expect(body.held).toContainEqual({ orderId: BUNDLE, buyer: 'buyer_142_3', missing: ['color'] })
    expect((await t.rowsOf(BUNDLE)).map((r) => r.status)).toEqual(['draft', 'draft'])
    expect(await t.jobs()).toEqual([])
  })

  it('bundle chưa nạp đủ áo (item_count 3, 2 dòng) → giữ cả đơn', async () => {
    const t = await withBatch()
    await t.sendLabel(BUNDLE)
    await t.fill(BUNDLE)
    await t.db.update(orders).set({ itemCount: 3 }).where(eq(orders.orderId, BUNDLE))
    const body = await json(await t.ledger())
    expect(body.ledgered).toBe(0)
    expect(body.held).toContainEqual({ orderId: BUNDLE, buyer: 'buyer_142_3', missing: ['bundleItems'] })
    expect((await t.rowsOf(BUNDLE)).every((r) => r.status === 'draft')).toBe(true)
  })

  it('2 đơn sẵn sàng (1 bundle 2 áo) → 3 dòng ledgered, 2 việc outbox pending, nhật ký; gọi lại không thêm gì (E03-REQ-07, 08)', async () => {
    const t = await withBatch()
    for (const id of [BUNDLE, SINGLE_L]) {
      await t.sendLabel(id)
      await t.fill(id)
    }
    const res = await t.ledger()
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.ledgered).toBe(3)
    expect(body.orders).toBe(2)
    expect(body.held.map((h: { orderId: string }) => h.orderId).sort()).toEqual(ORDER_IDS.filter((id) => id !== BUNDLE && id !== SINGLE_L).sort())

    for (const id of [BUNDLE, SINGLE_L])
      for (const r of await t.rowsOf(id)) {
        expect(r.status).toBe('ledgered')
        expect(r.ledgeredBy).toBe(t.fulfillId)
        expect(r.ledgeredAt).toBeInstanceOf(Date)
      }
    expect((await t.rowsOf(ORDER_IDS[0]!))[0]!.status).toBe('draft')

    const jobs = await t.jobs()
    expect(jobs.map((j) => [j.orderId, j.kind, j.status, j.attempts, j.createdBy]).sort()).toEqual(
      [BUNDLE, SINGLE_L].sort().map((id) => [id, OUTBOX_SYNC, 'pending', 0, t.fulfillId]),
    )
    const audits = await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'fulfillment_row'), eq(auditLog.field, 'status')))
    expect(audits).toHaveLength(3)
    expect(audits[0]).toMatchObject({ actorId: t.fulfillId, oldValue: 'draft', newValue: 'ledgered' })

    // Lô còn dòng nháp → chưa có mốc ghi sổ.
    const [batch] = await t.db.select().from(importBatches).where(eq(importBatches.id, t.batchId))
    expect(batch!.ledgeredAt).toBeNull()

    // E03-REQ-08: gọi lại cùng lô.
    const again = await json(await t.ledger())
    expect(again.ledgered).toBe(0)
    expect(await t.jobs()).toHaveLength(2)
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'fulfillment_row'), eq(auditLog.field, 'status')))).toHaveLength(3)

    // E03-REQ-25: dòng đã ghi sổ vẫn sửa được, vẫn là ledgered (chi tiết trong sheet-sync.test.ts).
    const ledgeredId = await t.rowId(SINGLE_L)
    expect((await t.edit(ledgeredId, { color: 'White' })).status).toBe(200)
    expect((await t.rowsOf(SINGLE_L))[0]).toMatchObject({ color: 'White', status: 'ledgered' })

    // Trang Nạp đơn: dòng hiện đã ghi sổ, người ghi sổ.
    const v = await t.view()
    const row = v.rows.find((r: { id: string }) => r.id === ledgeredId)
    expect(row).toMatchObject({ status: 'ledgered', ledgeredBy: 'fulfill', orderMissing: [] })
    expect(v.batches[0]).toMatchObject({ readyCount: 0, draftCount: 3 })
  })

  it('ghi sổ dòng nháp cuối của lô → import_batches.ledgered_at được ghi (E03-REQ-09)', async () => {
    const t = await withBatch()
    for (const id of ORDER_IDS) {
      await t.sendLabel(id)
      await t.fill(id)
    }
    const body = await json(await t.ledger())
    expect(body).toMatchObject({ ledgered: 6, orders: 5, held: [] })
    const [batch] = await t.db.select().from(importBatches).where(eq(importBatches.id, t.batchId))
    expect(batch!.ledgeredAt).toBeInstanceOf(Date)
    const audit = await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'import_batch'), eq(auditLog.field, 'ledgered_at')))
    expect(audit).toHaveLength(1)
    expect((await t.view()).batches[0].ledgeredAt).not.toBeNull()
  })

  it('input sai → 400; lô không có → không ghi gì', async () => {
    const t = await withBatch()
    expect((await t.post('/api/rows/ledger', { batchIds: [] }, t.fulfill)).status).toBe(400)
    expect((await t.post('/api/rows/ledger', { batchIds: ['x'] }, t.fulfill)).status).toBe(400)
    expect((await t.post('/api/rows/ledger', { batchIds: [t.batchId], rows: [] }, t.fulfill)).status).toBe(400)
    expect(await json(await t.ledger(['0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b']))).toEqual({ ledgered: 0, orders: 0, held: [] })
  })

  it('designer → 403, không ghi gì', async () => {
    const t = await withBatch()
    await t.sendLabel(SINGLE_L)
    await t.fill(SINGLE_L)
    expect((await t.ledger([t.batchId], t.designer)).status).toBe(403)
    expect((await t.rowsOf(SINGLE_L))[0]!.status).toBe('draft')
    expect(await t.jobs()).toEqual([])
  })

  it('đơn từ label lạc điền tay đủ ô → vẫn giữ lại; orders.json nạp sau không ghi đè size, earning người nhập (INV-5)', async () => {
    const t = await withBatch()
    await t.sendLabel(STRAY)
    const id = await t.rowId(STRAY)
    for (const body of [{ size: 'L', color: 'Black', garmentType: 'Hoodie', earning: '20' }]) expect((await t.edit(id, body)).status).toBe(200)
    const row = (await t.view()).rows.find((r: { id: string }) => r.id === id)
    expect(row.missing).toEqual(['order'])
    const body = await json(await t.ledger())
    expect(body.held).toContainEqual({ orderId: STRAY, buyer: '', missing: ['order'] })
    expect((await t.rowsOf(STRAY))[0]!.status).toBe('draft')

    const res = await t.reimport(
      f142With((list) => list.push({ ...list[3], orderId: STRAY, buyer: 'buyer_stray', size: 'S', earning: 36, items: [], title: 'Áo lạc' })),
    )
    expect(res.newOrders).toBe(1)
    const [after] = await t.rowsOf(STRAY)
    expect(after).toMatchObject({ title: 'Áo lạc', size: 'L', earning: '20.00', status: 'draft' })
  })

  it('lô đã ghi sổ hết, nạp thêm áo cho bundle → ledgered_at của lô xoá; áo mới đủ ô ghi sổ được, việc của đơn mở lại', async () => {
    const t = await withBatch()
    for (const id of ORDER_IDS) {
      await t.sendLabel(id)
      await t.fill(id)
    }
    expect((await json(await t.ledger())).ledgered).toBe(6)

    const res = await t.reimport(
      f142With((list) => {
        const b = list.find((o) => o.orderId === BUNDLE)!
        const items = b.items as Record<string, unknown>[]
        items.push({ ...items[0], title: 'Áo thứ ba', size: 'L' })
      }),
    )
    expect(res.newRows).toBe(1)
    const [batch] = await t.db.select().from(importBatches).where(eq(importBatches.id, t.batchId))
    expect(batch!.ledgeredAt).toBeNull()

    await t.db.update(outboxJobs).set({ status: 'done', attempts: 3 }).where(eq(outboxJobs.orderId, BUNDLE))
    await t.edit(await t.rowId(BUNDLE, 3), { color: 'Black', garmentType: 'Hoodie' })
    const body = await json(await t.ledger())
    expect(body).toMatchObject({ ledgered: 1, orders: 1, held: [] })
    expect((await t.rowsOf(BUNDLE))[2]!.status).toBe('ledgered')
    // Không thêm việc thứ hai; việc của đơn mở lại.
    expect(await t.jobs()).toHaveLength(5)
    expect((await t.jobs()).find((j) => j.orderId === BUNDLE)).toMatchObject({ status: 'pending', attempts: 0 })
  })
})
