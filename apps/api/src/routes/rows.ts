// Sửa ô của Dòng fulfill và ghi sổ dòng sẵn sàng (E03-REQ-01..09, 25). Quy tắc nằm trong `core/ledger`;
// route chỉ đọc, khoá, ghi trong một transaction và ghi nhật ký (AD-4, AD-7, INV-2, INV-5, INV-6, INV-8).
// Không gọi Google trong lúc ghi sổ: `POST /sync` chạy worker outbox (story 3.2) cho việc của chính người gọi.
import {
  EDITABLE_FIELDS,
  MISSING_LABEL,
  MONEY_FIELDS,
  OUTBOX_SYNC,
  TEXT_FIELDS,
  applyEdit,
  completeGeneral,
  missingFields,
  normalizeCloset,
  planLedger,
  type EditableField,
  type GeneralSettings,
  type LedgerOrderInput,
  type MissingKey,
  type RowStatus,
} from '@pf/core'
import { auditLog, fulfillmentRows, importBatches, orders, outboxJobs } from '@pf/db'
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import { SYNC_BUDGET_MS, runSync } from '../jobs/sync.ts'
import { labelByOrder, labelsOfOrders, type LabelInfo } from './labels.ts'
import { lock, readCosts, readSetting, type DbOrTx } from './settings.ts'

const patchSchema = z
  .strictObject({
    ...(Object.fromEntries(TEXT_FIELDS.map((f) => [f, z.string().optional()])) as Record<(typeof TEXT_FIELDS)[number], z.ZodOptional<z.ZodString>>),
    ...(Object.fromEntries(MONEY_FIELDS.map((f) => [f, z.union([z.string().max(30), z.number(), z.null()]).optional()])) as Record<
      (typeof MONEY_FIELDS)[number],
      z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodNull]>>
    >),
  })
  .refine((p) => Object.keys(p).length > 0)

const ledgerSchema = z.strictObject({ batchIds: z.array(z.uuid()).min(1).max(50) })

/** Cột của dòng mà sửa ô và ghi sổ cần. */
export const rowColumns = {
  id: fulfillmentRows.id,
  orderId: fulfillmentRows.orderId,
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
  earning: fulfillmentRows.earning,
  cost: fulfillmentRows.cost,
  sources: fulfillmentRows.sources,
  status: fulfillmentRows.status,
  ledgeredAt: fulfillmentRows.ledgeredAt,
}

/** Closet (chữ thường) → mã acc, từ cài đặt chung lúc đọc (không lưu vào dòng). */
export async function shopCodes(db: DbOrTx): Promise<Map<string, string>> {
  const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)
  return new Map(general.shops.map((s) => [normalizeCloset(s.closet), s.code.trim()]))
}

interface ReadinessInput {
  id: string
  orderId: string
  itemNo: number
  itemCount: number
  shop: string
  placeholder: boolean
  size: string
  color: string
  garmentType: string
  earning: string | null
  status: RowStatus
}

/**
 * E03-REQ-05, 06: ô thiếu của từng dòng và kế hoạch ghi sổ theo đơn.
 * `labels`: một label mỗi đơn (`labelByOrder`).
 */
export function readiness(rows: readonly ReadinessInput[], labels: ReadonlyMap<string, LabelInfo>, codes: ReadonlyMap<string, string>) {
  const missing = new Map<string, MissingKey[]>()
  const byOrder = new Map<string, LedgerOrderInput>()
  for (const r of rows) {
    const l = labels.get(r.orderId)
    const m = missingFields(r, { hasLabel: !!l, tracking: l?.tracking ?? null, shopCode: codes.get(normalizeCloset(r.shop)) ?? null, placeholder: r.placeholder })
    missing.set(r.id, m)
    let o = byOrder.get(r.orderId)
    if (!o) byOrder.set(r.orderId, (o = { orderId: r.orderId, itemCount: r.itemCount, rows: [] }))
    o.rows.push({ id: r.id, status: r.status, missing: m })
  }
  return { missing, plan: planLedger([...byOrder.values()]) }
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

export function rowRoutes(deps: Deps) {
  const { db } = deps
  return (
    new Hono<AppEnv>()
      // E03-REQ-01..04, 25: sửa ô của một dòng. Mỗi ô đổi một dòng nhật ký.
      // Dòng đã ghi sổ: mở lại việc đồng bộ của đơn để worker ghi ô đã đổi ra sheet Team.
      .patch('/:id', async (c) => {
        const id = c.req.param('id')
        const parsed = patchSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return fail(c, 400, 'INVALID_INPUT', `Dữ liệu gửi lên không hợp lệ: chỉ sửa được ${EDITABLE_FIELDS.length} ô của dòng (size, màu, loại áo, …).`)
        if (!isUuid(id)) return fail(c, 404, 'NOT_FOUND', 'Không có dòng này.')
        const actor = c.get('user')

        const out = await db.transaction(async (tx) => {
          // Khoá dòng: hai người sửa cùng lúc, hoặc sửa trong lúc ghi sổ, phải chờ nhau.
          const [row] = await tx.select(rowColumns).from(fulfillmentRows).where(eq(fulfillmentRows.id, id)).for('update')
          if (!row) return { kind: 'not_found' as const }
          const result = applyEdit(row, parsed.data, await readCosts(tx))
          if (!result.ok) return { kind: 'invalid' as const, error: result.error }
          // Dòng đã ghi sổ: không cho xoá ô bắt buộc (size, màu, loại áo, earning dòng 1), kẻo ô trên sheet bị xoá theo.
          if (row.status === 'ledgered') {
            const ctx = { hasLabel: true, tracking: 'x', shopCode: 'x', placeholder: false }
            const before = missingFields(row, ctx)
            const lost = missingFields({ ...result.row, itemNo: row.itemNo }, ctx).find((k) => !before.includes(k))
            if (lost) return { kind: 'invalid' as const, error: `Dòng đã ghi sổ không được để trống ${MISSING_LABEL[lost]}.` }
          }
          if (result.changes.length === 0) return { kind: 'ok' as const, row, changes: [] }
          const next = result.row
          const values = Object.fromEntries(result.changes.map((ch) => [ch.field, next[ch.field]]))
          const [saved] = await tx
            .update(fulfillmentRows)
            .set({ ...values, sources: next.sources })
            .where(eq(fulfillmentRows.id, id))
            .returning(rowColumns)
          // INV-6: người, thời điểm (mặc định), giá trị cũ và mới của từng ô.
          // Tiền ghi số JSON (13.6), như nhật ký giá vốn: Drizzle đọc jsonb chuỗi số thành số.
          const audit = (field: EditableField, v: string | null) => ((MONEY_FIELDS as readonly string[]).includes(field) && v != null ? Number(v) : v)
          await tx.insert(auditLog).values(
            result.changes.map((ch) => ({ actorId: actor.id, entity: 'fulfillment_row', entityId: id, field: ch.field, oldValue: audit(ch.field, ch.oldValue), newValue: audit(ch.field, ch.newValue) })),
          )
          // E03-REQ-25: đến hạn ngay, đếm lại từ đầu; xoá `locked_until` để worker đang chạy việc này bỏ kết quả cũ.
          if (row.status === 'ledgered')
            await tx
              .update(outboxJobs)
              .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()`, lastError: null, lastErrorCode: null, lockedUntil: null, updatedAt: sql`now()` })
              .where(and(eq(outboxJobs.orderId, row.orderId), eq(outboxJobs.kind, OUTBOX_SYNC)))
          return { kind: 'ok' as const, row: saved!, changes: result.changes }
        })

        if (out.kind === 'not_found') return fail(c, 404, 'NOT_FOUND', 'Không có dòng này.')
        if (out.kind === 'invalid') return fail(c, 400, 'INVALID_INPUT', out.error)
        log('rows.edited', { user_id: actor.id, row_id: id, fields: out.changes.map((ch) => ch.field) })
        return c.json({ row: out.row })
      })

      // E03-REQ-06..09: ghi sổ mọi đơn sẵn sàng của các lô. Server tự tính lại, không tin danh sách của trình duyệt.
      .post('/ledger', async (c) => {
        const parsed = ledgerSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return fail(c, 400, 'INVALID_INPUT', 'Cần gửi danh sách lô (batchIds) để ghi sổ.')
        const actor = c.get('user')
        const batchIds = [...new Set(parsed.data.batchIds)]

        const result = await db.transaction(async (tx) => {
          const batches = await tx
            .select({ id: importBatches.id, shop: importBatches.shop, date: importBatches.batchDate })
            .from(importBatches)
            .where(inArray(importBatches.id, batchIds))
            .orderBy(asc(importBatches.shop), asc(importBatches.batchDate))
          // Cùng khoá với nạp orders.json và gửi label của lô: ghi sổ không đụng lần nạp thêm áo. Thứ tự cố định, không kẹt nhau.
          for (const b of batches) await lock(tx, `import:${b.shop}:${b.date}`)
          const ids = batches.map((b) => b.id)
          if (ids.length === 0) return { ledgered: 0, orders: 0, held: [], completed: [] as string[] }

          const ords = await tx
            .select({ orderId: orders.orderId, batchId: orders.batchId, shop: orders.shop, buyer: orders.buyer, itemCount: orders.itemCount, placeholder: orders.placeholder })
            .from(orders)
            .where(inArray(orders.batchId, ids))
          const orderOf = new Map(ords.map((o) => [o.orderId, o]))
          const orderIds = ords.map((o) => o.orderId)
          // Khoá dòng: PATCH cùng lúc phải chờ, để ghi sổ đúng giá trị đã kiểm.
          const rows = orderIds.length
            ? await tx.select(rowColumns).from(fulfillmentRows).where(inArray(fulfillmentRows.orderId, orderIds)).orderBy(asc(fulfillmentRows.orderId), asc(fulfillmentRows.itemNo)).for('update')
            : []
          const labels = labelByOrder(await labelsOfOrders(tx, orderIds))
          const { plan } = readiness(
            rows.map((r) => {
              const o = orderOf.get(r.orderId)!
              return { ...r, itemCount: o.itemCount, shop: o.shop, placeholder: o.placeholder }
            }),
            labels,
            await shopCodes(tx),
          )

          const readyIds = plan.ready.flatMap((o) => o.rowIds)
          const ledgered = readyIds.length
            ? await tx
                .update(fulfillmentRows)
                .set({ status: 'ledgered', ledgeredBy: actor.id, ledgeredAt: sql`now()` })
                .where(and(inArray(fulfillmentRows.id, readyIds), eq(fulfillmentRows.status, 'draft')))
                .returning({ id: fulfillmentRows.id, orderId: fulfillmentRows.orderId })
            : []
          const ledgeredOrders = [...new Set(ledgered.map((r) => r.orderId))]
          // AD-7: một việc đồng bộ mỗi đơn (E03-REQ-08). Đơn đã có việc (áo nạp thêm sau ghi sổ): mở lại việc đó,
          // worker dùng token của người vừa ghi sổ.
          if (ledgeredOrders.length > 0)
            await tx
              .insert(outboxJobs)
              .values(ledgeredOrders.map((orderId) => ({ orderId, kind: OUTBOX_SYNC, createdBy: actor.id })))
              .onConflictDoUpdate({
                target: [outboxJobs.orderId, outboxJobs.kind],
                set: { status: 'pending', attempts: 0, nextAttemptAt: sql`now()`, lastError: null, lastErrorCode: null, lockedUntil: null, createdBy: actor.id, updatedAt: sql`now()` },
              })
          if (ledgered.length > 0)
            await tx
              .insert(auditLog)
              .values(ledgered.map((r) => ({ actorId: actor.id, entity: 'fulfillment_row', entityId: r.id, field: 'status', oldValue: 'draft', newValue: 'ledgered' })))

          // E03-REQ-09: lô vừa hết dòng nháp → ghi mốc ghi sổ của lô.
          const touched = [...new Set(ledgeredOrders.map((id) => orderOf.get(id)!.batchId))]
          const completed: string[] = []
          for (const batchId of touched) {
            const [left] = await tx
              .select({ n: count() })
              .from(fulfillmentRows)
              .innerJoin(orders, eq(orders.orderId, fulfillmentRows.orderId))
              .where(and(eq(orders.batchId, batchId), eq(fulfillmentRows.status, 'draft')))
            if (left!.n > 0) continue
            const [prev] = await tx.select({ ledgeredAt: importBatches.ledgeredAt }).from(importBatches).where(eq(importBatches.id, batchId))
            const [b] = await tx.update(importBatches).set({ ledgeredAt: sql`now()` }).where(eq(importBatches.id, batchId)).returning({ ledgeredAt: importBatches.ledgeredAt })
            await tx.insert(auditLog).values({ actorId: actor.id, entity: 'import_batch', entityId: batchId, field: 'ledgered_at', oldValue: prev?.ledgeredAt ?? null, newValue: b!.ledgeredAt })
            completed.push(batchId)
          }

          const held = plan.held.map((h) => ({ orderId: h.orderId, buyer: orderOf.get(h.orderId)!.buyer, missing: h.missing }))
          return { ledgered: ledgered.length, orders: ledgeredOrders.length, held, completed }
        })

        log('rows.ledgered', { user_id: actor.id, batch_ids: batchIds, rows: result.ledgered, orders: result.orders, held: result.held.length, completed: result.completed })
        return c.json({ ledgered: result.ledgered, orders: result.orders, held: result.held })
      })

      // E03-REQ-10: trình duyệt gọi ngay sau ghi sổ, lặp tới khi `pending = 0`; lịch mỗi phút làm phần còn lại.
      .post('/sync', async (c) => {
        const actor = c.get('user')
        const result = await runSync(deps, { userId: actor.id, deadline: Date.now() + SYNC_BUDGET_MS })
        log('rows.sync', { user_id: actor.id, ...result })
        return c.json(result)
      })
  )
}
