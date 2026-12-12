// Worker ghi dòng ra sheet Team (story 3.3) với sheet giả: định dạng, bundle, cột theo tên, thiếu cột, không trùng, sửa sau đồng bộ.
import { readFileSync } from 'node:fs'
import { DEFAULT_GENERAL, importWindow } from '@pf/core'
import { appSettings, auditLog, fulfillmentRows, labels, orders, outboxJobs, sheetRowLinks, users } from '@pf/db'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SheetsError, type SheetsClient } from '../src/adapters/sheets.ts'
import { runSync } from '../src/jobs/sync.ts'
import { ADMIN_EMAIL, TEAM_HEADER, json, setup } from './helpers.ts'

const core = (p: string) => readFileSync(new URL(`../../../packages/core/src/${p}`, import.meta.url))
const F142 = core('orders/fixtures/orders-1.4.2.json').toString('utf8')
const SINGLE = '6b16d8d425362143e9c32c34' // buyer_142_4, size L
const OTHER = '6b16baa5cb00f344aaa1a661' // buyer_142_5, size S
const BUNDLE = '6b174fb17dc2b3c6b22163d6' // buyer_142_3, 2 áo L
const ORIGINAL = new Uint8Array(core(`label/fixtures/${SINGLE}.pdf`))
const CROPPED = new TextEncoder().encode('%PDF-1.7\n% bản cắt giả\n%%EOF\n')
const T1 = '9434650110837051554720'
const [TODAY] = importWindow(new Date()) as [string, string, string]
const YEAR = Number(TODAY.slice(0, 4))
const SHEET = DEFAULT_GENERAL.sheetId
const TAB = DEFAULT_GENERAL.tabName

/** F142 có bundle 3 áo (thêm áo thứ ba). */
const withThirdItem = () => {
  const data = JSON.parse(F142) as { orders: Record<string, unknown>[] }
  const items = data.orders.find((o) => o.orderId === BUNDLE)!.items as Record<string, unknown>[]
  items.push({ ...items[0], title: 'Áo thứ ba', size: 'L' })
  return JSON.stringify(data)
}

/** Lô shop danielle78999 (mã acc DE40); `fills`: ô điền cho từng đơn trước khi ghi sổ. */
async function world(opts: { content?: string; fills?: Record<string, Record<string, unknown>[]>; ledger?: boolean } = {}) {
  const t = await setup()
  await t.login(ADMIN_EMAIL)
  const fulfill = (await t.login('fulfill@example.com')).cookie
  const shop = 'danielle78999'
  const batch = await json(await t.post('/api/imports', { shop, date: TODAY, fileName: `x/${shop}/orders.json`, content: opts.content ?? F142 }, fulfill))
  const reimport = (content: string) => t.post('/api/imports', { shop, date: TODAY, fileName: `x/${shop}/orders.json`, content }, fulfill)

  const rowsOf = (orderId: string) => t.db.select().from(fulfillmentRows).where(eq(fulfillmentRows.orderId, orderId)).orderBy(fulfillmentRows.itemNo)
  const prepare = async (orderId: string, fills: Record<string, unknown>[]) => {
    const form = new FormData()
    for (const [k, v] of Object.entries({ shop, date: TODAY, fileName: `${orderId}.pdf`, tracking: T1, review: '' })) form.set(k, v)
    form.set('original', new Blob([ORIGINAL as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    form.set('cropped', new Blob([CROPPED as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    expect((await t.app.request('/api/labels', { method: 'POST', headers: { cookie: fulfill }, body: form })).status).toBe(200)
    const rows = await rowsOf(orderId)
    for (const [i, r] of rows.entries()) expect((await t.patch(`/api/rows/${r.id}`, { color: 'Black', garmentType: 'Hoodie', ...fills[i] }, fulfill)).status).toBe(200)
  }
  const fills = opts.fills ?? { [SINGLE]: [{ earning: '13.6', cost: '5.49' }] }
  for (const [orderId, f] of Object.entries(fills)) await prepare(orderId, f)
  const ledger = async () => json(await t.post('/api/rows/ledger', { batchIds: [batch.batchId] }, fulfill))
  if (opts.ledger !== false) expect((await ledger()).orders).toBe(Object.keys(fills).length)

  const grid = () => t.sheets.tabs[SHEET]![TAB]!
  /** Ô của dòng `row` ở cột có tiêu đề `header` (theo dòng tiêu đề hiện tại). */
  const cell = (row: number, header: string) => grid()[row - 1]?.[grid()[0]!.indexOf(header)] ?? ''
  const job = async (orderId = SINGLE) => (await t.db.select().from(outboxJobs).where(eq(outboxJobs.orderId, orderId)))[0]!
  const sync = () => runSync(t.deps, { deadline: Date.now() + 20_000 })
  const link = async (rowId: string) => (await t.db.select().from(sheetRowLinks).where(eq(sheetRowLinks.rowId, rowId)))[0]
  return { ...t, fulfill, prepare, reimport, ledger, rowsOf, grid, cell, job, sync, link }
}

describe('ghi dòng sheet Team (E03-REQ-17..25)', () => {
  it('một áo: mọi ô đúng định dạng, metadata pf_row_id, ảnh chụp, việc done chỉ sau bước sheet (E03-REQ-20, 22, 24, 10)', async () => {
    const t = await world()
    await t.db.update(orders).set({ orderDate: `${YEAR}-12-08` }).where(eq(orders.orderId, SINGLE))
    expect(await t.sync()).toEqual({ done: 1, failed: 0, pending: 0 })
    const [row] = await t.rowsOf(SINGLE)
    const label = (await t.db.select().from(labels).where(eq(labels.orderId, SINGLE)))[0]!
    const expected: Record<string, string> = {
      Month: '12',
      Date: '8/12',
      Team: DEFAULT_GENERAL.team,
      Seller: 'fulfill',
      'Tên acc': 'DE40',
      'ID Cus.': 'buyer_142_4',
      'ID Order': '=F2&"_"&SUBSTITUTE(G2;"_";"")&"_"&TEXT(C2;"DDMMYY")',
      Size: 'L',
      Color: 'Black',
      Earning: '13,6',
      Cost: '5,49',
      ROI: '',
      SL: '1',
      'Trạng thái': '',
      Loại: 'Hoodie',
      Label: label.driveLink!,
      Tracking: `'${T1}`,
    }
    for (const [h, v] of Object.entries(expected)) expect([h, t.cell(2, h)]).toEqual([h, v])
    expect(t.sheets.metadata).toEqual([{ sheetId: SHEET, tab: TAB, id: row!.id, row: 2 }])
    expect(t.sheets.merges).toEqual([])
    // INV-9: ô rỗng (Trạng thái, Image MT, Sleeve) và ROI không ghi.
    const cols = t.sheets.writes.flat().map((c) => TEAM_HEADER[c.col])
    for (const h of ['ROI', 'Trạng thái', 'Image MT', 'Sleeve Left', 'Sleeve Right', 'Design MT']) expect(cols).not.toContain(h)

    expect(await t.link(row!.id)).toMatchObject({ sheetId: SHEET, tab: TAB, sheetRow: 2, values: expect.objectContaining({ earning: '13,6', tracking: `'${T1}`, date: '8/12' }) })
    expect((await t.link(row!.id))!.values).not.toHaveProperty('status')
    expect(await t.job()).toMatchObject({ status: 'done', attempts: 0, lastError: null })
    const view = (await json(await t.get('/api/imports', t.fulfill))).rows.find((r: { id: string }) => r.id === row!.id)
    expect(view.sync).toMatchObject({ state: 'done', sheetRow: 2 })
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'fulfillment_row'), eq(auditLog.field, 'sheet_row')))).toHaveLength(1)
    // AD-14: worker chỉ dùng lệnh cho phép.
    expect(new Set(t.sheets.ops)).toEqual(new Set(['readHeader', 'findRowsByMetadata', 'readColumns', 'writeCells', 'tagAndMerge']))
  })

  it('ngày đơn năm trước → Date d/m/yyyy', async () => {
    const t = await world()
    await t.db.update(orders).set({ orderDate: `${YEAR - 1}-12-30` }).where(eq(orders.orderId, SINGLE))
    await t.sync()
    expect([t.cell(2, 'Month'), t.cell(2, 'Date')]).toEqual(['12', `30/12/${YEAR - 1}`])
  })

  it('sheet có dữ liệu tới dòng 120 → ghi từ dòng 121 (E03-REQ-22)', async () => {
    const t = await world()
    for (let r = 2; r <= 120; r++) t.grid().push(r === 120 ? ['', '', '', '', '', '', 'khach'] : ['', '', `${r}/1`])
    await t.sync()
    expect(t.cell(121, 'ID Cus.')).toBe('buyer_142_4')
    expect(t.cell(121, 'ID Order')).toBe('=F121&"_"&SUBSTITUTE(G121;"_";"")&"_"&TEXT(C121;"DDMMYY")')
    expect(t.sheets.metadata[0]!.row).toBe(121)
  })

  it('bundle 3 áo: 3 dòng liền theo item_no, tổng ở dòng 1, gộp 6 cột (E03-REQ-21, INV-8)', async () => {
    const t = await world({ content: withThirdItem(), fills: { [BUNDLE]: [{ earning: '30', cost: '5' }, { cost: '6' }, { cost: '7' }] } })
    await t.sync()
    const rows = await t.rowsOf(BUNDLE)
    expect(t.sheets.metadata.map((m) => [m.id, m.row])).toEqual(rows.map((r, i) => [r.id, 2 + i]))
    expect([2, 3, 4].map((n) => [t.cell(n, 'Earning'), t.cell(n, 'Cost'), t.cell(n, 'ID Cus.'), t.cell(n, 'Note đơn'), t.cell(n, 'Size')])).toEqual([
      ['30', '18', 'buyer_142_3', 'Bundle 1/3', 'L'],
      ['', '', '', 'Bundle 2/3', 'L'],
      ['', '', '', 'Bundle 3/3', 'L'],
    ])
    const col = (h: string) => TEAM_HEADER.indexOf(h)
    expect(t.sheets.merges).toEqual([{ sheetId: SHEET, tab: TAB, start: 2, n: 3, cols: ['ID Cus.', 'ID Order', 'Earning', 'Cost', 'Label', 'Tracking'].map(col) }])
  })

  it('chạy lại khi metadata đã có → không thêm dòng, không ghi ô nào (E03-REQ-23, INV-2)', async () => {
    const t = await world()
    await t.sync()
    const writes = t.sheets.writes.length
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.sheets.metadata).toHaveLength(1)
    expect(t.sheets.writes).toHaveLength(writes)
    expect(t.grid()).toHaveLength(2)

    // Ghi xong mà chưa kịp lưu ảnh chụp: metadata có → ghi lại tại chỗ, không thêm dòng.
    await t.db.delete(sheetRowLinks)
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.grid()).toHaveLength(2)
    expect(t.sheets.metadata).toHaveLength(1)
    expect((await t.link((await t.rowsOf(SINGLE))[0]!.id))!.sheetRow).toBe(2)
  })

  it('cột đổi chỗ (Color ↔ Size) → ghi đúng cột theo tên (E03-REQ-17, OKR-5)', async () => {
    const t = await world()
    const h = t.grid()[0]!
    const [si, ci] = [h.indexOf('Size'), h.indexOf('Color')]
    ;[h[si], h[ci]] = [h[ci]!, h[si]!]
    await t.sync()
    expect(t.grid()[1]![si]).toBe('Black')
    expect(t.grid()[1]![ci]).toBe('L')
    expect([t.cell(2, 'Size'), t.cell(2, 'Color')]).toEqual(['L', 'Black'])
  })

  it('công thức ID Order theo chữ cột thật khi Tên acc, ID Cus., Date dời chỗ', async () => {
    const t = await world()
    t.grid()[0] = ['Ghi chú riêng', ...TEAM_HEADER]
    await t.sync()
    expect(t.cell(2, 'ID Order')).toBe('=G2&"_"&SUBSTITUTE(H2;"_";"")&"_"&TEXT(D2;"DDMMYY")')
  })

  it('thiếu cột Tracking → không ghi ô nào, việc pending không tăng attempts, hẹn 15 phút, lỗi nêu tên cột (E03-REQ-18, INV-4)', async () => {
    const t = await world()
    t.grid()[0] = TEAM_HEADER.filter((x) => x !== 'Tracking')
    expect(await t.sync()).toEqual({ done: 0, failed: 0, pending: 0 })
    expect(t.sheets.writes).toEqual([])
    expect(t.sheets.metadata).toEqual([])
    const job = await t.job()
    expect(job).toMatchObject({ status: 'pending', attempts: 0, lastErrorCode: 'missing_columns', lastError: 'Sheet Team thiếu cột: Tracking' })
    const wait = job.nextAttemptAt.getTime() - Date.now()
    expect(wait).toBeGreaterThan(14 * 60_000)
    expect(wait).toBeLessThan(16 * 60_000)
    const view = (await json(await t.get('/api/imports', t.fulfill))).rows.find((r: { orderId: string }) => r.orderId === SINGLE)
    expect(view.sync).toMatchObject({ state: 'pending', error: 'Sheet Team thiếu cột: Tracking', sheetRow: null })
    // Label đã lên Drive vẫn giữ: lần sau không tải lại.
    expect((await t.db.select().from(labels).where(eq(labels.orderId, SINGLE)))[0]!.driveFileId).not.toBeNull()
  })

  it('ROI không bắt buộc và không ghi; cột lạ ngoài ánh xạ không đụng tới (E03-REQ-19, INV-9)', async () => {
    const t = await world()
    t.grid()[0] = [...TEAM_HEADER.filter((x) => x !== 'ROI'), 'Cột riêng']
    expect(await t.sync()).toMatchObject({ done: 1 })
    const extra = t.grid()[0]!.indexOf('Cột riêng')
    expect(t.sheets.writes.flat().some((c) => c.col === extra)).toBe(false)
  })

  it('PATCH màu dòng đã lên sheet → nhật ký, việc pending, lần sau chỉ ghi ô Color (E03-REQ-25)', async () => {
    const t = await world()
    await t.sync()
    const [row] = await t.rowsOf(SINGLE)
    const writes = t.sheets.writes.length
    const res = await t.patch(`/api/rows/${row!.id}`, { color: 'White' }, t.fulfill)
    expect(res.status).toBe(200)
    expect((await t.rowsOf(SINGLE))[0]).toMatchObject({ color: 'White', status: 'ledgered' })
    const audits = await t.db.select().from(auditLog).where(and(eq(auditLog.entityId, row!.id), eq(auditLog.field, 'color')))
    expect(audits.at(-1)).toMatchObject({ oldValue: 'Black', newValue: 'White' })
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 0 })
    expect((await t.job()).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now())

    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.sheets.writes.slice(writes)).toEqual([[{ row: 2, col: TEAM_HEADER.indexOf('Color'), value: 'White' }]])
    expect(t.cell(2, 'Color')).toBe('White')
    expect((await t.link(row!.id))!.values.color).toBe('White')
  })

  it('áo nạp thêm sau ghi sổ → ghi sổ được, việc mở lại, thành dòng sheet mới không gộp với dòng cũ (Note 3.1)', async () => {
    const t = await world({ fills: { [BUNDLE]: [{ earning: '30', cost: '5' }, { cost: '6' }] } })
    await t.sync()
    expect(t.sheets.merges).toHaveLength(1)
    expect((await t.reimport(withThirdItem())).status).toBe(200)
    const third = (await t.rowsOf(BUNDLE))[2]!
    expect((await t.patch(`/api/rows/${third.id}`, { color: 'Navy', garmentType: 'Hoodie', cost: '7' }, t.fulfill)).status).toBe(200)
    const res = await t.ledger()
    expect(res).toMatchObject({ ledgered: 1, orders: 1 })
    expect(res.held.map((h: { orderId: string }) => h.orderId)).not.toContain(BUNDLE)
    expect(await t.job(BUNDLE)).toMatchObject({ status: 'pending', attempts: 0 })

    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.sheets.metadata.find((m) => m.id === third.id)!.row).toBe(4)
    expect([t.cell(4, 'ID Cus.'), t.cell(4, 'Color'), t.cell(4, 'Cost'), t.cell(4, 'Earning'), t.cell(4, 'Note đơn')]).toEqual(['buyer_142_3', 'Navy', '7', '', 'Bundle 3/3'])
    // Dòng cũ giữ tổng cũ, không gộp thêm.
    expect([t.cell(2, 'Cost'), t.cell(2, 'Earning')]).toEqual(['11', '30'])
    expect(t.sheets.merges).toHaveLength(1)
    expect(t.sheets.metadata).toHaveLength(3)
  })

  it('lỗi sheet sau khi Drive xong → việc chưa done, thử lại theo nextAttempt; lần sau không tải lại Drive (E03-REQ-10)', async () => {
    const t = await world()
    t.sheets.failNext = 'unavailable'
    expect(await t.sync()).toEqual({ done: 0, failed: 0, pending: 0 })
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'unavailable' })
    expect(t.drive.state.uploads).toBe(2)
    await t.db.update(outboxJobs).set({ nextAttemptAt: sql`now()` })
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.drive.state.uploads).toBe(2)

    // Sheet không có quyền / không có tab → lời báo riêng.
    const u = await world()
    u.sheets.failNext = 'no_access'
    await u.sync()
    expect(await u.job()).toMatchObject({ lastErrorCode: 'sheet_no_access', attempts: 1 })
    delete u.sheets.tabs[SHEET]![TAB]
    await u.db.update(outboxJobs).set({ nextAttemptAt: sql`now()` })
    await u.sync()
    expect(await u.job()).toMatchObject({ lastErrorCode: 'sheet_not_found', attempts: 2 })
  })

  it('hai worker song song, hai đơn → hai dòng khác nhau, không ghi chồng', async () => {
    const t = await world({ fills: { [SINGLE]: [{ earning: '20' }], [OTHER]: [{ earning: '38.4' }] } })
    const deadline = Date.now() + 20_000
    const [a, b] = await Promise.all([runSync(t.deps, { deadline }), runSync(t.deps, { deadline })])
    expect(a.done + b.done).toBe(2)
    expect(t.sheets.metadata.map((m) => m.row).sort()).toEqual([2, 3])
    expect([t.cell(2, 'ID Cus.'), t.cell(3, 'ID Cus.')].sort()).toEqual(['buyer_142_4', 'buyer_142_5'])
  })

  it('khoá thêm dòng của worker đã chết (quá hạn) → worker khác lấy được, xong thì thả khoá', async () => {
    const t = await world()
    await t.db.execute(sql`insert into sync_leases (name, holder, until) values ('sheet-append', 'dead', now() - interval '1 second')`)
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(await t.db.execute(sql`select * from sync_leases`).then((r) => (r as unknown as { rows: unknown[] }).rows)).toEqual([])
  })

  it('Seller là tên người ghi sổ (đổi tên hiển thị thì lần ghi sau đổi ô Seller)', async () => {
    const t = await world()
    await t.sync()
    expect(t.cell(2, 'Seller')).toBe('fulfill')
    await t.db.update(users).set({ displayName: 'Lan' }).where(eq(users.email, 'fulfill@example.com'))
    await t.db.update(outboxJobs).set({ status: 'pending', nextAttemptAt: sql`now()` })
    await t.sync()
    expect(t.cell(2, 'Seller')).toBe('Lan')
    expect(t.sheets.writes.at(-1)).toEqual([{ row: 2, col: TEAM_HEADER.indexOf('Seller'), value: 'Lan' }])
  })

  it('việc mở lại trong lúc worker A giữ khoá thêm dòng → worker B tìm lại metadata sau khi có khoá, không thêm dòng lần hai (INV-2)', async () => {
    const t = await world()
    const finds = () => t.sheets.ops.filter((o) => o === 'findRowsByMetadata').length
    let b: Promise<unknown> | undefined
    const sheets: SheetsClient = {
      ...t.deps.sheets,
      async readColumns(...a) {
        if (!b) {
          // A đang giữ khoá, chưa gắn metadata: việc mở lại, B nhận việc và tìm metadata (chưa thấy).
          await t.db.update(outboxJobs).set({ status: 'pending', lockedUntil: null, nextAttemptAt: sql`now()` })
          const before = finds()
          b = runSync(t.deps, { deadline: Date.now() + 20_000 })
          for (let i = 0; i < 200 && finds() === before; i++) await new Promise((r) => setTimeout(r, 5))
          expect(finds()).toBeGreaterThan(before)
        }
        return t.deps.sheets.readColumns(...a)
      },
    }
    await runSync({ ...t.deps, sheets }, { deadline: Date.now() + 20_000 })
    await b
    expect(t.sheets.metadata).toHaveLength(1)
    expect(t.grid()).toHaveLength(2)
    expect(await t.job()).toMatchObject({ status: 'done' })
  })

  it('gộp ô lỗi một lần → lần sau ghi tiếp tại dòng đã gắn metadata, gộp lại, không thêm dòng', async () => {
    const t = await world({ fills: { [BUNDLE]: [{ earning: '30', cost: '5' }, { cost: '6' }] } })
    let failed = false
    const sheets: SheetsClient = {
      ...t.deps.sheets,
      async tagAndMerge(token, sheetId, tab, req, signal) {
        if (req.merges.length > 0 && !failed) {
          failed = true
          throw new SheetsError('unavailable')
        }
        return t.deps.sheets.tagAndMerge(token, sheetId, tab, req, signal)
      },
    }
    expect(await runSync({ ...t.deps, sheets }, { deadline: Date.now() + 20_000 })).toMatchObject({ done: 0 })
    expect(await t.job(BUNDLE)).toMatchObject({ status: 'pending', attempts: 1 })
    expect(await t.db.select().from(sheetRowLinks)).toEqual([])
    await t.db.update(outboxJobs).set({ nextAttemptAt: sql`now()` })
    expect(await runSync({ ...t.deps, sheets }, { deadline: Date.now() + 20_000 })).toMatchObject({ done: 1 })
    expect(t.sheets.metadata.map((m) => m.row)).toEqual([2, 3])
    expect(t.grid()).toHaveLength(3)
    expect(t.sheets.merges).toEqual([expect.objectContaining({ start: 2, n: 2 })])
    expect([t.cell(2, 'Earning'), t.cell(2, 'Cost'), t.cell(2, 'ID Cus.')]).toEqual(['30', '11', 'buyer_142_3'])
  })

  it('bundle mất một dòng trên sheet (người xoá) → không thêm lại dòng đó, ô dòng đầu tính từ cả nhóm', async () => {
    const t = await world({ content: withThirdItem(), fills: { [BUNDLE]: [{ earning: '30', cost: '5' }, { cost: '6' }, { cost: '7' }] } })
    await t.sync()
    const rows = await t.rowsOf(BUNDLE)
    t.sheets.metadata = t.sheets.metadata.filter((m) => m.id !== rows[1]!.id)
    const writes = t.sheets.writes.length
    expect((await t.patch(`/api/rows/${rows[0]!.id}`, { color: 'White' }, t.fulfill)).status).toBe(200)
    expect(await t.sync()).toMatchObject({ done: 1 })
    expect(t.sheets.metadata).toHaveLength(2)
    expect(t.grid()).toHaveLength(4)
    expect(t.sheets.writes.slice(writes)).toEqual([[{ row: 2, col: TEAM_HEADER.indexOf('Color'), value: 'White' }]])
    expect([t.cell(2, 'Earning'), t.cell(2, 'Cost')]).toEqual(['30', '18'])
  })

  it('shop chưa có mã acc → lỗi settings nêu tên shop, không tăng attempts, hẹn 15 phút', async () => {
    const t = await world()
    await t.db.insert(appSettings).values({ key: 'general', value: { ...DEFAULT_GENERAL, shops: DEFAULT_GENERAL.shops.filter((x) => x.code !== 'DE40') } })
    await t.sync()
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 0, lastErrorCode: 'settings', lastError: 'Shop danielle78999 chưa có mã acc trong Cài đặt.' })
    expect(t.sheets.writes).toEqual([])
  })

  it('khoá thêm dòng đang bị giữ, hết giờ → trả việc, không tính một lần thử, dừng chờ ngay', async () => {
    const t = await world()
    // Label đã lên Drive: lần chạy tới bước sheet ngay.
    await t.db.update(labels).set({ driveFileId: 'f', driveLink: 'https://drive.test/f' })
    await t.db.execute(sql`insert into sync_leases (name, holder, until) values ('sheet-append', 'other', now() + interval '1 minute')`)
    const started = Date.now()
    expect(await runSync(t.deps, { deadline: started + 5_000, graceMs: -4_000 })).toMatchObject({ done: 0, failed: 0 })
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 0, lockedUntil: null, lastErrorCode: null })
    expect(t.sheets.metadata).toEqual([])
  })

  it('dòng đã ghi sổ: xoá màu, size, loại áo, earning dòng 1 → 400 nêu tên ô, không đổi gì', async () => {
    const t = await world()
    const [row] = await t.rowsOf(SINGLE)
    for (const body of [{ color: '' }, { size: '' }, { garmentType: ' ' }, { earning: null }]) {
      const res = await t.patch(`/api/rows/${row!.id}`, body, t.fulfill)
      expect(res.status).toBe(400)
      expect((await json(res)).error.code).toBe('INVALID_INPUT')
    }
    expect((await json(await t.patch(`/api/rows/${row!.id}`, { color: '' }, t.fulfill))).error.message).toContain('Màu')
    expect((await t.rowsOf(SINGLE))[0]).toMatchObject({ color: 'Black', size: 'L', garmentType: 'Hoodie', earning: '13.60' })
  })
})
