// Worker outbox (AD-7, story 3.2, 3.3): việc của một đơn đã ghi sổ, bằng token của người ghi sổ (AD-6).
// 1. Drive: bản cắt vào thư mục ngày `dd/mm/yyyy`, bản gốc vào `goc/` (INV-11, AD-12); lưu id + link vào label, ghi nhật ký (INV-6).
// 2. Sheet Team: tìm cột theo tên (INV-3, INV-4), tìm dòng đã ghi theo metadata `pf_row_id` (AD-8, INV-2); dòng đã có chỉ ghi ô
//    khác ảnh chụp, dòng mới ghi sau dòng cuối có dữ liệu rồi gắn metadata và gộp ô bundle (INV-8). Việc `done` khi cả hai xong.
// Lỗi thì hẹn thử lại, không bao giờ xoá việc.
import { createHash, randomUUID } from 'node:crypto'
import {
  MERGED_FIELDS,
  ORIGINAL_FOLDER,
  OUTBOX_SYNC,
  SHEET_FIELDS,
  SYNC_ERROR_TEXT,
  buildOrderCells,
  changedFields,
  columnLetter,
  completeColumnMap,
  completeGeneral,
  dayFolder,
  driveFileName,
  importWindow,
  missingColumnsText,
  nextAttempt,
  normalizeCloset,
  resolveColumns,
  type GeneralSettings,
  type SheetCells,
  type SheetFieldKey,
  type SyncFailure,
} from '@pf/core'
import { auditLog, fulfillmentRows, googleTokens, importBatches, labels, orders, outboxJobs, sheetRowLinks, syncLeases, users } from '@pf/db'
import { TransactionRollbackError, and, asc, count, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { DriveError } from '../adapters/drive.ts'
import { SheetsError, type SheetCell, type SheetsFailure, type TagAndMerge } from '../adapters/sheets.ts'
import { GoogleAuthError } from '../auth/google.ts'
import { decrypt } from '../auth/crypto.ts'
import type { Deps } from '../env.ts'
import { log } from '../errors.ts'
import { labelByOrder, labelsOfOrders } from '../routes/labels.ts'
import { readSetting, type DbOrTx, type Tx } from '../routes/settings.ts'

export type SyncDeps = Pick<Deps, 'db' | 'google' | 'drive' | 'sheets' | 'config'>

export interface SyncResult {
  /** Việc xong trong lần chạy này. */
  done: number
  /** Việc thành `failed` trong lần chạy này. */
  failed: number
  /** Việc còn chờ đã đến hạn, chưa ai giữ (của `userId` nếu có). */
  pending: number
}

/** Mỗi lần nhận tối đa ngần này việc; giữ việc 2 phút (worker chết thì việc tự mở lại). */
const BATCH = 5
/** Một lần chạy dừng trước 45 giây (hàm Vercel tối đa 60). */
export const SYNC_BUDGET_MS = 45_000
/** Việc đang chạy lúc hết giờ bị huỷ chậm nhất `deadline` + ngần này. */
const ABORT_GRACE_MS = 10_000

class SyncError extends Error {
  /** `text`: lời báo riêng thay `SYNC_ERROR_TEXT` (ví dụ nêu tên cột thiếu). */
  constructor(public reason: SyncFailure, detail: string = reason, public text?: string) {
    super(detail)
  }
}

export const SHEETS_FAILURE: Record<SheetsFailure, SyncFailure> = {
  relogin: 'relogin',
  no_access: 'sheet_no_access',
  sheet_not_found: 'sheet_not_found',
  tab_not_found: 'sheet_not_found',
  unavailable: 'unavailable',
}

interface Job {
  id: string
  orderId: string
  attempts: number
  createdBy: string
  /** Giá trị `locked_until` lúc nhận: chỉ worker còn giữ đúng giá trị này được ghi kết quả. */
  lockedUntil: Date
}

/**
 * Chạy việc đồng bộ đến hạn tới khi hết việc hoặc tới `deadline` (ms epoch). `userId`: chỉ việc của người đó.
 * Việc đang chạy bị huỷ lúc `deadline + graceMs` (mặc định 10 giây; test đặt ngắn hơn).
 */
export async function runSync(deps: SyncDeps, opts: { userId?: string; deadline: number; graceMs?: number }): Promise<SyncResult> {
  const { db } = deps
  const result: SyncResult = { done: 0, failed: 0, pending: 0 }
  const mine = opts.userId ? eq(outboxJobs.createdBy, opts.userId) : undefined
  const due = and(eq(outboxJobs.kind, OUTBOX_SYNC), eq(outboxJobs.status, 'pending'), lte(outboxJobs.nextAttemptAt, sql`now()`), or(isNull(outboxJobs.lockedUntil), lte(outboxJobs.lockedUntil, sql`now()`)), mine)
  // Thư mục đã tìm trong lần chạy này: key = `${parentId}/${name}`.
  const folders = new Map<string, string>()

  // Khoá thêm dòng bận: dừng lần chạy này (việc đã trả), để không nhận lại ngay việc vừa trả.
  let leaseBusy = false
  while (!leaseBusy && Date.now() < opts.deadline) {
    // Nhận việc: một câu update, hai worker song song không nhận trùng (skip locked + locked_until).
    const claimed: Job[] = await db
      .update(outboxJobs)
      // Làm tròn mili giây: Date của JS so khớp đúng giá trị lưu.
      .set({ lockedUntil: sql`date_trunc('milliseconds', now()) + interval '2 minutes'`, updatedAt: sql`now()` })
      .where(
        sql`${outboxJobs.id} in (select ${outboxJobs.id} from ${outboxJobs} where ${due} order by ${outboxJobs.nextAttemptAt} limit ${BATCH} for update skip locked)`,
      )
      .returning({ id: outboxJobs.id, orderId: outboxJobs.orderId, attempts: outboxJobs.attempts, createdBy: outboxJobs.createdBy, lockedUntil: outboxJobs.lockedUntil })
      .then((rows) => rows.map((r) => ({ ...r, lockedUntil: r.lockedUntil! })))
    if (claimed.length === 0) break

    for (const job of claimed) {
      if (leaseBusy || Date.now() >= opts.deadline) {
        // Hết giờ: trả việc chưa làm để lần sau nhận ngay.
        await db.update(outboxJobs).set({ lockedUntil: null }).where(owned(job))
        continue
      }
      try {
        if (await syncJob(deps, job, folders, AbortSignal.timeout(Math.max(0, opts.deadline + (opts.graceMs ?? ABORT_GRACE_MS) - Date.now())))) result.done++
      } catch (e) {
        if (e instanceof LeaseBusy) {
          // Như hết giờ: trả việc để lần sau nhận lại, không tính một lần thử.
          await db.update(outboxJobs).set({ lockedUntil: null }).where(owned(job))
          leaseBusy = true
          continue
        }
        // Huỷ vì hết giờ (Drive, lời gọi token) thành `unavailable` trong adapter; lỗi khác của app: `internal`.
        const reason: SyncFailure = e instanceof SyncError || e instanceof DriveError ? e.reason : e instanceof SheetsError ? SHEETS_FAILURE[e.reason] : 'internal'
        const next = nextAttempt(job.attempts, reason)
        const saved = await db
          .update(outboxJobs)
          .set({
            status: next.status,
            attempts: next.attempts,
            lastError: (e instanceof SyncError && e.text) || SYNC_ERROR_TEXT[reason],
            lastErrorCode: reason,
            nextAttemptAt: sql`now() + make_interval(mins => ${next.delayMin})`,
            lockedUntil: null,
            updatedAt: sql`now()`,
          })
          .where(owned(job))
          .returning({ id: outboxJobs.id })
        // Mất khoá: worker khác đã nhận lại việc, không ghi đè kết quả của nó.
        if (saved.length === 0) continue
        if (next.status === 'failed') result.failed++
        // Không log message của lỗi lạ: có thể chứa SQL và tham số.
        log('sync.job_failed', { job_id: job.id, order_id: job.orderId, user_id: job.createdBy, reason, error: (e as Error).name, attempts: next.attempts, status: next.status })
      }
    }
  }

  const [left] = await db.select({ n: count() }).from(outboxJobs).where(due)
  result.pending = left!.n
  return result
}

/** Việc còn do worker này giữ: chưa ai ghi kết quả, khoá chưa bị nhận lại. */
const owned = (job: Job) => and(eq(outboxJobs.id, job.id), eq(outboxJobs.status, 'pending'), eq(outboxJobs.lockedUntil, job.lockedUntil))

/** Xong → true; mất khoá trước khi ghi → false (không ghi kết quả). */
async function syncJob(deps: SyncDeps, job: Job, folders: Map<string, string>, signal: AbortSignal): Promise<boolean> {
  const { db, google, config } = deps
  const label = labelByOrder(await labelsOfOrders(db, [job.orderId])).get(job.orderId)
  if (!label) throw new SyncError('label_missing', 'order has no label')

  const [tok] = await db.select({ enc: googleTokens.refreshTokenEnc }).from(googleTokens).where(eq(googleTokens.userId, job.createdBy))
  if (!tok) throw new SyncError('relogin', 'no token')
  let refreshToken: string
  try {
    refreshToken = decrypt(tok.enc, config.tokenKey)
  } catch {
    // PF_TOKEN_KEY đã đổi: như chưa có token.
    throw new SyncError('relogin', 'token unreadable')
  }
  let token: string
  try {
    token = await google.accessToken(refreshToken, signal)
  } catch (e) {
    throw new SyncError(e instanceof GoogleAuthError ? 'relogin' : 'unavailable', 'token refresh')
  }
  const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)

  // E03-REQ-15: label đã lên Drive → không tải lại.
  let labelLink = label.driveLink
  if (!label.driveFileId) {
    const link = await uploadLabel(deps, job, label.id, label.tracking, token, general, folders, signal)
    if (link === null) return false
    labelLink = link
  }
  return writeSheet(deps, job, { tracking: label.tracking, link: labelLink }, token, general, signal)
}

/** Tải label lên Drive và lưu id + link. Trả link; mất khoá → null (không lưu gì). */
async function uploadLabel(
  { db, drive }: SyncDeps,
  job: Job,
  labelId: string,
  tracking: string | null,
  token: string,
  general: GeneralSettings,
  folders: Map<string, string>,
  signal: AbortSignal,
): Promise<string | null> {
  const [info] = await db
    .select({ buyer: orders.buyer, batchDate: importBatches.batchDate, original: labels.original, cropped: labels.cropped })
    .from(labels)
    .innerJoin(importBatches, eq(importBatches.id, labels.batchId))
    .innerJoin(orders, eq(orders.orderId, job.orderId))
    .where(eq(labels.id, labelId))
  if (!info) throw new SyncError('label_missing', 'label gone')

  const folder = async (parentId: string, name: string) => {
    const key = `${parentId}/${name}`
    let id = folders.get(key)
    if (!id) folders.set(key, (id = await drive.ensureFolder(token, parentId, name, signal)))
    return id
  }
  const dayId = await folder(general.labelFolderId, dayFolder(info.batchDate))
  const originalDirId = await folder(dayId, ORIGINAL_FOLDER)
  const name = driveFileName(info.buyer, tracking)
  // E03-REQ-15: lần trước tải xong mà chưa kịp lưu id → tìm file cùng tên, cùng nội dung trước.
  const put = async (folderId: string, bytes: Uint8Array) =>
    (await drive.findFile(token, folderId, name, md5(bytes), signal)) ?? (await drive.uploadPdf(token, folderId, name, bytes, signal))
  const cropped = await put(dayId, info.cropped)
  const original = await put(originalDirId, info.original)

  const saved = await ownedTx(db, job, async (tx) => {
    await tx.update(labels).set({ driveFileId: cropped.id, driveLink: cropped.link, driveOriginalId: original.id }).where(eq(labels.id, labelId))
    // INV-6: người ghi sổ là người có token đã tải lên.
    await tx.insert(auditLog).values({
      actorId: job.createdBy,
      entity: 'label',
      entityId: labelId,
      field: 'drive',
      oldValue: null,
      newValue: { fileId: cropped.id, link: cropped.link, originalId: original.id, name },
    })
  })
  if (!saved) return null
  log('sync.label_uploaded', { job_id: job.id, order_id: job.orderId, user_id: job.createdBy, label_id: labelId })
  return cropped.link
}

/** Khoá chọn chỗ thêm dòng sheet: bọc "tìm lại metadata → tìm dòng cuối → gắn metadata → ghi ô → gộp ô". */
const APPEND_LEASE = 'sheet-append'
// shortcut: khoá 60 giây không gia hạn, lời gọi Google chậm quá 60 giây thì worker khác có thể chọn trùng chỗ; gia hạn khoá nếu thấy dòng ghi chồng.
const LEASE_SECONDS = 60
/** Chờ worker khác thả khoá tối đa ngần này, rồi trả việc (không tính một lần thử). */
const LEASE_WAIT_MS = 20_000

/** Không lấy được khoá thêm dòng (chờ quá lâu hoặc hết giờ): trả việc như lúc hết giờ, không tính một lần thử. */
class LeaseBusy extends Error {}

async function withAppendLease<T>(db: SyncDeps['db'], signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  const holder = randomUUID()
  const giveUp = Date.now() + LEASE_WAIT_MS
  for (;;) {
    // Một câu lệnh: lấy khoá khi chưa ai giữ hoặc khoá cũ đã quá hạn.
    const got = await db
      .insert(syncLeases)
      .values({ name: APPEND_LEASE, holder, until: sql`now() + make_interval(secs => ${LEASE_SECONDS})` })
      .onConflictDoUpdate({ target: syncLeases.name, set: { holder, until: sql`excluded.until` }, setWhere: sql`${syncLeases.until} < now()` })
      .returning({ holder: syncLeases.holder })
    if (got.length > 0) break
    if (signal.aborted || Date.now() >= giveUp) throw new LeaseBusy('append lease busy')
    // Ngủ 200 ms, dừng ngay khi bị huỷ.
    await new Promise<void>((resolve) => {
      const done = () => (clearTimeout(timer), signal.removeEventListener('abort', done), resolve())
      const timer = setTimeout(done, 200)
      signal.addEventListener('abort', done, { once: true })
    })
  }
  try {
    return await fn()
  } finally {
    await db.delete(syncLeases).where(and(eq(syncLeases.name, APPEND_LEASE), eq(syncLeases.holder, holder)))
  }
}

/** Ghi các dòng đã ghi sổ của đơn ra sheet Team; lưu ảnh chụp và đánh dấu việc `done`. Mất khoá → false. */
async function writeSheet(
  { db, sheets }: SyncDeps,
  job: Job,
  label: { tracking: string | null; link: string | null },
  token: string,
  general: GeneralSettings,
  signal: AbortSignal,
): Promise<boolean> {
  const { sheetId, tabName: tab } = general
  const map = completeColumnMap((await readSetting(db, 'column_map'))?.value as Partial<Record<string, unknown>>)

  // INV-3, INV-4: cột theo tên; thiếu cột app ghi → không ghi ô nào, chờ admin sửa sheet hoặc ánh xạ.
  const { index } = resolveColumns(await sheets.readHeader(token, sheetId, tab, signal), map)
  const missing = SHEET_FIELDS.filter((f) => f.appWrites && index[f.key] === undefined).map((f) => map[f.key])
  if (missing.length > 0) throw new SyncError('missing_columns', 'missing columns', missingColumnsText(missing))
  const col = (k: SheetFieldKey) => index[k]!
  const letters = { account: columnLetter(col('account')), customerId: columnLetter(col('customerId')), date: columnLetter(col('date')) }

  const [order] = await db
    .select({ buyer: orders.buyer, shop: orders.shop, orderDate: orders.orderDate, itemCount: orders.itemCount, batchDate: importBatches.batchDate })
    .from(orders)
    .innerJoin(importBatches, eq(importBatches.id, orders.batchId))
    .where(eq(orders.orderId, job.orderId))
  if (!order) throw new SyncError('internal', 'order gone')
  const rows = await db
    .select({
      id: fulfillmentRows.id,
      itemNo: fulfillmentRows.itemNo,
      size: fulfillmentRows.size,
      color: fulfillmentRows.color,
      garmentType: fulfillmentRows.garmentType,
      printTech: fulfillmentRows.printTech,
      designFront: fulfillmentRows.designFront,
      designBack: fulfillmentRows.designBack,
      mockupFront: fulfillmentRows.mockupFront,
      mockupBack: fulfillmentRows.mockupBack,
      variant: fulfillmentRows.variant,
      note: fulfillmentRows.note,
      image: fulfillmentRows.image,
      earning: fulfillmentRows.earning,
      cost: fulfillmentRows.cost,
      ledgeredAt: fulfillmentRows.ledgeredAt,
      seller: users.displayName,
    })
    .from(fulfillmentRows)
    .leftJoin(users, eq(users.id, fulfillmentRows.ledgeredBy))
    .where(and(eq(fulfillmentRows.orderId, job.orderId), eq(fulfillmentRows.status, 'ledgered')))
    .orderBy(asc(fulfillmentRows.itemNo))
  const ids = rows.map((r) => r.id)
  const links = new Map(
    (ids.length ? await db.select().from(sheetRowLinks).where(inArray(sheetRowLinks.rowId, ids)) : [])
      // Ảnh chụp của sheet hoặc tab khác (cài đặt đã đổi) không dùng được.
      .filter((l) => l.sheetId === sheetId && l.tab === tab)
      .map((l) => [l.rowId, l]),
  )
  const found = await sheets.findRowsByMetadata(token, sheetId, tab, ids, signal)

  const shopCode = general.shops.find((s) => normalizeCloset(s.closet) === normalizeCloset(order.shop))?.code.trim()
  if (!shopCode) throw new SyncError('settings', 'shop code missing', `Shop ${order.shop} chưa có mã acc trong Cài đặt.`)
  const [today] = importWindow(new Date())
  // Áo ghi sổ cùng lần (cùng `ledgered_at` của một transaction) ghi liền nhau và gộp ô (INV-8);
  // áo thêm sau ghi sổ thành nhóm riêng, dòng sheet mới (không chèn giữa sheet).
  const groups = new Map<number, typeof rows>()
  for (const r of rows) {
    const k = r.ledgeredAt?.getTime() ?? 0
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  const cellsOf = (group: typeof rows, sheetRows: Map<string, number>) =>
    buildOrderCells(
      group.map((r) => ({ ...r, sheetRow: sheetRows.get(r.id) ?? 0 })),
      {
        orderDate: order.orderDate ?? order.batchDate,
        today: today!,
        team: general.team,
        seller: group[0]!.seller ?? '',
        account: shopCode,
        buyer: order.buyer,
        itemCount: order.itemCount,
        labelLink: label.link,
        tracking: label.tracking,
        letters,
      },
    )
  const toCells = (row: number, values: SheetCells, keys: readonly SheetFieldKey[]): SheetCell[] => keys.map((k) => ({ row, col: col(k), value: values[k] ?? '' }))

  const snapshots = new Map<string, { sheetRow: number; values: SheetCells; written: SheetFieldKey[] }>()
  let written = 0
  /**
   * Ghi các nhóm đã có chỗ trên sheet (`found`). Ô tính từ cả nhóm (tổng, dòng đầu không đổi khi thiếu dòng).
   * Dòng có ảnh chụp: chỉ ô khác ảnh chụp (E03-REQ-23). Dòng có metadata mà chưa có ảnh chụp (lần trước dừng giữa chừng):
   * ghi mọi ô có giá trị và gộp lại ô của nhóm. Dòng của nhóm không còn trên sheet (người xoá) thì bỏ, story 3.4 báo lệch.
   */
  const writePlaced = async (list: (typeof rows)[]) => {
    const cells: SheetCell[] = []
    const merges: TagAndMerge['merges'] = []
    for (const group of list) {
      const values = cellsOf(group, found)
      let unsnapped = false
      group.forEach((r, i) => {
        const row = found.get(r.id)
        if (row === undefined) return
        const snap = links.get(r.id)?.values
        if (!snap) unsnapped = true
        const keys = changedFields(values[i]!, snap)
        cells.push(...toCells(row, values[i]!, keys))
        snapshots.set(r.id, { sheetRow: row, values: values[i]!, written: keys })
      })
      const first = found.get(group[0]!.id)
      if (unsnapped && group.length > 1 && first !== undefined && group.every((r, i) => found.get(r.id) === first + i))
        merges.push({ start: first, n: group.length, cols: MERGED_FIELDS.map(col) })
    }
    if (cells.length > 0) await sheets.writeCells(token, sheetId, tab, cells, signal)
    if (merges.length > 0) await sheets.tagAndMerge(token, sheetId, tab, { rows: [], merges }, signal)
    written += cells.length
  }

  const all = [...groups.values()]
  // E03-REQ-28: dòng đã có link (đã ghi) mà không còn metadata là người xoá trên sheet: không thêm lại.
  const isFresh = (g: typeof rows) => g.every((r) => !found.has(r.id) && !links.has(r.id))
  await writePlaced(all.filter((g) => !isFresh(g)))

  // Dòng mới (E03-REQ-22): một worker chọn chỗ ở một thời điểm.
  const fresh = all.filter(isFresh)
  if (fresh.length > 0)
    await withAppendLease(db, signal, async () => {
      // INV-2: worker khác có thể vừa thêm các dòng này (việc mở lại trong lúc nó giữ khoá): tìm lại sau khi có khoá.
      for (const [id, row] of await sheets.findRowsByMetadata(token, sheetId, tab, fresh.flat().map((r) => r.id), signal)) found.set(id, row)
      const toAppend = fresh.filter(isFresh)
      if (toAppend.length > 0) {
        const [dates = [], buyers = []] = await sheets.readColumns(token, sheetId, tab, [col('date'), col('customerId')], signal)
        let next = 2
        for (let i = Math.max(dates.length, buyers.length) - 1; i >= 1; i--)
          if ((dates[i] ?? '').trim() !== '' || (buyers[i] ?? '').trim() !== '') {
            next = i + 2
            break
          }
        // Gắn metadata trước khi ghi ô: dừng giữa chừng thì lần sau tìm thấy dòng, ghi tiếp tại chỗ, không thêm dòng.
        // shortcut: dừng ngay sau lệnh gắn metadata để lại dòng trống có metadata; worker khác (khi khoá hết hạn) thấy dòng trống
        // và có thể ghi chồng vào đó. Hiếm; nếu gặp thì xét dòng trống có metadata khi tìm dòng cuối.
        const tags: TagAndMerge['rows'] = []
        for (const group of toAppend)
          for (const r of group) {
            tags.push({ row: next, id: r.id })
            found.set(r.id, next++)
          }
        await sheets.tagAndMerge(token, sheetId, tab, { rows: tags, merges: [] }, signal)
      }
      // INV-9: dòng mới chưa có ảnh chụp → chỉ ô có giá trị.
      await writePlaced(fresh)
    })
  const appended = [...snapshots.keys()].filter((id) => !links.has(id))

  // E03-REQ-24: ảnh chụp + việc `done` trong một transaction, chỉ khi còn giữ việc; chỉ sau khi ghi ô và gộp ô xong.
  const saved = await ownedTx(db, job, async (tx) => {
    for (const [rowId, snap] of snapshots) {
      const values = Object.fromEntries(Object.entries(snap.values).filter(([, v]) => v !== ''))
      // Story 3.4: ô vừa ghi không còn mốc đọc lại; lần đối chiếu sau lấy giá trị hiển thị mới làm mốc, không tính là người sửa.
      const prev = links.get(rowId)?.readBack
      const readBack = prev ? Object.fromEntries(Object.entries(prev).filter(([k]) => !snap.written.includes(k as SheetFieldKey))) : null
      await tx
        .insert(sheetRowLinks)
        .values({ rowId, sheetId, tab, sheetRow: snap.sheetRow, values })
        .onConflictDoUpdate({ target: sheetRowLinks.rowId, set: { sheetId, tab, sheetRow: snap.sheetRow, values, readBack, missingAt: null, syncedAt: sql`now()` } })
    }
    if (appended.length > 0)
      await tx.insert(auditLog).values(
        appended.map((rowId) => ({ actorId: job.createdBy, entity: 'fulfillment_row', entityId: rowId, field: 'sheet_row', oldValue: null, newValue: { sheetId, tab, row: snapshots.get(rowId)!.sheetRow } })),
      )
    await doneJob(tx, job)
  })
  if (saved) log('sync.sheet_written', { job_id: job.id, order_id: job.orderId, user_id: job.createdBy, appended: appended.length, cells: written })
  return saved
}

/** Chạy `fn` trong transaction khi worker còn giữ việc (khoá dòng việc); mất khoá → false, không ghi gì. */
async function ownedTx(db: SyncDeps['db'], job: Job, fn: (tx: Tx) => Promise<void>): Promise<boolean> {
  return db
    .transaction(async (tx) => {
      const [held] = await tx.select({ id: outboxJobs.id }).from(outboxJobs).where(owned(job)).for('update')
      if (!held) tx.rollback()
      await fn(tx)
      return true
    })
    .catch((e: unknown) => {
      if (e instanceof TransactionRollbackError) return false
      throw e
    })
}

const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex')

const doneJob = (db: DbOrTx, job: Job) =>
  db
    .update(outboxJobs)
    .set({ status: 'done', lockedUntil: null, lastError: null, lastErrorCode: null, updatedAt: sql`now()` })
    .where(owned(job))
    .returning({ id: outboxJobs.id })
