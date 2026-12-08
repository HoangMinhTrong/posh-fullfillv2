import { ROLES, checkUserPatch, diffUser } from '@pf/core'
import { auditLog, users, type User } from '@pf/db'
import { and, asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'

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
