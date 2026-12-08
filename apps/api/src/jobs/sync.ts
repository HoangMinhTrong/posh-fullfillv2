// Worker outbox (AD-7, story 3.2): tải label của đơn đã ghi sổ lên Drive bằng token của người ghi sổ (AD-6).
// Bản cắt vào thư mục ngày `dd/mm/yyyy`, bản gốc vào `goc/` (INV-11, AD-12); lưu id + link vào label, ghi nhật ký (INV-6).
// Lỗi thì hẹn thử lại, không bao giờ xoá việc. Story 3.3 thêm bước ghi sheet sau bước Drive.
import { createHash } from 'node:crypto'
import {
  ORIGINAL_FOLDER,
  OUTBOX_SYNC,
  SYNC_ERROR_TEXT,
  completeGeneral,
  dayFolder,
  driveFileName,
  nextAttempt,
  type GeneralSettings,
  type SyncFailure,
} from '@pf/core'
import { auditLog, googleTokens, importBatches, labels, orders, outboxJobs } from '@pf/db'
import { TransactionRollbackError, and, count, eq, isNull, lte, or, sql } from 'drizzle-orm'
import { DriveError } from '../adapters/drive.ts'
import { GoogleAuthError } from '../auth/google.ts'
import { decrypt } from '../auth/crypto.ts'
import type { Deps } from '../env.ts'
import { log } from '../errors.ts'
import { labelByOrder, labelsOfOrders } from '../routes/labels.ts'
import { readSetting, type DbOrTx } from '../routes/settings.ts'

export type SyncDeps = Pick<Deps, 'db' | 'google' | 'drive' | 'config'>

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
  constructor(public reason: SyncFailure, detail: string = reason) {
    super(detail)
  }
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

  while (Date.now() < opts.deadline) {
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
      if (Date.now() >= opts.deadline) {
        // Hết giờ: trả việc chưa làm để lần sau nhận ngay.
        await db.update(outboxJobs).set({ lockedUntil: null }).where(owned(job))
        continue
      }
      try {
        if (await syncJob(deps, job, folders, AbortSignal.timeout(Math.max(0, opts.deadline + (opts.graceMs ?? ABORT_GRACE_MS) - Date.now())))) result.done++
      } catch (e) {
        // Huỷ vì hết giờ (Drive, lời gọi token) thành `unavailable` trong adapter; lỗi khác của app: `internal`.
        const reason: SyncFailure = e instanceof SyncError || e instanceof DriveError ? e.reason : 'internal'
        const next = nextAttempt(job.attempts, reason)
        const saved = await db
          .update(outboxJobs)
          .set({
            status: next.status,
            attempts: next.attempts,
            lastError: SYNC_ERROR_TEXT[reason],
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

/** Xong → true; mất khoá trước khi ghi → false (không ghi gì). */
async function syncJob({ db, google, drive, config }: SyncDeps, job: Job, folders: Map<string, string>, signal: AbortSignal): Promise<boolean> {
  const label = labelByOrder(await labelsOfOrders(db, [job.orderId])).get(job.orderId)
  if (!label) throw new SyncError('label_missing', 'order has no label')

  // E03-REQ-15: label đã lên Drive → không tải lại.
  if (label.driveFileId) return (await doneJob(db, job)).length > 0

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

  const [info] = await db
    .select({ buyer: orders.buyer, batchDate: importBatches.batchDate, original: labels.original, cropped: labels.cropped })
    .from(labels)
    .innerJoin(importBatches, eq(importBatches.id, labels.batchId))
    .innerJoin(orders, eq(orders.orderId, job.orderId))
    .where(eq(labels.id, label.id))
  if (!info) throw new SyncError('label_missing', 'label gone')
  const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)

  const folder = async (parentId: string, name: string) => {
    const key = `${parentId}/${name}`
    let id = folders.get(key)
    if (!id) folders.set(key, (id = await drive.ensureFolder(token, parentId, name, signal)))
    return id
  }
  const dayId = await folder(general.labelFolderId, dayFolder(info.batchDate))
  const originalDirId = await folder(dayId, ORIGINAL_FOLDER)
  const name = driveFileName(info.buyer, label.tracking)
  // E03-REQ-15: lần trước tải xong mà chưa kịp lưu id → tìm file cùng tên, cùng nội dung trước.
  const put = async (folderId: string, bytes: Uint8Array) =>
    (await drive.findFile(token, folderId, name, md5(bytes), signal)) ?? (await drive.uploadPdf(token, folderId, name, bytes, signal))
  const cropped = await put(dayId, info.cropped)
  const original = await put(originalDirId, info.original)

  const saved = await db.transaction(async (tx) => {
    // Ghi việc trước: mất khoá thì huỷ cả transaction, không ghi label và nhật ký.
    if ((await doneJob(tx, job)).length === 0) tx.rollback()
    await tx.update(labels).set({ driveFileId: cropped.id, driveLink: cropped.link, driveOriginalId: original.id }).where(eq(labels.id, label.id))
    // INV-6: người ghi sổ là người có token đã tải lên.
    await tx.insert(auditLog).values({
      actorId: job.createdBy,
      entity: 'label',
      entityId: label.id,
      field: 'drive',
      oldValue: null,
      newValue: { fileId: cropped.id, link: cropped.link, originalId: original.id, name },
    })
    return true
  }).catch((e: unknown) => {
    if (e instanceof TransactionRollbackError) return false
    throw e
  })
  if (saved) log('sync.label_uploaded', { job_id: job.id, order_id: job.orderId, user_id: job.createdBy, label_id: label.id })
  return saved
}

const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex')

const doneJob = (db: DbOrTx, job: Job) =>
  db
    .update(outboxJobs)
    .set({ status: 'done', lockedUntil: null, lastError: null, lastErrorCode: null, updatedAt: sql`now()` })
    .where(owned(job))
    .returning({ id: outboxJobs.id })
