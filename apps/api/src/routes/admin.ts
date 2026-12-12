import { OUTBOX_SYNC, ROLES, checkUserPatch, completeGeneral, diffUser, importWindow, type GeneralSettings } from '@pf/core'
import { auditLog, importBatches, outboxJobs, reconcileRuns, sheetRowLinks, users, type User } from '@pf/db'
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'
import { readSetting } from './settings.ts'

/** Dạng Người dùng trả cho trình duyệt. Không bao giờ kèm token (E05-REQ-05). */
export const publicUser = (u: User) => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  locked: u.locked,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt,
})

const patchSchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80).optional(),
    role: z.enum(ROLES).optional(),
    locked: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'Không có gì để đổi')

class Refused extends Error {
  constructor(public denial: { status: 404 | 409; code: string; message: string }) {
    super(denial.code)
  }
}

export function adminRoutes({ db }: Deps) {
  return new Hono<AppEnv>()
    // E03-REQ-29, OKR-4: tình trạng đồng bộ cho admin.
    .get('/sync-health', async (c) => {
      const failed = await db
        .select({ error: outboxJobs.lastError, n: count() })
        .from(outboxJobs)
        .where(and(eq(outboxJobs.kind, OUTBOX_SYNC), eq(outboxJobs.status, 'failed')))
        .groupBy(outboxJobs.lastError)
      // Như màn hình nạp và việc đối chiếu: chỉ link của sheet + tab đang cài đặt, đồng bộ trong 60 ngày.
      const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)
      const [missing] = await db
        .select({ n: count() })
        .from(sheetRowLinks)
        .where(
          and(
            isNotNull(sheetRowLinks.missingAt),
            eq(sheetRowLinks.sheetId, general.sheetId),
            eq(sheetRowLinks.tab, general.tabName),
            gte(sheetRowLinks.syncedAt, sql`now() - interval '60 days'`),
          ),
        )
      // Đầu ngày hôm nay theo giờ VN (UTC+7).
      const todayStart = new Date(`${importWindow(new Date())[0]}T00:00:00+07:00`)
      const pulled = (since: Date) =>
        db
          .select({ n: count() })
          .from(auditLog)
          .where(and(sql`${auditLog.newValue}->>'via' = 'sheet'`, gte(auditLog.at, since)))
          .then((r) => r[0]!.n)
      const window = importWindow(new Date())
      const unledgered = await db
        .select({ shop: importBatches.shop, date: importBatches.batchDate })
        .from(importBatches)
        .where(and(inArray(importBatches.batchDate, window), isNull(importBatches.ledgeredAt)))
        .orderBy(desc(importBatches.batchDate), asc(importBatches.shop))
      const [lastRun] = await db.select().from(reconcileRuns).orderBy(desc(reconcileRuns.startedAt)).limit(1)
      return c.json({
        failedJobs: { count: failed.reduce((a, f) => a + f.n, 0), reasons: failed.map((f) => ({ error: f.error ?? '', count: f.n })) },
        missingRows: missing!.n,
        pulledToday: await pulled(todayStart),
        pulled7Days: await pulled(new Date(Date.now() - 7 * 86_400_000)),
        unledgeredBatches: unledgered,
        lastReconcile: lastRun
          ? { startedAt: lastRun.startedAt, finishedAt: lastRun.finishedAt, rowsChecked: lastRun.rowsChecked, cellsPulled: lastRun.cellsPulled, rowsMissing: lastRun.rowsMissing, error: lastRun.error }
          : null,
      })
    })
    .get('/users', async (c) => {
      const rows = await db.select().from(users).orderBy(asc(users.createdAt))
      return c.json({ users: rows.map(publicUser) })
    })
    // E05-REQ-10, 11: sửa vai trò, tên, khoá; ghi nhật ký trong cùng transaction.
    .patch('/users/:id', async (c) => {
      const id = c.req.param('id')
      if (!z.uuid().safeParse(id).success) return fail(c, 404, 'NOT_FOUND', 'Không tìm thấy người dùng.')
      const parsed = patchSchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) return fail(c, 400, 'INVALID_INPUT', 'Dữ liệu gửi lên không hợp lệ.')
      const actor = c.get('user')

      try {
        const updated = await db.transaction(async (tx) => {
          // Khoá các dòng admin đang hoạt động để hai admin không cùng lúc hạ nhau.
          const activeAdmins = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.role, 'admin'), eq(users.locked, false)))
            .for('update')
          const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update')
          if (!target) throw new Refused({ status: 404, code: 'NOT_FOUND', message: 'Không tìm thấy người dùng.' })
          const denial = checkUserPatch(target, parsed.data, activeAdmins.length)
          if (denial) throw new Refused(denial as Refused['denial'])

          const changes = diffUser(target, parsed.data)
          if (changes.length === 0) return target
          const [u] = await tx.update(users).set(parsed.data).where(eq(users.id, id)).returning()
          await tx.insert(auditLog).values(
            changes.map((ch) => ({ actorId: actor.id, entity: 'user', entityId: id, field: ch.field, oldValue: ch.oldValue, newValue: ch.newValue })),
          )
          log('admin.user_updated', { user_id: actor.id, target_id: id, fields: changes.map((ch) => ch.field) })
          return u!
        })
        return c.json({ user: publicUser(updated) })
      } catch (e) {
        if (e instanceof Refused) return fail(c, e.denial.status, e.denial.code, e.denial.message)
        throw e
      }
    })
}
