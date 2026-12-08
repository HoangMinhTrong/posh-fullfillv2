import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { importWindow } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, labels, orders, users } from '@pf/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

// Label thật 08-12-2026 đã ẩn (fixture của core) và orders.json thật 1.4.2 (buyer đã ẩn).
const core = (p: string) => readFileSync(new URL(`../../../packages/core/src/${p}`, import.meta.url))
const F142 = core('orders/fixtures/orders-1.4.2.json').toString('utf8')
const BUNDLE = '6b174fb17dc2b3c6b22163d6' // đơn bundle 2 áo trong F142
const LABEL = new Uint8Array(core(`label/fixtures/${BUNDLE}.pdf`))
const OTHER = new Uint8Array(core('label/fixtures/6b16baa5cb00f344aaa1a661.pdf'))
const CROPPED = new TextEncoder().encode('%PDF-1.7\n% bản cắt giả\n%%EOF\n')
const T1 = '9434650110837051554720'
const T2 = '9434650110837050322696'

const [TODAY] = importWindow(new Date()) as [string, string, string]
const folder = (iso: string) => iso.split('-').reverse().join('-')
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

interface LabelForm {
  shop?: string
  date?: string
  fileName?: string
  tracking?: string
  review?: string
  original?: Uint8Array | null
  cropped?: Uint8Array | null
}

async function withUsers() {
  const t = await setup()
  const admin = await t.login(ADMIN_EMAIL)
  const fulfill = await t.login('fulfill@example.com')
  const designer = await t.login('designer@example.com')
  await t.db.update(users).set({ role: 'designer' }).where(eq(users.email, 'designer@example.com'))
  const idOf = async (cookie: string) => (await json(await t.get('/api/me', cookie))).user.id as string

  const importOrders = (cookie: string, shop: string, content: string) =>
    t.post('/api/imports', { shop, date: TODAY, fileName: `${folder(TODAY)}/${shop}/orders.json`, content }, cookie)

  const sendLabel = (cookie: string, f: LabelForm = {}) => {
    const form = new FormData()
    form.set('shop', f.shop ?? 'trudismith965')
    form.set('date', f.date ?? TODAY)
    form.set('fileName', f.fileName ?? `${BUNDLE}.pdf`)
    form.set('tracking', f.tracking ?? T1)
    form.set('review', f.review ?? '')
    if (f.original !== null) form.set('original', new Blob([(f.original ?? LABEL) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    if (f.cropped !== null) form.set('cropped', new Blob([(f.cropped ?? CROPPED) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    return t.app.request('/api/labels', { method: 'POST', headers: { cookie }, body: form })
  }
  const patchTracking = (cookie: string, id: string, tracking: string) => t.patch(`/api/labels/${id}`, { tracking }, cookie)
  const view = async () => json(await t.get('/api/imports', fulfill.cookie))
  const labelAudits = () => t.db.select().from(auditLog).where(eq(auditLog.entity, 'label'))

  return {
    ...t,
    admin: admin.cookie,
    fulfill: fulfill.cookie,
    designer: designer.cookie,
    fulfillId: await idOf(fulfill.cookie),
    importOrders,
    sendLabel,
    patchTracking,
    view,
    labelAudits,
  }
}

describe('POST /api/labels', () => {
  it('lưu PDF gốc y hệt (cùng SHA-256) và PDF cắt; gắn với đơn; audit (E01-REQ-22, INV-11, INV-6)', async () => {
    const t = await withUsers()
    await t.importOrders(t.fulfill, 'trudismith965', F142)
    const res = await t.sendLabel(t.fulfill)
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body).toMatchObject({ status: 'created', stray: false, orderId: BUNDLE, tracking: T1, trackingSource: 'auto' })

    const [row] = await t.db.select().from(labels)
    expect(sha(row!.original)).toBe(sha(LABEL))
    expect(Buffer.from(row!.original).equals(Buffer.from(LABEL))).toBe(true)
    expect(Buffer.from(row!.cropped).equals(Buffer.from(CROPPED))).toBe(true)
    expect(row).toMatchObject({ orderId: BUNDLE, fileName: `${BUNDLE}.pdf`, fileHash: sha(LABEL), createdBy: t.fulfillId, updatedBy: t.fulfillId })

    const log = await t.labelAudits()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorId: t.fulfillId, entityId: row!.id, newValue: expect.objectContaining({ tracking: T1, trackingSource: 'auto' }) })
    // INV-2: label không tạo dòng mới cho đơn đã có dòng.
    expect(await t.db.select().from(fulfillmentRows)).toHaveLength(6)
  })

  it('bundle: mọi dòng của đơn cùng label và tracking (E01-REQ-20)', async () => {
    const t = await withUsers()
    const content = JSON.stringify({
      orders: [{ orderId: 'c'.repeat(24), buyer: 'b3', labelDownloaded: true, items: ['S', 'M', 'L'].map((size, i) => ({ title: `Áo ${i + 1}`, size })) }],
    })
    await t.importOrders(t.fulfill, 'shop1', content)
    const { labelId } = await json(await t.sendLabel(t.fulfill, { shop: 'shop1', fileName: `${'c'.repeat(24)}.pdf` }))
    const rows = (await t.view()).rows
    expect(rows).toHaveLength(3)
    expect(rows.map((r: { label: { id: string; tracking: string } }) => [r.label.id, r.label.tracking])).toEqual([
      [labelId, T1],
      [labelId, T1],
      [labelId, T1],
    ])
  })

  it('label lạc: một đơn trống + đúng một dòng item_no 1; orders.json nạp sau thì điền dòng (E01-REQ-21, INV-2)', async () => {
    const t = await withUsers()
    const data = JSON.parse(F142)
    const without = { ...data, orders: data.orders.filter((o: { orderId: string }) => o.orderId !== BUNDLE) }
    await t.importOrders(t.fulfill, 'trudismith965', JSON.stringify(without))

    // Label nằm nhầm thư mục Shop khác.
    const body = await json(await t.sendLabel(t.fulfill, { shop: 'othershop' }))
    expect(body).toMatchObject({ status: 'created', stray: true, orderId: BUNDLE })
    // Gửi lại label lạc (file khác) không tạo thêm dòng.
    await t.sendLabel(t.fulfill, { shop: 'othershop', original: OTHER })
    const stray = await t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.orderId, BUNDLE))
    expect(stray.map((r) => [r.itemNo, r.title])).toEqual([[1, '']])
    const [order] = await t.db.select().from(orders).where(eq(orders.orderId, BUNDLE))
    expect(order).toMatchObject({ placeholder: true, buyer: '', itemCount: 1, shop: 'othershop' })

    // orders.json có đơn đó: điền đơn, điền dòng 1, thêm áo thứ 2 của bundle.
    const res = await json(await t.importOrders(t.fulfill, 'trudismith965', F142))
    expect(res).toMatchObject({ status: 'updated', newOrders: 1, newRows: 2 })
    const filled = (await t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.orderId, BUNDLE))).sort((a, b) => a.itemNo - b.itemNo)
    expect(filled.map((r) => [r.itemNo, r.title !== '', r.earning])).toEqual([
      [1, true, '27.88'],
      [2, true, null],
    ])
    const [after] = await t.db.select().from(orders).where(eq(orders.orderId, BUNDLE))
    const [trudi] = await t.db.select().from(importBatches).where(eq(importBatches.shop, 'trudismith965'))
    expect(after).toMatchObject({ placeholder: false, buyer: 'buyer_142_3', itemCount: 2, orderDate: '2026-12-07', shop: 'trudismith965', batchId: trudi!.id })
    const rows = (await t.view()).rows.filter((r: { orderId: string }) => r.orderId === BUNDLE)
    expect(rows.every((r: { label: { tracking: string } | null }) => r.label?.tracking === T1)).toBe(true)
  })

  it('tên file không có mã đơn: label lưu, không gắn dòng; lô liệt kê tên file (E01-REQ-21)', async () => {
    const t = await withUsers()
    await t.importOrders(t.fulfill, 'trudismith965', F142)
    const body = await json(await t.sendLabel(t.fulfill, { fileName: 'scan.pdf', tracking: '' }))
    expect(body).toMatchObject({ status: 'created', orderId: null, stray: false, tracking: null, trackingSource: null })
    expect(await t.db.select().from(fulfillmentRows)).toHaveLength(6)
    const v = await t.view()
    expect(v.batches[0]).toMatchObject({ labelCount: 1, unmatchedLabels: ['scan.pdf'] })
    expect(v.rows.every((r: { label: unknown }) => r.label === null)).toBe(true)
  })

  it('thư mục chỉ có label, chưa có orders.json: tạo lô báo thiếu; nạp orders.json sau thì hết lỗi', async () => {
    const t = await withUsers()
    await t.sendLabel(t.fulfill)
    const [batch] = await t.db.select().from(importBatches)
    expect(batch!.error).toContain('chưa có orders.json')
    const res = await json(await t.importOrders(t.fulfill, 'trudismith965', F142))
    expect(res).toMatchObject({ status: 'updated', error: null })
    const [after] = await t.db.select().from(importBatches)
    expect(after!.error).toBeNull()
    expect(await t.db.select().from(fulfillmentRows)).toHaveLength(6)
  })

  it('không đọc được tracking: tracking rỗng, giữ cờ cần kiểm tra (E01-REQ-18)', async () => {
    const t = await withUsers()
    await t.importOrders(t.fulfill, 'trudismith965', F142)
    const review = 'Không đọc được tracking, nhập tay'
    await t.sendLabel(t.fulfill, { tracking: '', review })
    const [row] = await t.db.select().from(labels)
    expect(row).toMatchObject({ tracking: null, trackingSource: null, review })
    const v = await t.view()
    expect(v.rows.find((r: { orderId: string }) => r.orderId === BUNDLE).label).toMatchObject({ tracking: null, review })
  })

  it('quét lại cùng file (cùng SHA-256): không ghi gì, không audit (E01-REQ-22)', async () => {
    const t = await withUsers()
    await t.sendLabel(t.fulfill)
    const [before] = await t.db.select().from(labels)
    const body = await json(await t.sendLabel(t.admin, { tracking: T2 }))
    expect(body).toMatchObject({ status: 'unchanged', tracking: T1 })
    const [after] = await t.db.select().from(labels)
    expect(after).toEqual(before)
    expect(await t.labelAudits()).toHaveLength(1)
    // GET trả hash để trình duyệt khỏi cắt lại.
    expect((await t.view()).labels).toEqual([{ id: before!.id, shop: 'trudismith965', date: TODAY, fileName: `${BUNDLE}.pdf`, fileHash: sha(LABEL) }])
  })

  it('file đổi, tracking tự đọc khác: cập nhật nguồn auto', async () => {
    const t = await withUsers()
    await t.sendLabel(t.fulfill)
    const body = await json(await t.sendLabel(t.admin, { original: OTHER, tracking: T2 }))
    expect(body).toMatchObject({ status: 'updated', tracking: T2, trackingSource: 'auto' })
    expect(await t.labelAudits()).toHaveLength(2)
  })

  it.each([
    ['không phải PDF', { original: new TextEncoder().encode('hello') }, 'INVALID_FILE'],
    ['bản cắt không phải PDF', { cropped: new TextEncoder().encode('<html>') }, 'INVALID_FILE'],
    ['quá 2 MB', { original: (() => {
      const big = new Uint8Array(2 * 1024 * 1024 + 1)
      big.set(new TextEncoder().encode('%PDF-1.7'))
      return big
    })() }, 'INVALID_FILE'],
    ['thiếu bản cắt', { cropped: null }, 'INVALID_FILE'],
    ['tracking sai định dạng', { tracking: '12345' }, 'INVALID_TRACKING'],
    ['tên file có thư mục', { fileName: '../x.pdf' }, 'INVALID_INPUT'],
    ['tên file không phải .pdf', { fileName: 'x.png' }, 'INVALID_INPUT'],
    ['ngày ngoài cửa sổ', { date: '2020-01-01' }, 'OUT_OF_WINDOW'],
  ] as [string, LabelForm, string][])('%s → 400, không lưu', async (_name, form, code) => {
    const t = await withUsers()
    const res = await t.sendLabel(t.fulfill, form)
    expect(res.status).toBe(400)
    expect((await json(res)).error.code).toBe(code)
    expect(await t.db.select().from(labels)).toEqual([])
  })
})

describe('PATCH /api/labels/:id (E01-REQ-18, 19)', () => {
  it('nhập tay: lưu nguồn manual, audit; sai định dạng → 400 giữ giá trị cũ', async () => {
    const t = await withUsers()
    const { labelId } = await json(await t.sendLabel(t.fulfill, { tracking: '' }))

    const bad = await t.patchTracking(t.fulfill, labelId, '9434 abc')
    expect(bad.status).toBe(400)
    expect((await json(bad)).error.code).toBe('INVALID_TRACKING')
    expect((await t.db.select().from(labels))[0]).toMatchObject({ tracking: null, trackingSource: null })

    const ok = await t.patchTracking(t.fulfill, labelId, "'9434 6501 1083 7051 5547 20")
    expect(await json(ok)).toEqual({ id: labelId, tracking: T1, trackingSource: 'manual' })
    expect((await t.db.select().from(labels))[0]).toMatchObject({ tracking: T1, trackingSource: 'manual', updatedBy: t.fulfillId })
    const log = (await t.labelAudits()).filter((a) => a.field === 'tracking')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ oldValue: { tracking: null, trackingSource: null }, newValue: { tracking: T1, trackingSource: 'manual' } })
  })

  it('quét lại sau khi nhập tay, label đổi file, tracking tự đọc khác: giữ tracking tay (INV-5)', async () => {
    const t = await withUsers()
    const { labelId } = await json(await t.sendLabel(t.fulfill, { tracking: T1 }))
    await t.patchTracking(t.fulfill, labelId, T2)
    const body = await json(await t.sendLabel(t.fulfill, { original: OTHER, tracking: T1 }))
    expect(body).toMatchObject({ status: 'updated', tracking: T2, trackingSource: 'manual' })
    expect((await t.db.select().from(labels))[0]).toMatchObject({ tracking: T2, trackingSource: 'manual', fileHash: sha(OTHER) })
  })

  it('đơn có nhiều label (thư mục khác): dòng hiện tracking tay dù label tự đọc mới hơn (INV-5)', async () => {
    const t = await withUsers()
    await t.importOrders(t.fulfill, 'trudismith965', F142)
    const { labelId } = await json(await t.sendLabel(t.fulfill, { tracking: '' }))
    await t.patchTracking(t.fulfill, labelId, T2)
    // Cùng đơn, file tải lại nằm ở thư mục Shop khác, gửi sau nên mới hơn, tracking tự đọc khác.
    await t.sendLabel(t.fulfill, { shop: 'danielle78999', original: OTHER, tracking: T1 })
    const rows = (await t.view()).rows.filter((r: { orderId: string }) => r.orderId === BUNDLE)
    expect(rows.map((r: { label: { tracking: string; trackingSource: string } }) => [r.label.tracking, r.label.trackingSource])).toEqual([
      [T2, 'manual'],
      [T2, 'manual'],
    ])
  })

  it('label không có → 404', async () => {
    const t = await withUsers()
    expect((await t.patchTracking(t.fulfill, '0190a000-0000-7000-8000-000000000000', T1)).status).toBe(404)
    expect((await t.patchTracking(t.fulfill, 'abc', T1)).status).toBe(404)
  })
})

describe('GET /api/labels/:id/cropped (E01-REQ-24)', () => {
  it('trả PDF đã cắt; label do người khác gửi ở lô khác vẫn tải được', async () => {
    const t = await withUsers()
    const { labelId } = await json(await t.sendLabel(t.admin, { shop: 'danielle78999' }))
    const res = await t.get(`/api/labels/${labelId}/cropped`, t.fulfill)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toContain(`${BUNDLE}-4x6.pdf`)
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(CROPPED))).toBe(true)
    expect((await t.get('/api/labels/0190a000-0000-7000-8000-000000000000/cropped', t.fulfill)).status).toBe(404)
  })
})

describe('quyền', () => {
  it('designer nhận 403 khi gửi label, sửa tracking, tải label; chưa đăng nhập 401', async () => {
    const t = await withUsers()
    const { labelId } = await json(await t.sendLabel(t.fulfill))
    expect((await t.sendLabel(t.designer)).status).toBe(403)
    expect((await t.patchTracking(t.designer, labelId, T2)).status).toBe(403)
    expect((await t.get(`/api/labels/${labelId}/cropped`, t.designer)).status).toBe(403)
    expect((await t.sendLabel('')).status).toBe(401)
    expect((await t.db.select().from(labels))[0]).toMatchObject({ tracking: T1 })
  })
})

describe('POST /api/imports: item_count theo áo mới', () => {
  it('extension thêm áo vào đơn đã nạp: item_count tăng, dòng cũ giữ nguyên', async () => {
    const t = await withUsers()
    const order = (n: number) => ({
      orders: [{ orderId: 'd'.repeat(24), buyer: 'b', labelDownloaded: true, items: Array.from({ length: n }, (_, i) => ({ title: `Áo ${i + 1}`, size: 'M' })) }],
    })
    await t.importOrders(t.fulfill, 'shop2', JSON.stringify(order(2)))
    const [before] = await t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.itemNo, 1))
    const res = await json(await t.importOrders(t.fulfill, 'shop2', JSON.stringify(order(3))))
    expect(res).toMatchObject({ newOrders: 0, newRows: 1 })
    const [o] = await t.db.select().from(orders)
    expect(o!.itemCount).toBe(3)
    const [after] = await t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.itemNo, 1))
    expect(after).toEqual(before)
  })
})
