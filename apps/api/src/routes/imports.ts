// Nạp đơn từ `orders.json` (E01-REQ-06..13). Trình duyệt chỉ gửi nội dung file; server kiểm định dạng,
// tách bundle và chống trùng bằng hàm trong `core`, ghi sổ trong một transaction (AD-3, AD-4, INV-2, INV-6).
// Không gọi Poshmark (INV-7).
import { createHash } from 'node:crypto'
import { SHOP_NAME, importWindow, parseOrdersFile, planImport, type SkippedOrder } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, orders, users, type Db } from '@pf/db'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'

/** Nội dung `orders.json` lớn nhất nhận (khoảng 2.000 đơn). Vercel nhận thân request tới 4,5 MB. */
const MAX_CONTENT = 3_000_000

const importSchema = z.strictObject({
  shop: z.string().trim().toLowerCase().regex(SHOP_NAME),
  date: z.iso.date(),
  fileName: z.string().trim().min(1).max(300),
  content: z.string().max(MAX_CONTENT),
})

export type ImportStatus = 'created' | 'updated' | 'unchanged' | 'error'

const CHUNK = 500
const chunks = <T,>(list: T[]): T[][] => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK))

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export function importRoutes({ db }: Deps) {
  return (
    new Hono<AppEnv>()
      // Lô và dòng của cửa sổ ngày (hôm nay, hôm qua, hôm kia theo giờ VN).
      .get('/', async (c) => c.json(await readWindow(db, importWindow(new Date()))))

      // Nạp một `orders.json`. File hỏng vẫn trả 200 kèm lỗi của lô (E01-REQ-10).
      .post('/', async (c) => {
        const parsed = importSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return fail(c, 400, 'INVALID_INPUT', 'Dữ liệu gửi lên không hợp lệ: cần shop, ngày, tên file và nội dung orders.json.')
        const { shop, date, fileName, content } = parsed.data
        if (!importWindow(new Date()).includes(date))
          return fail(c, 400, 'OUT_OF_WINDOW', 'Chỉ nạp được thư mục của hôm nay, hôm qua và hôm kia.')

        const actor = c.get('user')
        const hash = sha256(content)
        const file = parseOrdersFile(content)
        const plan = file.ok ? planImport(file.file) : null
        const error = file.ok ? null : `${fileName}: ${file.error}`

        const result = await db.transaction(async (tx) => {
          // Hai máy nạp cùng lô cùng lúc: chờ nhau, để so hash và đếm dòng mới đúng.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${shop}:${date}`}))`)
          const [prev] = await tx
            .select()
            .from(importBatches)
            .where(and(eq(importBatches.shop, shop), eq(importBatches.batchDate, date)))
          if (prev && prev.fileHash === hash)
            return { status: (prev.error ? 'error' : 'unchanged') as ImportStatus, batchId: prev.id, newOrders: 0, newRows: 0 }

          // Đơn chưa có label lần này nhưng đã nạp trước đó (có dòng) thì không tính là bị bỏ.
          let skipped: SkippedOrder[] = prev?.skipped ?? []
          if (plan) {
            const ids = plan.skipped.map((s) => s.orderId)
            const known = ids.length ? new Set((await tx.select({ id: orders.orderId }).from(orders).where(inArray(orders.orderId, ids))).map((r) => r.id)) : new Set()
            skipped = plan.skipped.filter((s) => !known.has(s.orderId))
          }

          const batchFields = { fileName, fileHash: hash, extVersion: file.ok ? file.file.extVersion : (prev?.extVersion ?? null), error, skipped, scannedBy: actor.id }
          const batchId = prev
            ? (await tx.update(importBatches).set({ ...batchFields, scannedAt: sql`now()` }).where(eq(importBatches.id, prev.id)).returning({ id: importBatches.id }))[0]!.id
            : (await tx.insert(importBatches).values({ ...batchFields, shop, batchDate: date, importedBy: actor.id }).returning({ id: importBatches.id }))[0]!.id

          let newOrders = 0
          let newRows = 0
          if (plan && plan.orders.length > 0) {
            // INV-2: khoá DB chặn trùng; nạp lại không tạo đơn hay dòng mới.
            // Chia nhỏ để không vượt giới hạn 65.535 tham số của Postgres khi file có nhiều áo.
            for (const part of chunks(plan.orders.map((o) => ({ ...o, batchId, shop, createdBy: actor.id }))))
              newOrders += (await tx.insert(orders).values(part).onConflictDoNothing().returning({ id: orders.orderId })).length
            for (const part of chunks(plan.rows.map((r) => ({ ...r, createdBy: actor.id }))))
              newRows += (await tx.insert(fulfillmentRows).values(part).onConflictDoNothing().returning({ id: fulfillmentRows.id })).length
          }

          // INV-6: một dòng nhật ký cho mỗi lần nạp có thay đổi.
          await tx.insert(auditLog).values({
            actorId: actor.id,
            entity: 'import_batch',
            entityId: batchId,
            field: 'import',
            oldValue: prev ? { fileHash: prev.fileHash, error: prev.error, skipped: prev.skipped.length } : null,
            newValue: { shop, date, fileName, fileHash: hash, error, newOrders, newRows, skipped: skipped.length },
          })
          const status: ImportStatus = error ? 'error' : prev ? 'updated' : 'created'
          return { status, batchId, newOrders, newRows }
        })

        log('imports.scanned', { user_id: actor.id, batch_id: result.batchId, status: result.status, new_orders: result.newOrders, new_rows: result.newRows })
        return c.json({ ...result, error })
      })
  )
}

async function readWindow(db: Db, window: string[]) {
  const people = new Map((await db.select({ id: users.id, name: users.displayName }).from(users)).map((u) => [u.id, u.name]))
  const name = (id: string) => people.get(id) ?? ''

  const batches = await db
    .select()
    .from(importBatches)
    .where(inArray(importBatches.batchDate, window))
    .orderBy(desc(importBatches.batchDate), asc(importBatches.shop))
  const ids = batches.map((b) => b.id)
  if (ids.length === 0) return { window, batches: [], rows: [] }

  const orderCounts = new Map(
    (await db.select({ id: orders.batchId, n: count() }).from(orders).where(inArray(orders.batchId, ids)).groupBy(orders.batchId)).map((r) => [r.id, r.n]),
  )
  const rows = await db
    .select({
      id: fulfillmentRows.id,
      orderId: fulfillmentRows.orderId,
      itemNo: fulfillmentRows.itemNo,
      itemCount: orders.itemCount,
      batchId: orders.batchId,
      shop: orders.shop,
      date: importBatches.batchDate,
      buyer: orders.buyer,
      title: fulfillmentRows.title,
      size: fulfillmentRows.size,
      price: fulfillmentRows.price,
      earning: fulfillmentRows.earning,
      image: fulfillmentRows.image,
      sides: fulfillmentRows.sides,
      createdBy: fulfillmentRows.createdBy,
      createdAt: fulfillmentRows.createdAt,
    })
    .from(fulfillmentRows)
    .innerJoin(orders, eq(orders.orderId, fulfillmentRows.orderId))
    .innerJoin(importBatches, eq(importBatches.id, orders.batchId))
    .where(inArray(orders.batchId, ids))
    .orderBy(desc(importBatches.batchDate), asc(orders.shop), asc(orders.createdAt), asc(orders.orderId), asc(fulfillmentRows.itemNo))
  const rowCounts = new Map<string, number>()
  for (const r of rows) rowCounts.set(r.batchId, (rowCounts.get(r.batchId) ?? 0) + 1)

  return {
    window,
    batches: batches.map((b) => ({
      id: b.id,
      shop: b.shop,
      date: b.batchDate,
      fileName: b.fileName,
      extVersion: b.extVersion,
      error: b.error,
      skipped: b.skipped,
      orderCount: orderCounts.get(b.id) ?? 0,
      rowCount: rowCounts.get(b.id) ?? 0,
      importedBy: name(b.importedBy),
      scannedBy: name(b.scannedBy),
      scannedAt: b.scannedAt,
    })),
    rows: rows.map(({ createdBy, batchId: _batchId, ...r }) => ({ ...r, createdBy: name(createdBy) })),
  }
}
