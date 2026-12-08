// Label đã cắt (E01-REQ-18..24). Trình duyệt cắt và đọc tracking (AD-2), gửi PDF gốc + bản 4×6 + kết quả.
// Server lưu theo (lô, tên file), gắn với đơn qua `order_id`, tạo đơn và dòng trống cho label lạc (INV-2),
// giữ nguyên byte gốc (INV-11), không để máy ghi đè tracking người nhập (INV-5), ghi nhật ký (INV-6). Không gọi Poshmark (INV-7).
import { createHash } from 'node:crypto'
import { MAX_LABEL_PDF, OUTBOX_SYNC, SHOP_NAME, dateToFolder, importWindow, normalizeTracking, orderIdFromName } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, labels, orders, outboxJobs, type Db } from '@pf/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import type { DbOrTx } from './settings.ts'

/** Mỗi file PDF lớn nhất (`MAX_LABEL_PDF` của core, 2 MB): gốc + bản cắt + trường < 4,5 MB thân request của Vercel. */
export const MAX_PDF = MAX_LABEL_PDF

const fieldsSchema = z.strictObject({
  shop: z.string().trim().toLowerCase().regex(SHOP_NAME),
  date: z.iso.date(),
  // Chỉ tên file, không đường dẫn.
  fileName: z
    .string()
    .trim()
    .min(5)
    .max(200)
    .regex(/^[^/\\]+\.pdf$/i),
  tracking: z.string().trim().max(60).default(''),
  review: z.string().trim().max(500).default(''),
})

export type LabelStatus = 'created' | 'updated' | 'unchanged'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const isPdf = (b: Uint8Array) => b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === '%PDF-'

async function readPdf(v: unknown): Promise<Uint8Array | null> {
  if (!(v instanceof File) || v.size === 0 || v.size > MAX_PDF) return null
  const bytes = new Uint8Array(await v.arrayBuffer())
  return isPdf(bytes) ? bytes : null
}

export function labelRoutes({ db }: Deps) {
  return (
    new Hono<AppEnv>()
      // Gửi một label: multipart shop, date, fileName, tracking, review, original, cropped.
      .post('/', async (c) => {
        const form = await c.req.parseBody().catch(() => null)
        if (!form) return fail(c, 400, 'INVALID_INPUT', 'Cần gửi label dạng multipart/form-data.')
        const { original: originalField, cropped: croppedField, ...rest } = form
        const parsed = fieldsSchema.safeParse(rest)
        if (!parsed.success) return fail(c, 400, 'INVALID_INPUT', 'Dữ liệu gửi lên không hợp lệ: cần shop, ngày và tên file .pdf.')
        const { shop, date, fileName, review } = parsed.data
        if (!importWindow(new Date()).includes(date)) return fail(c, 400, 'OUT_OF_WINDOW', 'Chỉ nạp được thư mục của hôm nay, hôm qua và hôm kia.')

        const [original, cropped] = await Promise.all([readPdf(originalField), readPdf(croppedField)])
        if (!original || !cropped) return fail(c, 400, 'INVALID_FILE', 'Cần cả PDF gốc và PDF đã cắt, mỗi file là PDF và không quá 2 MB.')

        let tracking: string | null = null
        if (parsed.data.tracking) {
          tracking = normalizeTracking(parsed.data.tracking)
          if (!tracking) return fail(c, 400, 'INVALID_TRACKING', 'Tracking không đúng định dạng USPS (20 hoặc 22 số) hay UPS (1Z…).')
        }

        const actor = c.get('user')
        const hash = sha256(original)
        const orderId = orderIdFromName(fileName)

        const result = await db.transaction(async (tx) => {
          // Cùng khoá với nạp orders.json: tạo lô (shop, ngày) không đụng nhau.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${shop}:${date}`}))`)
          let [batch] = await tx
            .select({ id: importBatches.id })
            .from(importBatches)
            .where(and(eq(importBatches.shop, shop), eq(importBatches.batchDate, date)))
          if (!batch) {
            // Thư mục có label nhưng chưa có orders.json: lô báo thiếu; nạp orders.json sau sẽ sửa lô.
            const folder = `${dateToFolder(date)}/${shop}`
            ;[batch] = await tx
              .insert(importBatches)
              .values({ shop, batchDate: date, fileName: `${folder}/orders.json`, fileHash: '', error: `${folder}: chưa có orders.json.`, importedBy: actor.id, scannedBy: actor.id })
              .returning({ id: importBatches.id })
          }
          const batchId = batch!.id

          const [prev] = await tx
            .select({ id: labels.id, fileHash: labels.fileHash, orderId: labels.orderId, tracking: labels.tracking, trackingSource: labels.trackingSource, review: labels.review })
            .from(labels)
            .where(and(eq(labels.batchId, batchId), eq(labels.fileName, fileName)))
            // Khoá dòng: PATCH nhập tay cùng lúc phải chờ, để không bị ghi đè bằng tracking máy đọc (INV-5).
            .for('update')
          if (prev && prev.fileHash === hash)
            return { status: 'unchanged' as LabelStatus, labelId: prev.id, stray: false, tracking: prev.tracking, trackingSource: prev.trackingSource }

          // E01-REQ-21: label lạc → một đơn trống và đúng một dòng trống `item_no` 1 (INV-2).
          let stray = false
          if (orderId) {
            const [known] = await tx.select({ id: orders.orderId }).from(orders).where(eq(orders.orderId, orderId))
            if (!known) {
              // Nạp orders.json của lô khác cùng lúc có thể vừa tạo đơn này (khoá advisory khác): không đụng nhau.
              const created = await tx
                .insert(orders)
                .values({ orderId, batchId, shop, buyer: '', title: '', itemCount: 1, placeholder: true, createdBy: actor.id })
                .onConflictDoNothing()
                .returning({ id: orders.orderId })
              stray = created.length > 0
              const [hasRow] = stray ? [] : await tx.select({ id: fulfillmentRows.id }).from(fulfillmentRows).where(eq(fulfillmentRows.orderId, orderId)).limit(1)
              if (stray || !hasRow)
                await tx.insert(fulfillmentRows).values({ orderId, itemNo: 1, title: '', size: '', createdBy: actor.id }).onConflictDoNothing()
            }
          }

          // INV-5: tracking người nhập thắng tracking máy đọc lần quét sau.
          const keepManual = prev?.trackingSource === 'manual'
          const next = keepManual
            ? { tracking: prev.tracking, trackingSource: 'manual' as const }
            : { tracking, trackingSource: tracking ? ('auto' as const) : null }
          const values = { fileHash: hash, orderId, review, original, cropped, updatedBy: actor.id, ...next }
          const labelId = prev
            ? (await tx.update(labels).set({ ...values, updatedAt: sql`now()` }).where(eq(labels.id, prev.id)).returning({ id: labels.id }))[0]!.id
            : (await tx.insert(labels).values({ ...values, batchId, fileName, createdBy: actor.id }).returning({ id: labels.id }))[0]!.id
          // PDF đổi (hash khác): file trên Drive đã cũ.
          if (prev) await resetDrive(tx, labelId, [prev.orderId, orderId])

          await tx.insert(auditLog).values({
            actorId: actor.id,
            entity: 'label',
            entityId: labelId,
            field: 'label',
            oldValue: prev ? { fileHash: prev.fileHash, orderId: prev.orderId, tracking: prev.tracking, trackingSource: prev.trackingSource, review: prev.review } : null,
            newValue: { shop, date, fileName, fileHash: hash, orderId, tracking: next.tracking, trackingSource: next.trackingSource, review, stray },
          })
          return { status: (prev ? 'updated' : 'created') as LabelStatus, labelId, stray, ...next }
        })

        log('labels.saved', { user_id: actor.id, label_id: result.labelId, status: result.status, stray: result.stray, tracking_src: result.trackingSource })
        return c.json({ ...result, orderId })
      })

      // E01-REQ-18, 19: nhập tracking tay. Sai định dạng → 400, giữ giá trị cũ.
      .patch('/:id', async (c) => {
        const id = c.req.param('id')
        const body = z.strictObject({ tracking: z.string().max(60) }).safeParse(await c.req.json().catch(() => null))
        if (!body.success) return fail(c, 400, 'INVALID_INPUT', 'Cần gửi tracking.')
        const tracking = normalizeTracking(body.data.tracking)
        if (!tracking) return fail(c, 400, 'INVALID_TRACKING', 'Tracking không đúng định dạng USPS (20 hoặc 22 số) hay UPS (1Z…).')
        if (!isUuid(id)) return fail(c, 404, 'NOT_FOUND', 'Không có label này.')

        const actor = c.get('user')
        const out = await db.transaction(async (tx) => {
          const [prev] = await tx.select({ tracking: labels.tracking, trackingSource: labels.trackingSource, orderId: labels.orderId }).from(labels).where(eq(labels.id, id)).for('update')
          if (!prev) return null
          if (prev.tracking === tracking && prev.trackingSource === 'manual') return { tracking, trackingSource: 'manual' as const }
          await tx.update(labels).set({ tracking, trackingSource: 'manual', updatedBy: actor.id, updatedAt: sql`now()` }).where(eq(labels.id, id))
          // Tracking nằm trong tên file trên Drive.
          if (prev.tracking !== tracking) await resetDrive(tx, id, [prev.orderId])
          await tx.insert(auditLog).values({
            actorId: actor.id,
            entity: 'label',
            entityId: id,
            field: 'tracking',
            oldValue: { tracking: prev.tracking, trackingSource: prev.trackingSource },
            newValue: { tracking, trackingSource: 'manual' },
          })
          return { tracking, trackingSource: 'manual' as const }
        })
        if (!out) return fail(c, 404, 'NOT_FOUND', 'Không có label này.')
        log('labels.tracking', { user_id: actor.id, label_id: id, tracking_src: 'manual' })
        return c.json({ id, ...out })
      })

      // E01-REQ-24: tải PDF 4×6. Mọi người làm fulfill tải được label của mọi lô.
      .get('/:id/cropped', async (c) => {
        const id = c.req.param('id')
        if (!isUuid(id)) return fail(c, 404, 'NOT_FOUND', 'Không có label này.')
        const [row] = await db.select({ fileName: labels.fileName, orderId: labels.orderId, cropped: labels.cropped }).from(labels).where(eq(labels.id, id))
        if (!row) return fail(c, 404, 'NOT_FOUND', 'Không có label này.')
        const name = `${row.orderId ?? row.fileName.replace(/\.pdf$/i, '').replace(/[^\w.-]/g, '_')}-4x6.pdf`
        return c.body(new Uint8Array(row.cropped), 200, {
          'content-type': 'application/pdf',
          'content-disposition': `attachment; filename="${name}"`,
          'cache-control': 'private, no-store',
        })
      })
  )
}

/**
 * Label đổi PDF, tracking hoặc đơn: bỏ file Drive cũ và mở lại việc đồng bộ của các đơn liên quan,
 * để bản sửa lên Drive (story 3.2). Xoá `locked_until`: worker đang chạy việc đó sẽ bỏ kết quả cũ.
 */
async function resetDrive(tx: DbOrTx, labelId: string, orderIds: (string | null)[]) {
  await tx.update(labels).set({ driveFileId: null, driveLink: null, driveOriginalId: null }).where(eq(labels.id, labelId))
  const ids = [...new Set(orderIds.filter((o): o is string => !!o))]
  if (ids.length)
    await tx
      .update(outboxJobs)
      .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()`, lastError: null, lastErrorCode: null, lockedUntil: null, updatedAt: sql`now()` })
      .where(and(eq(outboxJobs.kind, OUTBOX_SYNC), inArray(outboxJobs.orderId, ids)))
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

const labelColumns = {
  id: labels.id,
  batchId: labels.batchId,
  fileName: labels.fileName,
  orderId: labels.orderId,
  fileHash: labels.fileHash,
  tracking: labels.tracking,
  trackingSource: labels.trackingSource,
  review: labels.review,
  driveFileId: labels.driveFileId,
  driveLink: labels.driveLink,
  driveOriginalId: labels.driveOriginalId,
  updatedAt: labels.updatedAt,
}

/** Label của các lô (không kèm byte), cho GET /api/imports. */
export async function labelsOfBatches(db: DbOrTx, batchIds: string[]) {
  return batchIds.length ? db.select(labelColumns).from(labels).where(inArray(labels.batchId, batchIds)) : []
}

/** Label của các đơn (không kèm byte). */
export async function labelsOfOrders(db: DbOrTx, orderIds: string[]) {
  return orderIds.length ? db.select(labelColumns).from(labels).where(inArray(labels.orderId, orderIds)) : []
}

export type LabelInfo = Awaited<ReturnType<typeof labelsOfOrders>>[number]

/**
 * Một đơn một label (E01-REQ-20: bundle dùng chung label của đơn). Một đơn có label ở nhiều lô thì
 * INV-5: label có tracking người nhập thắng; cùng nguồn thì lấy bản cập nhật gần nhất.
 */
export function labelByOrder(list: readonly LabelInfo[]): Map<string, LabelInfo> {
  const byOrder = new Map<string, LabelInfo>()
  const rank = (l: LabelInfo) => (l.trackingSource === 'manual' ? 1 : 0)
  for (const l of list) {
    if (!l.orderId) continue
    const cur = byOrder.get(l.orderId)
    if (!cur || rank(l) > rank(cur) || (rank(l) === rank(cur) && cur.updatedAt < l.updatedAt)) byOrder.set(l.orderId, l)
  }
  return byOrder
}
