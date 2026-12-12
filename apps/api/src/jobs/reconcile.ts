// Đối chiếu sheet Team với sổ (story 3.4, AD-9, INV-12): chỉ đọc sheet, không ghi gì lên sheet.
// Mỗi 5 phút: đọc lại các dòng đã ghi trong 60 ngày của sheet + tab đang cài đặt, so ô với giá trị đọc lại lần trước.
// Ô người sửa → app lấy giá trị sheet (nguồn `nguoi`), cập nhật ảnh chụp để worker không ghi đè, nhật ký `via: 'sheet'` (INV-6).
// Dòng mất metadata → `missing_at` (không thêm lại). Dùng token còn hạn mới nhất của bất kỳ ai (AD-6).
import {
  OUTBOX_SYNC,
  SYNC_ERROR_TEXT,
  WRITE_FIELDS,
  applyEdit,
  buildOrderCells,
  completeColumnMap,
  completeGeneral,
  diffReadBack,
  resolveColumns,
  sheetToApp,
  stableJson,
  type EditableField,
  type GeneralSettings,
  type SheetCells,
  type SheetFieldKey,
  type SyncFailure,
} from '@pf/core'
import { auditLog, fulfillmentRows, googleTokens, labels, orders, outboxJobs, reconcileRuns, sheetRowLinks } from '@pf/db'
import { and, asc, desc, eq, gte, notExists, sql } from 'drizzle-orm'
import { SheetsError } from '../adapters/sheets.ts'
import { GoogleAuthError } from '../auth/google.ts'
import { decrypt } from '../auth/crypto.ts'
import { log } from '../errors.ts'
import { readCosts, readSetting } from '../routes/settings.ts'
import { SHEETS_FAILURE, type SyncDeps } from './sync.ts'

export interface ReconcileResult {
  /** Dòng tìm thấy trên sheet và đã so. */
  rowsChecked: number
  /** Ô người sửa trên sheet (mỗi ô một dòng nhật ký). */
  cellsPulled: number
  /** Dòng không còn metadata trên sheet. */
  rowsMissing: number
  /** Lý do bỏ lượt hoặc dừng giữa chừng; null = chạy hết. */
  error: string | null
}

/** AD-9: chỉ đọc dòng đồng bộ trong ngần này ngày. */
const WINDOW_DAYS = 60
/** Số id mỗi lần tìm metadata. */
const FIND_BATCH = 100
const TIMEOUT_TEXT = 'Hết giờ, còn dòng chưa đối chiếu.'

/** Token Google còn dùng được, mới nhất trước (AD-6); không ai có → null. */
async function anyToken({ db, google, config }: SyncDeps, signal: AbortSignal): Promise<string | null> {
  const tokens = await db.select({ enc: googleTokens.refreshTokenEnc }).from(googleTokens).orderBy(desc(googleTokens.updatedAt))
  for (const t of tokens) {
    let refresh: string
    try {
      refresh = decrypt(t.enc, config.tokenKey)
    } catch {
      continue
    }
    try {
      return await google.accessToken(refresh, signal)
    } catch (e) {
      if (!(e instanceof GoogleAuthError)) throw new SheetsError('unavailable', 'token refresh')
    }
  }
  return null
}

export async function runReconcile(deps: SyncDeps, opts: { deadline: number }): Promise<ReconcileResult> {
  const { db } = deps
  const result: ReconcileResult = { rowsChecked: 0, cellsPulled: 0, rowsMissing: 0, error: null }
  const [run] = await db.insert(reconcileRuns).values({}).returning({ id: reconcileRuns.id })
  try {
    await reconcile(deps, opts.deadline, result)
  } catch (e) {
    const reason: SyncFailure = e instanceof SheetsError ? SHEETS_FAILURE[e.reason] : 'internal'
    result.error = SYNC_ERROR_TEXT[reason]
    // Không log message của lỗi lạ: có thể chứa SQL và tham số.
    log('reconcile.failed', { reason, error: (e as Error).name })
  }
  await db
    .update(reconcileRuns)
    .set({ finishedAt: sql`now()`, rowsChecked: result.rowsChecked, cellsPulled: result.cellsPulled, rowsMissing: result.rowsMissing, error: result.error })
    .where(eq(reconcileRuns.id, run!.id))
  log('reconcile.done', { rows_checked: result.rowsChecked, cells_pulled: result.cellsPulled, rows_missing: result.rowsMissing, error: result.error })
  return result
}

async function reconcile(deps: SyncDeps, deadline: number, result: ReconcileResult) {
  const { db, sheets } = deps
  // Dừng đúng hạn (trước 45 giây): lời gọi Google còn treo thì huỷ.
  const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now()))
  const token = await anyToken(deps, signal)
  if (!token) {
    result.error = SYNC_ERROR_TEXT.relogin
    return
  }
  const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)
  const { sheetId, tabName: tab } = general

  // E03-REQ-26: link 60 ngày của sheet + tab hiện tại; đơn có việc `pending` bỏ lượt này (worker ghi trước).
  const pending = db
    .select({ id: outboxJobs.id })
    .from(outboxJobs)
    .where(and(eq(outboxJobs.orderId, fulfillmentRows.orderId), eq(outboxJobs.kind, OUTBOX_SYNC), eq(outboxJobs.status, 'pending')))
  const links = await db
    .select({ link: sheetRowLinks, orderId: fulfillmentRows.orderId })
    .from(sheetRowLinks)
    .innerJoin(fulfillmentRows, eq(fulfillmentRows.id, sheetRowLinks.rowId))
    .where(
      and(
        eq(sheetRowLinks.sheetId, sheetId),
        eq(sheetRowLinks.tab, tab),
        gte(sheetRowLinks.syncedAt, sql`now() - make_interval(days => ${WINDOW_DAYS})`),
        notExists(pending),
      ),
    )
    // shortcut: thứ tự ngẫu nhiên để lần chạy bị cắt vì hết giờ không bỏ mãi cùng một đuôi (phủ ngẫu nhiên); link nhiều quá một lần chạy thì đổi sang con trỏ.
    .orderBy(sql`random()`)
  if (links.length === 0) return

  // INV-9: chỉ đọc cột trong ánh xạ mà app ghi; cột không tìm thấy thì bỏ qua.
  const map = completeColumnMap((await readSetting(db, 'column_map'))?.value as Partial<Record<string, unknown>>)
  const { index } = resolveColumns(await sheets.readHeader(token, sheetId, tab, signal), map)
  const fields = WRITE_FIELDS.filter((k) => index[k] !== undefined)
  const findAll = async () => {
    const found = new Map<string, number>()
    for (let i = 0; i < links.length; i += FIND_BATCH)
      for (const [id, row] of await sheets.findRowsByMetadata(token, sheetId, tab, links.slice(i, i + FIND_BATCH).map((p) => p.link.rowId), signal)) found.set(id, row)
    return found
  }
  // Tìm số dòng trước và sau khi đọc cột: người chèn, xoá, sắp xếp giữa chừng thì dòng dời chỗ, ô đọc được là của dòng khác.
  const before = await findAll()
  const columns = await sheets.readColumns(token, sheetId, tab, fields.map((k) => index[k]!), signal)
  const found = await findAll()

  for (const { link, orderId } of links) {
    if (Date.now() >= deadline) {
      result.error = TIMEOUT_TEXT
      return
    }
    const row = found.get(link.rowId)
    if (row === undefined) {
      // E03-REQ-28: người xoá dòng trên sheet.
      result.rowsMissing++
      if (!link.missingAt) await db.update(sheetRowLinks).set({ missingAt: sql`now()` }).where(eq(sheetRowLinks.rowId, link.rowId))
      continue
    }
    // Dòng dời chỗ trong lúc đọc: bỏ lượt này.
    if (before.get(link.rowId) !== row) continue
    result.rowsChecked++
    const current = Object.fromEntries(fields.map((k, j) => [k, columns[j]![row - 1] ?? ''])) as SheetCells
    const diff = diffReadBack(link.readBack, current)
    if (diff.length === 0) {
      // Chỉ ghi khi có gì mới (mốc đọc lại, dòng dời chỗ, dòng hiện lại); worker ghi trong lúc này (`synced_at` đổi) thì bỏ.
      if (stableJson(link.readBack) !== stableJson(current) || link.sheetRow !== row || link.missingAt)
        await db
          .update(sheetRowLinks)
          .set({ readBack: current, sheetRow: row, missingAt: null, reconciledAt: sql`now()` })
          .where(and(eq(sheetRowLinks.rowId, link.rowId), eq(sheetRowLinks.syncedAt, link.syncedAt)))
      continue
    }
    if (await pull(deps, link.rowId, orderId, link.syncedAt, row, current, diff)) result.cellsPulled += diff.length
  }
}

/**
 * E03-REQ-27, INV-12: lấy các ô người sửa trên sheet vào app, trong một transaction.
 * Bỏ (false) khi worker vừa ghi dòng này (`synced_at` đổi) hoặc đơn vừa có việc `pending`: lượt sau đối chiếu lại.
 */
async function pull(
  { db }: SyncDeps,
  rowId: string,
  orderId: string,
  syncedAt: Date,
  sheetRow: number,
  current: SheetCells,
  diff: SheetFieldKey[],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [link] = await tx.select().from(sheetRowLinks).where(eq(sheetRowLinks.rowId, rowId)).for('update')
    if (!link || link.syncedAt.getTime() !== syncedAt.getTime()) return false
    // Khoá dòng của đơn: PATCH cùng lúc chờ, rồi mở việc `pending` sau khi ta xong.
    const all = await tx.select().from(fulfillmentRows).where(and(eq(fulfillmentRows.orderId, orderId), eq(fulfillmentRows.status, 'ledgered'))).orderBy(asc(fulfillmentRows.itemNo)).for('update')
    const [job] = await tx.select({ status: outboxJobs.status }).from(outboxJobs).where(and(eq(outboxJobs.orderId, orderId), eq(outboxJobs.kind, OUTBOX_SYNC)))
    if (job?.status === 'pending') return false
    const me = all.find((r) => r.id === rowId)
    if (!me) return false
    // Nhóm như worker ghi: áo ghi sổ cùng lần (cùng `ledgered_at`) chung ô gộp.
    const group = all.filter((r) => r.ledgeredAt?.getTime() === me.ledgeredAt?.getTime())
    const ctx = { first: group[0]!.id === rowId, groupSize: group.length }

    const patch: Partial<Record<EditableField, string>> = {}
    let tracking: string | null = null
    for (const k of diff) {
      const d = sheetToApp(k, current[k] ?? '', ctx)
      if (d.kind === 'field') patch[d.field] = d.value
      else if (d.kind === 'tracking') tracking = d.value
    }
    // INV-6: một dòng nhật ký mỗi ô, không có người (sheet), giá trị kèm `via: 'sheet'`.
    const audits: (typeof auditLog.$inferInsert)[] = diff.map((k) => ({ actorId: null, entity: 'fulfillment_row', entityId: rowId, field: k, oldValue: link.readBack?.[k] ?? null, newValue: { value: current[k] ?? '', via: 'sheet' } }))

    /** Ô lấy từ sheet: ảnh chụp dựng lại. Ô app tự tính lại (giá vốn theo bảng): worker ghi ra sheet. */
    const pulled: SheetFieldKey[] = []
    const derived: SheetFieldKey[] = []
    // AD-11, E03-REQ-04: qua `applyEdit` như người sửa (nguồn `nguoi`), giá vốn `tu_dong` theo loại + size mới.
    const edit = Object.keys(patch).length > 0 ? applyEdit(me, patch, await readCosts(tx)) : null
    if (edit?.ok && edit.changes.length > 0) {
      const next = edit.row
      const values = Object.fromEntries(edit.changes.map((ch) => [ch.field, next[ch.field]]))
      await tx.update(fulfillmentRows).set({ ...values, sources: next.sources }).where(eq(fulfillmentRows.id, rowId))
      Object.assign(me, values, { sources: next.sources })
      for (const ch of edit.changes) (ch.field in patch ? pulled : derived).push(ch.field)
      // Earning của bundle là tổng của đơn (ô gộp) và nằm ở dòng 1: áo khác của nhóm không còn earning riêng.
      if ('earning' in patch && ctx.first)
        for (const r of group)
          if (r !== me && r.earning != null) {
            audits.push({ actorId: null, entity: 'fulfillment_row', entityId: r.id, field: 'earning', oldValue: Number(r.earning), newValue: { value: '', via: 'sheet' } })
            const sources = { ...r.sources }
            delete sources.earning
            await tx.update(fulfillmentRows).set({ earning: null, sources }).where(eq(fulfillmentRows.id, r.id))
            r.earning = null
          }
    }
    await tx.insert(auditLog).values(audits)
    const [order] = await tx.select({ itemCount: orders.itemCount }).from(orders).where(eq(orders.orderId, orderId))
    if (tracking) {
      // Tracking của đơn nằm ở label; sửa trên sheet tính như nhập tay (INV-5). Không đổi file Drive (giữ link trên sheet).
      await tx.update(labels).set({ tracking, trackingSource: 'manual', updatedAt: sql`now()` }).where(eq(labels.orderId, orderId))
      pulled.push('tracking')
    }

    // Ảnh chụp của ô app vừa lấy = giá trị app sẽ dựng lại, nên worker thấy không đổi và không ghi đè (INV-12).
    // Chỉ lấy khoá vừa đổi: các ô khác của ngữ cảnh (ngày, seller, link label…) không dùng.
    let values = link.values
    if (pulled.length > 0) {
      const cells = buildOrderCells(
        group.map((r) => ({ ...r, sheetRow })),
        { orderDate: '2000-01-01', today: '2000-01-01', team: '', seller: '', account: '', buyer: '', itemCount: order?.itemCount ?? group.length, labelLink: null, tracking, letters: { account: 'A', customerId: 'A', date: 'A' } },
      )[group.indexOf(me)]!
      values = { ...values, ...Object.fromEntries(pulled.map((k) => [k, cells[k] ?? ''])) }
      values = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''))
    }
    // Ô tự tính lại khác sheet (ảnh chụp giữ giá trị cũ): mở lại việc để worker ghi ra sheet.
    if (derived.length > 0)
      await tx
        .update(outboxJobs)
        .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()`, lastError: null, lastErrorCode: null, lockedUntil: null, updatedAt: sql`now()` })
        .where(and(eq(outboxJobs.orderId, orderId), eq(outboxJobs.kind, OUTBOX_SYNC)))
    await tx.update(sheetRowLinks).set({ values, readBack: current, sheetRow, missingAt: null, reconciledAt: sql`now()` }).where(eq(sheetRowLinks.rowId, rowId))
    log('reconcile.pulled', { row_id: rowId, order_id: orderId, fields: diff, applied: pulled, derived })
    return true
  })
}
