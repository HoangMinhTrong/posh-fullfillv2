// Nạp đơn từ `orders.json` (E01-REQ-06..13). Trình duyệt chỉ gửi nội dung file; server kiểm định dạng,
// tách bundle và chống trùng bằng hàm trong `core`, ghi sổ trong một transaction (AD-3, AD-4, INV-2, INV-6).
// Không gọi Poshmark (INV-7).
import { createHash } from 'node:crypto'
import { OUTBOX_SYNC, SHOP_NAME, completeGeneral, importWindow, parseOrdersFile, planImport, type GeneralSettings, type SkippedOrder } from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, orders, outboxJobs, sheetRowLinks, users, type Db } from '@pf/db'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import { labelByOrder, labelsOfBatches, labelsOfOrders } from './labels.ts'
import { readiness, shopCodes } from './rows.ts'
import { readSetting } from './settings.ts'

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
            // Đơn tạo từ label lạc (E01-REQ-21): orders.json có đơn đó thì điền đơn và dòng trống.
            const ids = plan.orders.map((o) => o.orderId)
            const placeholders = new Set<string>()
            const existing = new Set<string>()
            for (const part of chunks(ids))
              for (const r of await tx.select({ id: orders.orderId, placeholder: orders.placeholder }).from(orders).where(inArray(orders.orderId, part))) {
                existing.add(r.id)
                if (r.placeholder) placeholders.add(r.id)
              }
            // Đơn lạc vừa được điền tính là đơn mới của lô; đơn đã có chỉ nâng item_count thì không.
            newOrders = ids.filter((id) => placeholders.has(id) || !existing.has(id)).length

            // INV-2: khoá DB chặn trùng; nạp lại không tạo đơn hay dòng mới.
            // Đơn đã có: chỉ nâng `item_count` khi extension thêm áo, và điền đơn lạc. Đơn thật không bị sửa gì khác.
            // Chia nhỏ để không vượt giới hạn 65.535 tham số của Postgres khi file có nhiều áo.
            const filled = (col: string) => sql.raw(`case when orders.placeholder then excluded.${col} else orders.${col} end`)
            for (const part of chunks(plan.orders.map((o) => ({ ...o, batchId, shop, createdBy: actor.id }))))
              await tx
                .insert(orders)
                .values(part)
                .onConflictDoUpdate({
                  target: orders.orderId,
                  set: {
                    itemCount: sql`greatest(orders.item_count, excluded.item_count)`,
                    batchId: filled('batch_id'),
                    shop: filled('shop'),
                    buyer: filled('buyer'),
                    title: filled('title'),
                    orderDate: filled('order_date'),
                    price: filled('price'),
                    earning: filled('earning'),
                    placeholder: false,
                  },
                  setWhere: sql`orders.placeholder or orders.item_count < excluded.item_count`,
                })

            const rows = plan.rows.map((r) => ({ ...r, createdBy: actor.id }))
            for (const part of chunks(rows.filter((r) => !placeholders.has(r.orderId))))
              newRows += (await tx.insert(fulfillmentRows).values(part).onConflictDoNothing().returning({ id: fulfillmentRows.id })).length
            // Dòng trống của đơn lạc (`item_no` 1, chưa có tên) được điền; áo thêm của bundle thành dòng mới.
            for (const part of chunks(rows.filter((r) => placeholders.has(r.orderId))))
              newRows += (
                await tx
                  .insert(fulfillmentRows)
                  .values(part)
                  .onConflictDoUpdate({
                    target: [fulfillmentRows.orderId, fulfillmentRows.itemNo],
                    // INV-5: size, earning người đã nhập trên dòng trống thì giữ.
                    set: {
                      title: sql`excluded.title`,
                      size: sql`case when fulfillment_rows.sources ? 'size' then fulfillment_rows.size else excluded.size end`,
                      price: sql`excluded.price`,
                      image: sql`excluded.image`,
                      imageBack: sql`excluded.image_back`,
                      sides: sql`excluded.sides`,
                      earning: sql`case when fulfillment_rows.sources ? 'earning' then fulfillment_rows.earning else excluded.earning end`,
                    },
                    setWhere: sql`fulfillment_rows.title = '' and fulfillment_rows.status = 'draft'`,
                  })
                  .returning({ id: fulfillmentRows.id })
              ).length
          }

          // E03-REQ-09: lô có dòng mới thì chưa ghi sổ hết.
          if (newRows > 0) await tx.update(importBatches).set({ ledgeredAt: null }).where(eq(importBatches.id, batchId))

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
  if (ids.length === 0) return { window, batches: [], rows: [], labels: [] }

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
      color: fulfillmentRows.color,
      garmentType: fulfillmentRows.garmentType,
      printTech: fulfillmentRows.printTech,
      designFront: fulfillmentRows.designFront,
      designBack: fulfillmentRows.designBack,
      mockupFront: fulfillmentRows.mockupFront,
      mockupBack: fulfillmentRows.mockupBack,
      variant: fulfillmentRows.variant,
      note: fulfillmentRows.note,
      cost: fulfillmentRows.cost,
      sources: fulfillmentRows.sources,
      status: fulfillmentRows.status,
      ledgeredBy: fulfillmentRows.ledgeredBy,
      ledgeredAt: fulfillmentRows.ledgeredAt,
      placeholder: orders.placeholder,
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

  // Label của các lô trong cửa sổ, cộng label của đơn đang hiện (đơn có thể có label ở lô khác). Không kèm byte.
  const batchLabels = await labelsOfBatches(db, ids)
  const orderIds = [...new Set(rows.map((r) => r.orderId))]
  const seen = new Set(batchLabels.map((l) => l.id))
  const extra = orderIds.length
    ? (await labelsOfOrders(db, orderIds)).filter((l) => !seen.has(l.id))
    : []
  // Một đơn một label (E01-REQ-20: bundle dùng chung label của đơn).
  const byOrder = labelByOrder([...batchLabels, ...extra])
  // E03-REQ-05, 06: ô thiếu từng dòng; số dòng ghi sổ được của mỗi lô (cả đơn sẵn sàng).
  const { missing, plan } = readiness(rows, byOrder, await shopCodes(db))
  const readyRows = new Set(plan.ready.flatMap((o) => o.rowIds))
  const readyCounts = new Map<string, number>()
  const draftCounts = new Map<string, number>()
  for (const r of rows) {
    if (readyRows.has(r.id)) readyCounts.set(r.batchId, (readyCounts.get(r.batchId) ?? 0) + 1)
    if (r.status === 'draft') draftCounts.set(r.batchId, (draftCounts.get(r.batchId) ?? 0) + 1)
  }
  const heldOrders = new Map(plan.held.map((h) => [h.orderId, h.missing]))
  // E03-REQ-16: trạng thái đồng bộ của đơn đã ghi sổ.
  const ledgeredOrders = [...new Set(rows.filter((r) => r.status === 'ledgered').map((r) => r.orderId))]
  const jobs = new Map(
    (ledgeredOrders.length
      ? await db
          .select({ orderId: outboxJobs.orderId, status: outboxJobs.status, lastError: outboxJobs.lastError, lastErrorCode: outboxJobs.lastErrorCode, createdBy: outboxJobs.createdBy })
          .from(outboxJobs)
          .where(and(eq(outboxJobs.kind, OUTBOX_SYNC), inArray(outboxJobs.orderId, ledgeredOrders)))
      : []
    ).map((j) => [j.orderId, j]),
  )
  // E03-REQ-24: số dòng sheet Team lúc ghi gần nhất của từng dòng.
  const ledgeredIds = rows.filter((r) => r.status === 'ledgered').map((r) => r.id)
  // Chỉ dòng ghi vào sheet + tab đang cài đặt.
  const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)
  const sheetRows = new Map(
    (ledgeredIds.length
      ? await db
          .select({ rowId: sheetRowLinks.rowId, sheetRow: sheetRowLinks.sheetRow, missingAt: sheetRowLinks.missingAt })
          .from(sheetRowLinks)
          .where(and(inArray(sheetRowLinks.rowId, ledgeredIds), eq(sheetRowLinks.sheetId, general.sheetId), eq(sheetRowLinks.tab, general.tabName)))
      : []
    ).map((l) => [l.rowId, l]),
  )
  const syncView = (orderId: string, rowId: string) => {
    const j = jobs.get(orderId)
    if (!j) return null
    // `pending` kèm `error`: lỗi tạm, đang chờ thử lại.
    const state = j.status === 'pending' && j.lastErrorCode === 'relogin' ? 'relogin' : j.status
    const link = sheetRows.get(rowId)
    return {
      state,
      error: j.lastError,
      driveLink: byOrder.get(orderId)?.driveLink ?? null,
      sheetRow: link?.sheetRow ?? null,
      /** E03-REQ-28: dòng sheet đã bị người xoá (đối chiếu không còn thấy metadata). */
      sheetMissing: !!link?.missingAt,
      ledgeredBy: name(j.createdBy),
    }
  }
  const labelView = (l: (typeof batchLabels)[number]) => ({ id: l.id, fileName: l.fileName, tracking: l.tracking, trackingSource: l.trackingSource, review: l.review })

  return {
    window,
    batches: batches.map((b) => {
      const own = batchLabels.filter((l) => l.batchId === b.id)
      return {
        id: b.id,
        shop: b.shop,
        date: b.batchDate,
        fileName: b.fileName,
        extVersion: b.extVersion,
        error: b.error,
        skipped: b.skipped,
        orderCount: orderCounts.get(b.id) ?? 0,
        rowCount: rowCounts.get(b.id) ?? 0,
        /** Dòng nháp ghi sổ được ngay (E03-REQ-05, 06). */
        readyCount: readyCounts.get(b.id) ?? 0,
        draftCount: draftCounts.get(b.id) ?? 0,
        ledgeredAt: b.ledgeredAt,
        labelCount: own.length,
        /** E01-REQ-21: label có tên file không chứa mã đơn, không gắn dòng nào. */
        unmatchedLabels: own.filter((l) => !l.orderId).map((l) => l.fileName),
        importedBy: name(b.importedBy),
        scannedBy: name(b.scannedBy),
        scannedAt: b.scannedAt,
      }
    }),
    rows: rows.map(({ createdBy, ledgeredBy, batchId: _batchId, ...r }) => {
      const l = byOrder.get(r.orderId)
      return {
        ...r,
        createdBy: name(createdBy),
        ledgeredBy: ledgeredBy ? name(ledgeredBy) : null,
        label: l ? labelView(l) : null,
        /** Ô thiếu của dòng (rỗng = dòng đủ ô). */
        missing: missing.get(r.id) ?? [],
        /** Ô thiếu gộp của đơn khi đơn bị giữ (bundle: áo khác thiếu, hoặc chưa nạp đủ áo) (INV-8). */
        orderMissing: r.status === 'draft' ? (heldOrders.get(r.orderId) ?? []) : [],
        /** Đồng bộ Drive + sheet Team của đơn đã ghi sổ; null = dòng nháp. */
        sync: r.status === 'ledgered' ? syncView(r.orderId, r.id) : null,
      }
    }),
    /** Để trình duyệt so SHA-256 và bỏ qua label không đổi (E01-REQ-22). */
    labels: batchLabels.map((l) => {
      const b = batches.find((x) => x.id === l.batchId)!
      return { id: l.id, shop: b.shop, date: b.batchDate, fileName: l.fileName, fileHash: l.fileHash }
    }),
  }
}
