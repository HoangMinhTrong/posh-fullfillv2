import { readFileSync } from 'node:fs'
import { DEFAULT_GENERAL, OUTBOX_SYNC, dayFolder, driveFileName, importWindow } from '@pf/core'
import { auditLog, googleTokens, labels, orders, outboxJobs, users } from '@pf/db'
import { and, eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DriveError, driveQuote, googleDrive } from '../src/adapters/drive.ts'
import { configFromEnv } from '../src/env.ts'
import { runSync } from '../src/jobs/sync.ts'
import { ADMIN_EMAIL, JOB_SECRET, json, setup } from './helpers.ts'

// orders.json thật 1.4.2 (buyer đã ẩn), shop trudismith965 (mã acc mặc định HT22).
const core = (p: string) => readFileSync(new URL(`../../../packages/core/src/${p}`, import.meta.url))
const F142 = core('orders/fixtures/orders-1.4.2.json').toString('utf8')
const SINGLE = '6b16d8d425362143e9c32c34'
const OTHER = '6b16baa5cb00f344aaa1a661'
const ORIGINAL = new Uint8Array(core(`label/fixtures/${SINGLE}.pdf`))
const CROPPED = new TextEncoder().encode('%PDF-1.7\n% bản cắt giả\n%%EOF\n')
const T1 = '9434650110837051554720'
const ROOT = DEFAULT_GENERAL.labelFolderId
const [TODAY] = importWindow(new Date()) as [string, string, string]
const DAY = dayFolder(TODAY)
const SHOP = 'trudismith965'

/** Một lô có đơn `SINGLE` (và `OTHER` nếu cần) đã ghi sổ bởi người làm fulfill có refresh token `refreshToken`. */
async function ledgered(opts: { refreshToken?: string; orderIds?: string[] } = {}) {
  const t = await setup()
  await t.login(ADMIN_EMAIL)
  const fulfill = await t.login('fulfill@example.com', opts.refreshToken)
  const designer = await t.login('designer@example.com')
  await t.db.update(users).set({ role: 'designer' }).where(eq(users.email, 'designer@example.com'))
  const fulfillId = (await json(await t.get('/api/me', fulfill.cookie))).user.id as string
  const folder = TODAY.split('-').reverse().join('-')
  const imported = await json(await t.post('/api/imports', { shop: SHOP, date: TODAY, fileName: `${folder}/${SHOP}/orders.json`, content: F142 }, fulfill.cookie))

  const orderIds = opts.orderIds ?? [SINGLE]
  for (const orderId of orderIds) {
    const form = new FormData()
    for (const [k, v] of Object.entries({ shop: SHOP, date: TODAY, fileName: `${orderId}.pdf`, tracking: T1, review: '' })) form.set(k, v)
    form.set('original', new Blob([ORIGINAL as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    form.set('cropped', new Blob([CROPPED as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    expect((await t.app.request('/api/labels', { method: 'POST', headers: { cookie: fulfill.cookie }, body: form })).status).toBe(200)
    const rows = (await json(await t.get('/api/imports', fulfill.cookie))).rows.filter((r: { orderId: string }) => r.orderId === orderId)
    for (const r of rows) expect((await t.patch(`/api/rows/${r.id}`, { color: 'Black', garmentType: 'Hoodie' }, fulfill.cookie)).status).toBe(200)
  }
  const res = await json(await t.post('/api/rows/ledger', { batchIds: [imported.batchId] }, fulfill.cookie))
  expect(res.orders).toBe(orderIds.length)

  const job = async (orderId = SINGLE) => (await t.db.select().from(outboxJobs).where(eq(outboxJobs.orderId, orderId)))[0]!
  const label = async (orderId = SINGLE) => (await t.db.select().from(labels).where(eq(labels.orderId, orderId)))[0]!
  const buyer = async (orderId = SINGLE) => (await t.db.select().from(orders).where(eq(orders.orderId, orderId)))[0]!.buyer
  const sync = (cookie = fulfill.cookie) => t.post('/api/rows/sync', {}, cookie)
  const rowSync = async (orderId = SINGLE) =>
    (await json(await t.get('/api/imports', fulfill.cookie))).rows.find((r: { orderId: string }) => r.orderId === orderId).sync
  /** Đưa việc đến hạn ngay (giả lập thời gian trôi). */
  const dueNow = () => t.db.update(outboxJobs).set({ nextAttemptAt: sql`now()` })
  return { ...t, fulfill: fulfill.cookie, designer: designer.cookie, fulfillId, job, label, buyer, sync, rowSync, dueNow }
}

describe('worker đồng bộ label lên Drive (E03-REQ-10..16, INV-6, INV-11)', () => {
  it('tải lần đầu: bản cắt vào dd/mm/yyyy, bản gốc vào goc/, label lưu id + link, việc done, 1 dòng nhật ký', async () => {
    const t = await ledgered()
    const res = await t.sync()
    expect(res.status).toBe(200)
    expect(await json(res)).toEqual({ done: 1, failed: 0, pending: 0 })

    const name = driveFileName(await t.buyer(), T1)
    expect(name).toBe(`${await t.buyer()}_${T1}.pdf`)
    const day = t.drive.at(ROOT, DAY)
    const cropped = day.find((i) => i.name === name && !i.folder)!
    expect(Buffer.from(cropped.bytes!).toString()).toBe(Buffer.from(CROPPED).toString())
    const original = t.drive.at(ROOT, DAY, 'goc').find((i) => i.name === name)!
    expect(original.bytes).toEqual(ORIGINAL)
    // Token của người ghi sổ (AD-6).
    expect([...t.drive.state.tokens]).toEqual([expect.stringMatching(/^at-rt-fulfill@example\.com/)])

    const label = await t.label()
    expect(label).toMatchObject({ driveFileId: cropped.id, driveLink: `https://drive.test/${cropped.id}`, driveOriginalId: original.id })
    // Không xoá byte PDF trong Postgres.
    expect(label.cropped.length).toBeGreaterThan(0)
    expect(await t.job()).toMatchObject({ status: 'done', attempts: 0, lockedUntil: null, lastError: null })
    const audits = await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'label'), eq(auditLog.field, 'drive')))
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ actorId: t.fulfillId, entityId: label.id })

    expect(await t.rowSync()).toEqual({ state: 'done', error: null, driveLink: label.driveLink, sheetRow: 2, sheetMissing: false, ledgeredBy: 'fulfill' })
    // Chạy lại không thêm file.
    expect(await json(await t.sync())).toEqual({ done: 0, failed: 0, pending: 0 })
    expect(t.drive.state.uploads).toBe(2)
  })

  it('thư mục ngày đã có → dùng lại, không tạo thư mục thứ hai; 2 đơn cùng ngày chung một thư mục', async () => {
    const t = await ledgered({ orderIds: [SINGLE, OTHER] })
    const existing = await t.drive.client.ensureFolder('at-x', ROOT, DAY)
    expect(await json(await t.sync())).toMatchObject({ done: 2 })
    const days = t.drive.state.items.filter((i) => i.parent === ROOT && i.name === DAY)
    expect(days.map((d) => d.id)).toEqual([existing])
    expect(t.drive.state.items.filter((i) => i.parent === existing && i.name === 'goc')).toHaveLength(1)
    expect(t.drive.at(ROOT, DAY).filter((i) => !i.folder)).toHaveLength(2)
    expect(t.drive.at(ROOT, DAY, 'goc')).toHaveLength(2)
  })

  it('label đã có drive_file_id → không gọi tải lên, việc done', async () => {
    const t = await ledgered()
    await t.db.update(labels).set({ driveFileId: 'old', driveLink: 'https://drive.test/old' }).where(eq(labels.orderId, SINGLE))
    expect(await json(await t.sync())).toMatchObject({ done: 1 })
    expect(t.drive.state.uploads).toBe(0)
    expect((await t.job()).status).toBe('done')
  })

  it('file cùng tên đã có (tải xong mà chưa kịp lưu) → dùng lại, không tải lần hai', async () => {
    const t = await ledgered()
    const day = await t.drive.client.ensureFolder('at-x', ROOT, DAY)
    const prev = await t.drive.client.uploadPdf('at-x', day, driveFileName(await t.buyer(), T1), CROPPED)
    t.drive.state.uploads = 0
    expect(await json(await t.sync())).toMatchObject({ done: 1 })
    expect(t.drive.state.uploads).toBe(1) // chỉ bản gốc
    expect((await t.label()).driveFileId).toBe(prev.id)
  })

  it('hai worker song song, 1 việc → xử lý đúng 1 lần', async () => {
    const t = await ledgered()
    const deadline = Date.now() + 10_000
    const [a, b] = await Promise.all([runSync(t.deps, { deadline }), runSync(t.deps, { deadline })])
    expect(a.done + b.done).toBe(1)
    expect(t.drive.state.uploads).toBe(2)
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'label'), eq(auditLog.field, 'drive')))).toHaveLength(1)
  })

  it('/api/jobs/sync: thiếu hoặc sai Bearer → 401, không xử lý gì; đúng khoá → chạy mọi việc', async () => {
    const t = await ledgered()
    const call = (authorization?: string) => t.app.request('/api/jobs/sync', { method: 'POST', headers: authorization ? { authorization } : {} })
    expect((await call()).status).toBe(401)
    expect((await call('Bearer sai')).status).toBe(401)
    expect((await call(JOB_SECRET)).status).toBe(401)
    expect(t.drive.state.uploads).toBe(0)
    expect((await t.job()).status).toBe('pending')
    const ok = await call(`Bearer ${JOB_SECRET}`)
    expect(ok.status).toBe(200)
    expect(await json(ok)).toEqual({ done: 1, failed: 0, pending: 0 })
  })

  it('/api/rows/sync: chỉ việc của người gọi; designer 403, chưa đăng nhập 401', async () => {
    const t = await ledgered()
    expect((await t.sync(t.designer)).status).toBe(403)
    expect((await t.sync('')).status).toBe(401)
    const admin = await t.login(ADMIN_EMAIL)
    expect(await json(await t.sync(admin.cookie))).toEqual({ done: 0, failed: 0, pending: 0 })
    expect((await t.job()).status).toBe('pending')
  })

  it('token hết hạn (invalid_grant) → pending, relogin, không tăng attempts, hẹn 15 phút; đăng nhập lại → đến hạn ngay', async () => {
    const t = await ledgered({ refreshToken: 'rt-expired' })
    expect(await json(await t.sync())).toEqual({ done: 0, failed: 0, pending: 0 })
    const job = await t.job()
    expect(job).toMatchObject({ status: 'pending', attempts: 0, lastErrorCode: 'relogin', lockedUntil: null })
    const wait = job.nextAttemptAt.getTime() - Date.now()
    expect(wait).toBeGreaterThan(14 * 60_000)
    expect(wait).toBeLessThan(16 * 60_000)
    expect(await t.rowSync()).toMatchObject({ state: 'relogin', ledgeredBy: 'fulfill', driveLink: null })
    expect(t.drive.state.uploads).toBe(0)

    // E03-REQ-12: người đó đăng nhập lại.
    await t.login('fulfill@example.com', 'rt-fresh')
    expect((await t.job()).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now())
    expect(await json(await t.sync())).toMatchObject({ done: 1 })
    expect(await t.rowSync()).toMatchObject({ state: 'done', error: null })
  })

  it('người ghi sổ chưa có token → relogin', async () => {
    const t = await ledgered()
    await t.db.delete(googleTokens).where(eq(googleTokens.userId, t.fulfillId))
    await t.sync()
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 0, lastErrorCode: 'relogin' })
  })

  it('Google lỗi tạm → attempts + 1, lỗi tiếng Việt, hẹn 2 phút; tới lần 8 → failed', async () => {
    const t = await ledgered()
    t.drive.state.failNext = 'unavailable'
    expect(await json(await t.sync())).toEqual({ done: 0, failed: 0, pending: 0 })
    const job = await t.job()
    expect(job).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'unavailable', lastError: 'Google tạm lỗi, app sẽ thử lại.' })
    const wait = job.nextAttemptAt.getTime() - Date.now()
    expect(wait).toBeGreaterThan(60_000)
    expect(wait).toBeLessThan(3 * 60_000)
    expect(await t.rowSync()).toMatchObject({ state: 'pending', error: 'Google tạm lỗi, app sẽ thử lại.' })

    await t.db.update(outboxJobs).set({ attempts: 7, nextAttemptAt: sql`now()` })
    t.drive.state.failNext = 'no_access'
    expect(await json(await t.sync())).toEqual({ done: 0, failed: 1, pending: 0 })
    expect(await t.job()).toMatchObject({ status: 'failed', attempts: 8, lastErrorCode: 'no_access' })
    expect((await t.rowSync()).state).toBe('failed')
    // Không bao giờ xoá việc (AD-7).
    expect(await t.db.select().from(outboxJobs).where(eq(outboxJobs.kind, OUTBOX_SYNC))).toHaveLength(1)
  })

  it('thư mục gốc không có (404) → not_found, thử lại sau; sửa xong thì chạy được', async () => {
    const t = await ledgered()
    t.drive.state.items = []
    await t.sync()
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'not_found' })
    t.drive.state.items = [{ id: ROOT, parent: null, name: ROOT, folder: true }]
    await t.dueNow()
    expect(await json(await t.sync())).toMatchObject({ done: 1 })
    expect(await t.job()).toMatchObject({ status: 'done', lastErrorCode: null })
  })

  it('hết giờ giữa nhóm việc đã nhận → việc chưa làm được trả lại (locked_until null), vẫn pending', async () => {
    const t = await ledgered({ orderIds: [SINGLE, OTHER] })
    const deadline = Date.now() + 10_000
    const upload = t.drive.client.uploadPdf
    // Việc đầu tải xong 2 file thì "hết giờ".
    const now = vi.spyOn(Date, 'now')
    const drive = { ...t.drive.client, uploadPdf: async (...a: Parameters<typeof upload>) => { const f = await upload(...a); if (t.drive.state.uploads === 2) now.mockReturnValue(deadline + 1); return f } }
    try {
      expect(await runSync({ ...t.deps, drive }, { deadline })).toEqual({ done: 1, failed: 0, pending: 1 })
    } finally {
      now.mockRestore()
    }
    const jobs = await t.db.select().from(outboxJobs)
    expect(jobs.map((j) => j.status).sort()).toEqual(['done', 'pending'])
    expect(jobs.find((j) => j.status === 'pending')).toMatchObject({ lockedUntil: null, attempts: 0, lastErrorCode: null })
  })

  it('Drive treo → việc bị huỷ sau deadline + grace, tính là unavailable (attempts + 1)', async () => {
    const t = await ledgered()
    t.drive.state.hang = true
    const started = Date.now()
    expect(await runSync(t.deps, { deadline: started + 5_000, graceMs: -4_900 })).toEqual({ done: 0, failed: 0, pending: 0 })
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'unavailable', lockedUntil: null })
  })

  it('khoá đã bị worker khác nhận lại → không ghi đè kết quả', async () => {
    const t = await ledgered()
    const upload = t.drive.client.uploadPdf
    // Trong lúc tải, việc bị nhận lại (khoá khác).
    const drive = { ...t.drive.client, uploadPdf: async (...a: Parameters<typeof upload>) => { await t.db.update(outboxJobs).set({ lockedUntil: sql`now() + interval '5 minutes'` }); return upload(...a) } }
    expect(await runSync({ ...t.deps, drive }, { deadline: Date.now() + 10_000 })).toEqual({ done: 0, failed: 0, pending: 0 })
    expect((await t.job()).status).toBe('pending')
    expect((await t.label()).driveFileId).toBeNull()
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'label'), eq(auditLog.field, 'drive')))).toHaveLength(0)
  })

  it('label sửa sau khi đã lên Drive (PDF mới, tracking tay) → bỏ file cũ, mở lại việc, tải bản mới', async () => {
    const t = await ledgered()
    await t.sync()
    const first = await t.label()
    expect(first.driveFileId).not.toBeNull()

    // Gửi lại label với PDF khác (cùng tên file, cùng tracking → cùng tên trên Drive).
    const form = new FormData()
    for (const [k, v] of Object.entries({ shop: SHOP, date: TODAY, fileName: `${SINGLE}.pdf`, tracking: T1, review: '' })) form.set(k, v)
    form.set('original', new Blob([ORIGINAL as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'original.pdf')
    form.set('cropped', new Blob([CROPPED as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    await t.db.update(labels).set({ fileHash: 'old' }).where(eq(labels.id, first.id))
    const recropped = new TextEncoder().encode('%PDF-1.7\n% bản cắt mới\n%%EOF\n')
    form.set('cropped', new Blob([recropped as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), 'cropped.pdf')
    expect((await t.app.request('/api/labels', { method: 'POST', headers: { cookie: t.fulfill }, body: form })).status).toBe(200)
    expect(await t.label()).toMatchObject({ driveFileId: null, driveLink: null, driveOriginalId: null })
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 0, lockedUntil: null })
    expect((await t.rowSync()).state).toBe('pending')

    expect(await json(await t.sync())).toMatchObject({ done: 1 })
    const second = await t.label()
    expect(second.driveFileId).not.toBe(first.driveFileId) // nội dung khác → tải bản mới
    expect(second.driveOriginalId).toBe(first.driveOriginalId) // bản gốc không đổi → dùng lại
    expect(Buffer.from(t.drive.state.items.find((i) => i.id === second.driveFileId)!.bytes!).toString()).toContain('bản cắt mới')

    // Nhập tracking tay khác → tên file trên Drive đổi.
    const T2 = '9434650110837051554737'
    expect((await t.patch(`/api/labels/${first.id}`, { tracking: T2 }, t.fulfill)).status).toBe(200)
    expect(await t.label()).toMatchObject({ driveFileId: null })
    expect((await t.job()).status).toBe('pending')
    await t.sync()
    const third = await t.label()
    expect(t.drive.state.items.find((i) => i.id === third.driveFileId)!.name).toBe(driveFileName(await t.buyer(), T2))
  })

  it('đơn không còn label → label_missing, lời báo riêng', async () => {
    const t = await ledgered()
    await t.db.update(labels).set({ orderId: null })
    await t.sync()
    expect(await t.job()).toMatchObject({ status: 'pending', attempts: 1, lastErrorCode: 'label_missing', lastError: 'Đơn không còn label trong app.' })
  })

  it('hết giờ (deadline đã qua) → không nhận việc nào', async () => {
    const t = await ledgered()
    expect(await runSync(t.deps, { deadline: Date.now() - 1 })).toEqual({ done: 0, failed: 0, pending: 1 })
    expect((await t.job()).lockedUntil).toBeNull()
  })
})

describe('PF_JOB_SECRET', () => {
  it('thiếu → API không khởi động', () => {
    const env = { APP_URL: 'https://pf.test', PF_SESSION_SECRET: 's', PF_TOKEN_KEY: 'k' }
    expect(() => configFromEnv(env)).toThrow('PF_JOB_SECRET')
    expect(configFromEnv({ ...env, PF_JOB_SECRET: 'j' }).jobSecret).toBe('j')
  })
})

describe('adapter Drive', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("escape ' và \\ trong truy vấn q", () => {
    expect(driveQuote("O'Brien\\x")).toBe("'O\\'Brien\\\\x'")
  })

  it('ensureFolder: chưa có thì tạo, truy vấn có tên đã escape; lỗi HTTP → reason', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    // Sau khi tạo, liệt kê lại: worker khác đã tạo trước → dùng thư mục cũ nhất.
    const replies = [new Response(JSON.stringify({ files: [] })), new Response(JSON.stringify({ id: 'new' })), new Response(JSON.stringify({ files: [{ id: 'older' }, { id: 'new' }] }))]
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (calls.push({ url, init }), replies.shift()!)))
    expect(await googleDrive().ensureFolder('tok', 'root', "08/12/2026'")).toBe('older')
    expect(new URL(calls[0]!.url).searchParams.get('q')).toBe("'root' in parents and name = '08/12/2026\\'' and mimeType = 'application/vnd.google-apps.folder' and trashed = false")
    expect(calls[1]!.init?.method).toBe('POST')
    expect((calls[1]!.init?.headers as Record<string, string>).authorization).toBe('Bearer tok')

    for (const [status, reason, body] of [[401, 'relogin', ''], [403, 'no_access', ''], [403, 'unavailable', 'rateLimitExceeded'], [404, 'not_found', ''], [429, 'unavailable', ''], [500, 'unavailable', '']] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
      await expect(googleDrive().findFile('tok', 'root', 'a.pdf', 'm')).rejects.toMatchObject({ reason })
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network') }))
    await expect(googleDrive().findFile('tok', 'root', 'a.pdf', 'm')).rejects.toBeInstanceOf(DriveError)
  })

  it('findFile: chỉ trả file cùng nội dung (md5); huỷ bằng signal → unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ files: [{ id: 'old', md5Checksum: 'aaa' }, { id: 'same', md5Checksum: 'bbb', webViewLink: 'https://drive/same' }] }))))
    expect(await googleDrive().findFile('tok', 'root', 'a.pdf', 'bbb')).toEqual({ id: 'same', link: 'https://drive/same' })
    expect(await googleDrive().findFile('tok', 'root', 'a.pdf', 'ccc')).toBeNull()
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))))
    await expect(googleDrive().findFile('tok', 'root', 'a.pdf', 'bbb', AbortSignal.timeout(20))).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('uploadPdf: multipart có metadata + byte PDF, trả id + link', async () => {
    let sent: Buffer | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => ((sent = init!.body as Buffer), new Response(JSON.stringify({ id: 'f1', webViewLink: 'https://drive/f1' })))))
    expect(await googleDrive().uploadPdf('tok', 'day', 'a.pdf', CROPPED)).toEqual({ id: 'f1', link: 'https://drive/f1' })
    const text = sent!.toString()
    expect(text).toContain('"name":"a.pdf","parents":["day"]')
    expect(text).toContain('% bản cắt giả')
  })
})
