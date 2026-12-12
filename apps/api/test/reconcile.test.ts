// Đối chiếu sheet Team với sổ (story 3.4) với sheet giả: sửa ô trên lưới giả, xoá metadata, khối tình trạng (E03-REQ-26..30, INV-12).
import { readFileSync } from 'node:fs'
import { DEFAULT_GENERAL, importWindow } from '@pf/core'
import { auditLog, costs, fulfillmentRows, googleTokens, labels, outboxJobs, reconcileRuns, sheetRowLinks } from '@pf/db'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { SheetsClient } from '../src/adapters/sheets.ts'
import { encrypt } from '../src/auth/crypto.ts'
import { runReconcile } from '../src/jobs/reconcile.ts'
import { runSync } from '../src/jobs/sync.ts'
import { ADMIN_EMAIL, JOB_SECRET, TEAM_HEADER, json, setup } from './helpers.ts'

const core = (p: string) => readFileSync(new URL(`../../../packages/core/src/${p}`, import.meta.url))
const F142 = core('orders/fixtures/orders-1.4.2.json').toString('utf8')
const SINGLE = '6b16d8d425362143e9c32c34'
const BUNDLE = '6b174fb17dc2b3c6b22163d6' // 2 áo
const ORIGINAL = new Uint8Array(core(`label/fixtures/${SINGLE}.pdf`))
const CROPPED = new TextEncoder().encode('%PDF-1.7\n% bản cắt giả\n%%EOF\n')
const T1 = '9434650110837051554720'
const T2 = '9434650110837051684991'
const [TODAY] = importWindow(new Date()) as [string, string, string]
const SHEET = DEFAULT_GENERAL.sheetId
const TAB = DEFAULT_GENERAL.tabName

/** Lô đã ghi sổ và đã lên sheet giả; `fills`: ô điền cho từng đơn. */
async function world(fills: Record<string, Record<string, unknown>[]> = { [SINGLE]: [{ earning: '13.6', cost: '5.49' }] }) {
  const t = await setup()
  const admin = (await t.login(ADMIN_EMAIL)).cookie
  const fulfill = (await t.login('fulfill@example.com')).cookie
  const shop = 'danielle78999'
  const batch = await json(await t.post('/api/imports', { shop, date: TODAY, fileName: `x/${shop}/orders.json`, content: F142 }, fulfill))
  const rowsOf = (orderId: string) => t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.orderId, orderId)).orderBy(fulfillmentRows.itemNo)
  for (const [orderId, f] of Object.entries(fills)) {
    const form = new FormData()
    for (const [k, v] of Object.entries({ shop, date: TODAY, fileName: `${orderId}.pdf`, tracking: T1, review: '' })) form.set(k, v)
    form.set('original', new Blob([ORIGINAL as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    form.set('cropped', new Blob([CROPPED as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    expect((await t.app.request('/api/labels', { method: 'POST', headers: { cookie: fulfill }, body: form })).status).toBe(200)
    for (const [i, r] of (await rowsOf(orderId)).entries())
      expect((await t.patch(`/api/rows/${r.id}`, { color: 'Black', garmentType: 'Hoodie', ...f[i] }, fulfill)).status).toBe(200)
  }
  expect((await json(await t.post('/api/rows/ledger', { batchIds: [batch.batchId] }, fulfill))).orders).toBe(Object.keys(fills).length)
  const sync = () => runSync(t.deps, { deadline: Date.now() + 20_000 })
  expect(await sync()).toMatchObject({ done: Object.keys(fills).length })

  const grid = () => t.sheets.tabs[SHEET]![TAB]!
  const col = (header: string) => grid()[0]!.indexOf(header)
  const cell = (row: number, header: string) => grid()[row - 1]?.[col(header)] ?? ''
  /** Người sửa ô trên sheet. */
  const edit = (row: number, header: string, value: string) => (grid()[row - 1]![col(header)] = value)
  const reconcile = () => runReconcile(t.deps, { deadline: Date.now() + 20_000 })
  const link = async (rowId: string) => (await t.db.select().from(sheetRowLinks).where(eq(sheetRowLinks.rowId, rowId)))[0]!
  const sheetAudits = () => t.db.select().from(auditLog).where(sql`${auditLog.newValue}->>'via' = 'sheet'`)
  const writesSince = (n: number) => t.sheets.writes.slice(n).flat()
  // Lần đầu: chỉ lưu giá trị đọc lại.
  expect(await reconcile()).toMatchObject({ cellsPulled: 0, error: null })
  return { ...t, admin, fulfill, rowsOf, sync, grid, cell, edit, reconcile, link, sheetAudits, writesSince }
}

describe('đối chiếu sheet Team (E03-REQ-26..29, INV-12)', () => {
  it('lần đầu: lưu giá trị đọc lại, không đổi gì trong app (E03-REQ-26)', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    const l = await t.link(row!.id)
    expect(l.readBack).toMatchObject({ color: 'Black', earning: '13,6', status: '' })
    expect(l.reconciledAt).not.toBeNull()
    expect(row).toMatchObject({ color: 'Black', earning: '13.60' })
    expect(await t.sheetAudits()).toEqual([])
    // Chỉ đọc (AD-14 + Never: không ghi gì lên sheet).
    const writes = t.sheets.writes.length
    await t.reconcile()
    expect(t.sheets.writes).toHaveLength(writes)
    expect(await t.db.select().from(reconcileRuns)).toHaveLength(2)
  })

  it('người sửa Color → app lấy Navy nguồn nguoi, ảnh chụp + đọc lại Navy, 1 nhật ký via sheet; worker không ghi đè (E03-REQ-27, INV-12)', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    t.edit(2, 'Color', 'Navy')
    expect(await t.reconcile()).toMatchObject({ rowsChecked: 1, cellsPulled: 1, rowsMissing: 0 })
    expect((await t.rowsOf(SINGLE))[0]).toMatchObject({ color: 'Navy', sources: expect.objectContaining({ color: 'nguoi' }) })
    const l = await t.link(row!.id)
    expect([l.values.color, l.readBack!.color]).toEqual(['Navy', 'Navy'])
    const audits = await t.sheetAudits()
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ actorId: null, entityId: row!.id, field: 'color', oldValue: 'Black', newValue: { value: 'Navy', via: 'sheet' } })

    // Sửa ô khác trong app → worker chỉ ghi ô đó, không ghi lại Color.
    const n = t.sheets.writes.length
    expect((await t.patch(`/api/rows/${row!.id}`, { note: 'gấp' }, t.fulfill)).status).toBe(200)
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.writesSince(n).map((c) => TEAM_HEADER[c.col])).toEqual(['Note đơn'])
    expect(t.cell(2, 'Color')).toBe('Navy')
    // Ô worker vừa ghi lấy làm mốc mới: lượt sau không tính là người sửa.
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 0 })
    expect(await t.sheetAudits()).toHaveLength(1)
  })

  it('app sửa và worker ghi → lượt đối chiếu sau không coi là người sửa', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    expect((await t.patch(`/api/rows/${row!.id}`, { color: 'White' }, t.fulfill)).status).toBe(200)
    await t.sync()
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 0 })
    expect((await t.rowsOf(SINGLE))[0]!.sources.color).toBe('nguoi')
    expect((await t.link(row!.id)).readBack!.color).toBe('White')
    expect(await t.sheetAudits()).toEqual([])
  })

  it('Earning "14,2" → 14.20 nguoi; không đọc được số → chỉ nhật ký (E03-REQ-27)', async () => {
    const t = await world()
    t.edit(2, 'Earning', '14,2')
    await t.reconcile()
    const [row] = await t.rowsOf(SINGLE)
    expect(row).toMatchObject({ earning: '14.20', sources: expect.objectContaining({ earning: 'nguoi' }) })
    expect((await t.link(row!.id)).values.earning).toBe('14,2')

    t.edit(2, 'Earning', 'mười bốn')
    t.edit(2, 'Cost', '6')
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 2 })
    expect((await t.rowsOf(SINGLE))[0]).toMatchObject({ earning: '14.20', cost: '6.00' })
    expect((await t.sheetAudits()).map((a) => a.field).sort()).toEqual(['cost', 'earning', 'earning'])
    // Worker chạy lại không ghi đè chữ người gõ.
    const n = t.sheets.writes.length
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.writesSince(n)).toEqual([])
    expect(t.cell(2, 'Earning')).toBe('mười bốn')
  })

  it('bundle: Earning ô gộp → dòng 1; Cost bundle → chỉ nhật ký (E03-REQ-27)', async () => {
    const t = await world({ [BUNDLE]: [{ earning: '30', cost: '5' }, { cost: '6' }] })
    t.edit(2, 'Earning', '32,5')
    t.edit(2, 'Cost', '12')
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 2 })
    const rows = await t.rowsOf(BUNDLE)
    expect(rows.map((r) => [r.earning, r.cost])).toEqual([
      ['32.50', '5.00'],
      [null, '6.00'],
    ])
    expect((await t.sheetAudits()).map((a) => a.field).sort()).toEqual(['cost', 'earning'])
    const n = t.sheets.writes.length
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.writesSince(n)).toEqual([])
  })

  it('bundle: Earning ô gộp → dòng 1, áo khác của nhóm bỏ earning riêng (nhật ký via sheet)', async () => {
    const t = await world({ [BUNDLE]: [{ earning: '30', cost: '5' }, { earning: '2', cost: '6' }] })
    expect(t.cell(2, 'Earning')).toBe('32')
    t.edit(2, 'Earning', '40')
    await t.reconcile()
    const rows = await t.rowsOf(BUNDLE)
    expect(rows.map((r) => r.earning)).toEqual(['40.00', null])
    expect((await t.sheetAudits()).map((a) => [a.entityId, a.field])).toEqual(expect.arrayContaining([[rows[0]!.id, 'earning'], [rows[1]!.id, 'earning']]))
    expect((await t.link(rows[0]!.id)).values.earning).toBe('40')
    const n = t.sheets.writes.length
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.writesSince(n)).toEqual([])
  })

  it('Size đổi trên sheet → giá vốn tu_dong theo bảng, worker ghi Cost mới ra sheet (AD-11, E03-REQ-04)', async () => {
    const t = await world({ [SINGLE]: [{ earning: '13.6' }] })
    await t.db.insert(costs).values([
      { garmentType: 'Hoodie', size: 'L', price: '5.00' },
      { garmentType: 'Hoodie', size: 'XL', price: '7.00' },
    ])
    t.edit(2, 'Size', 'XL')
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 1 })
    expect((await t.rowsOf(SINGLE))[0]).toMatchObject({ size: 'XL', cost: '7.00', sources: expect.objectContaining({ size: 'nguoi', cost: 'tu_dong' }) })
    expect((await t.db.select().from(outboxJobs).where(eq(outboxJobs.orderId, SINGLE)))[0]!.status).toBe('pending')
    const n = t.sheets.writes.length
    await t.sync()
    expect(t.writesSince(n).map((c) => [TEAM_HEADER[c.col], c.value])).toEqual([['Cost', '7']])
    expect(t.cell(2, 'Size')).toBe('XL')
    // Ô worker vừa ghi không tính là người sửa.
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 0 })
  })

  it('dòng dời chỗ giữa hai lần tìm (người chèn dòng trong lúc đọc) → không lấy gì lượt này', async () => {
    const t = await world()
    const sheets: SheetsClient = {
      ...t.deps.sheets,
      async readColumns(...a) {
        // Người chèn một dòng của đơn khác lên trên: dòng của ta xuống 3, ô dòng 2 là của đơn khác.
        const other = [...t.grid()[1]!]
        other[TEAM_HEADER.indexOf('Color')] = 'Red'
        t.grid().splice(1, 0, other)
        for (const m of t.sheets.metadata) m.row++
        return t.deps.sheets.readColumns(...a)
      },
    }
    expect(await runReconcile({ ...t.deps, sheets }, { deadline: Date.now() + 20_000 })).toMatchObject({ rowsChecked: 0, cellsPulled: 0 })
    expect((await t.rowsOf(SINGLE))[0]!.color).toBe('Black')
    expect(await t.sheetAudits()).toEqual([])
  })

  it('Tracking khác → label đơn có tracking mới, nguồn manual; sai định dạng → chỉ nhật ký (E03-REQ-27)', async () => {
    const t = await world()
    const label = async () => (await t.db.select().from(labels).where(eq(labels.orderId, SINGLE)))[0]!
    t.edit(2, 'Tracking', T2)
    await t.reconcile()
    expect(await label()).toMatchObject({ tracking: T2, trackingSource: 'manual' })
    const [row] = await t.rowsOf(SINGLE)
    expect((await t.link(row!.id)).values.tracking).toBe(`'${T2}`)
    t.edit(2, 'Tracking', '12345')
    await t.reconcile()
    expect((await label()).tracking).toBe(T2)
    expect(await t.sheetAudits()).toHaveLength(2)
  })

  it('cột không có trong app (Team, Seller, ID Order, Trạng thái, Image MT, Sleeve) → đọc lại + nhật ký, app và worker không đổi (E03-REQ-27)', async () => {
    const t = await world()
    const [before] = await t.rowsOf(SINGLE)
    const headers = ['Team', 'Seller', 'ID Order', 'Trạng thái', 'Image MT', 'Sleeve Left', 'Sleeve Right']
    for (const h of headers) t.edit(2, h, `sửa ${h}`)
    expect(await t.reconcile()).toMatchObject({ cellsPulled: headers.length })
    const [after] = await t.rowsOf(SINGLE)
    expect(after).toEqual(before)
    expect((await t.link(before!.id)).readBack!.team).toBe('sửa Team')
    const n = t.sheets.writes.length
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.writesSince(n)).toEqual([])
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 0 })
  })

  it('đơn có việc pending (app sửa chưa ghi) → bỏ lượt này; worker ghi trước, lượt sau đối chiếu (E03-REQ-27, INV-12)', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    t.edit(2, 'Color', 'Navy')
    expect((await t.patch(`/api/rows/${row!.id}`, { note: 'gấp' }, t.fulfill)).status).toBe(200)
    expect(await t.reconcile()).toMatchObject({ rowsChecked: 0, cellsPulled: 0 })
    expect((await t.rowsOf(SINGLE))[0]!.color).toBe('Black')
    await t.sync()
    expect(t.cell(2, 'Color')).toBe('Navy')
    expect(await t.reconcile()).toMatchObject({ cellsPulled: 1 })
    expect((await t.rowsOf(SINGLE))[0]!.color).toBe('Navy')
  })

  it('dòng bị xoá trên sheet → missing_at, hiện lệch, worker không thêm lại (E03-REQ-28)', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    t.sheets.metadata = []
    t.grid().splice(1, 1)
    expect(await t.reconcile()).toMatchObject({ rowsMissing: 1, rowsChecked: 0 })
    expect((await t.link(row!.id)).missingAt).not.toBeNull()
    const view = (await json(await t.get('/api/imports', t.fulfill))).rows.find((r: { id: string }) => r.id === row!.id)
    expect(view.sync).toMatchObject({ sheetMissing: true })

    expect((await t.patch(`/api/rows/${row!.id}`, { color: 'White' }, t.fulfill)).status).toBe(200)
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.sheets.metadata).toEqual([])
    expect(t.grid()).toHaveLength(1)
  })

  it('link quá 60 ngày hoặc của sheet/tab khác → không đọc (E03-REQ-26)', async () => {
    const t = await world()
    t.edit(2, 'Color', 'Navy')
    await t.db.update(sheetRowLinks).set({ syncedAt: sql`now() - interval '61 days'` })
    expect(await t.reconcile()).toMatchObject({ rowsChecked: 0, cellsPulled: 0 })
    await t.db.update(sheetRowLinks).set({ syncedAt: sql`now()`, tab: 'Tab khác' })
    expect(await t.reconcile()).toMatchObject({ rowsChecked: 0, cellsPulled: 0 })
    expect((await t.rowsOf(SINGLE))[0]!.color).toBe('Black')
  })

  it('khoá sai → 401, không chạy; khoá đúng → chạy (E03-REQ-26)', async () => {
    const t = await world()
    const runs = (await t.db.select().from(reconcileRuns)).length
    const res = await t.app.request('/api/jobs/reconcile', { method: 'POST', headers: { authorization: 'Bearer sai' } })
    expect(res.status).toBe(401)
    expect(await t.db.select().from(reconcileRuns)).toHaveLength(runs)
    const ok = await t.app.request('/api/jobs/reconcile', { method: 'POST', headers: { authorization: `Bearer ${JOB_SECRET}` } })
    expect(ok.status).toBe(200)
    expect(await json(ok)).toMatchObject({ error: null, rowsChecked: 1 })
  })

  it('mọi token hết hạn → không đổi gì, lần chạy ghi "cần đăng nhập lại" (AD-6)', async () => {
    const t = await world()
    await t.db.update(googleTokens).set({ refreshTokenEnc: encrypt('rt-expired', t.config.tokenKey) })
    t.edit(2, 'Color', 'Navy')
    const ops = t.sheets.ops.length
    const r = await t.reconcile()
    expect(r.error).toContain('Cần đăng nhập lại')
    expect(t.sheets.ops).toHaveLength(ops)
    expect((await t.rowsOf(SINGLE))[0]!.color).toBe('Black')
    const health = await json(await t.get('/api/admin/sync-health', t.admin))
    expect(health.lastReconcile.error).toContain('Cần đăng nhập lại')
  })

  it('khối tình trạng: việc failed kèm lý do, dòng lệch, ô lấy từ sheet, lô chưa ghi sổ, lần đối chiếu; không phải admin → 403 (E03-REQ-29)', async () => {
    const t = await world()
    expect((await t.get('/api/admin/sync-health', t.fulfill)).status).toBe(403)
    t.edit(2, 'Color', 'Navy')
    await t.reconcile()
    await t.db.update(sheetRowLinks).set({ missingAt: sql`now()` })
    await t.db.update(outboxJobs).set({ status: 'failed', lastError: 'Google tạm lỗi, app sẽ thử lại.' }).where(and(eq(outboxJobs.orderId, SINGLE)))
    const res = await t.get('/api/admin/sync-health', t.admin)
    expect(res.status).toBe(200)
    const h = await json(res)
    expect(h).toMatchObject({
      failedJobs: { count: 1, reasons: [{ error: 'Google tạm lỗi, app sẽ thử lại.', count: 1 }] },
      missingRows: 1,
      pulledToday: 1,
      pulled7Days: 1,
      lastReconcile: { rowsChecked: 1, cellsPulled: 1, rowsMissing: 0, error: null },
    })
    // Link của tab khác không tính.
    await t.db.update(sheetRowLinks).set({ tab: 'Tab khác' })
    expect((await json(await t.get('/api/admin/sync-health', t.admin))).missingRows).toBe(0)
    // Lô F142 còn đơn chưa ghi sổ (chỉ một đơn có label).
    expect(h.unledgeredBatches).toEqual([{ shop: 'danielle78999', date: TODAY }])
  })
})
