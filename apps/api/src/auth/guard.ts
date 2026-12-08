import { authorize, type Need } from '@pf/core'
import { users } from '@pf/db'
import { eq } from 'drizzle-orm'
import { getCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import type { AppEnv, Deps } from '../env.ts'
import { fail } from '../errors.ts'
import { SESSION_COOKIE, verifySession } from './session.ts'

/** Kiểm phiên, khoá và vai trò ở mỗi request (E05-REQ-07, 08, 09). Đọc DB mỗi lần để khoá có hiệu lực ngay. */
export const guard = ({ db, config }: Deps, need: Need) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const userId = verifySession(getCookie(c, SESSION_COOKIE), config.sessionSecret)
    const user = userId && /^[0-9a-f-]{36}$/.test(userId) ? (await db.select().from(users).where(eq(users.id, userId)))[0] : undefined
    const denial = authorize(user ?? null, need)
    if (denial) return fail(c, denial.status, denial.code, denial.message)
    c.set('user', user!)
    await next()
  })
