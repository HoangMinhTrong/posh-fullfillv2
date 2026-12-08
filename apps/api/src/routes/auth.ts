import { normalizeEmail, roleOnLogin } from '@pf/core'
import { auditLog, googleTokens, outboxJobs, users } from '@pf/db'
import { and, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { encrypt, randomToken, safeEqual } from '../auth/crypto.ts'
import { SESSION_COOKIE, SESSION_MAX_AGE, STATE_COOKIE, signSession } from '../auth/session.ts'
import type { AppEnv, Deps } from '../env.ts'
import { log } from '../errors.ts'

export function authRoutes({ db, google, config }: Deps) {
  const redirectUri = `${config.appUrl}/api/auth/google/callback`
  const secure = config.appUrl.startsWith('https://')
  const back = (error: string) => `${config.appUrl}/login?error=${error}`

  return new Hono<AppEnv>()
    // E05-REQ-01: mở đăng nhập Google, xin quyền Drive + Sheets cùng lúc.
    .get('/google', (c) => {
      const state = randomToken()
      setCookie(c, STATE_COOKIE, state, { httpOnly: true, secure, sameSite: 'Lax', path: '/api/auth', maxAge: 600 })
      return c.redirect(google.authUrl(state, redirectUri))
    })
    .get('/google/callback', async (c) => {
      const { code, state, error } = c.req.query()
      const expected = getCookie(c, STATE_COOKIE)
      deleteCookie(c, STATE_COOKIE, { path: '/api/auth', secure })
      // E05-REQ-02: Google từ chối (thường do email chưa trong Test users) hoặc state sai.
      if (error) return c.redirect(back('access_denied'))
      if (!code || !state || !expected || !safeEqual(state, expected)) return c.redirect(back('state'))

      let id
      try {
        id = await google.exchangeCode(code, redirectUri)
      } catch (e) {
        log('auth.exchange_failed', { message: (e as Error).message })
        return c.redirect(back('google'))
      }
      if (!id.emailVerified) return c.redirect(back('access_denied'))
      const email = normalizeEmail(id.email)

      let user
      try {
        user = await db.transaction(async (tx) => {
          const [existing] = await tx.select().from(users).where(eq(users.email, email)).for('update')
          const role = roleOnLogin(email, config.adminEmail, existing?.role ?? null)
          let u
          if (!existing) {
            // E05-REQ-03, 04: người mới là fulfill, trừ PF_ADMIN_EMAIL.
            ;[u] = await tx.insert(users).values({ email, displayName: id.name, role, lastLoginAt: new Date() }).returning()
            await tx.insert(auditLog).values({ actorId: u!.id, entity: 'user', entityId: u!.id, field: 'created', newValue: { email, role } })
          } else {
            ;[u] = await tx.update(users).set({ role, lastLoginAt: new Date() }).where(eq(users.id, existing.id)).returning()
            if (role !== existing.role)
              await tx.insert(auditLog).values({ actorId: existing.id, entity: 'user', entityId: existing.id, field: 'role', oldValue: existing.role, newValue: role })
          }
          // E05-REQ-05, 06: một dòng token mỗi người, token mới thay token cũ. Người bị khoá không được lưu token.
          if (id.refreshToken && !u!.locked) {
            const values = { userId: u!.id, refreshTokenEnc: encrypt(id.refreshToken, config.tokenKey), scope: id.scope, updatedAt: new Date() }
            await tx
              .insert(googleTokens)
              .values(values)
              .onConflictDoUpdate({ target: googleTokens.userId, set: { refreshTokenEnc: values.refreshTokenEnc, scope: values.scope, updatedAt: sql`now()` } })
            // E03-REQ-12: việc đang chờ người này đăng nhập lại → đến hạn ngay.
            await tx
              .update(outboxJobs)
              .set({ nextAttemptAt: sql`now()`, updatedAt: sql`now()` })
              .where(and(eq(outboxJobs.createdBy, u!.id), eq(outboxJobs.status, 'pending'), eq(outboxJobs.lastErrorCode, 'relogin')))
          }
          return u!
        })
      } catch (e) {
        const cause = (e as { cause?: { code?: string } }).cause
        log('auth.save_failed', { error: (e as Error).name, pg_code: cause?.code })
        return c.redirect(back('server'))
      }

      log('auth.login', { user_id: user.id, new_refresh_token: !!id.refreshToken })
      setCookie(c, SESSION_COOKIE, signSession(user.id, config.sessionSecret), {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/',
        maxAge: SESSION_MAX_AGE,
      })
      return c.redirect(`${config.appUrl}/`)
    })
    .post('/logout', (c) => {
      deleteCookie(c, SESSION_COOKIE, { path: '/', secure })
      return c.body(null, 204)
    })
}
