import { auditLog, googleTokens, users } from '@pf/db'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { decrypt } from '../src/auth/crypto.ts'
import { signSession } from '../src/auth/session.ts'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

describe('đăng nhập Google', () => {
  it('E05-REQ-01: chuyển sang Google kèm state và cookie state', async () => {
    const { app } = await setup()
    const res = await app.request('/api/auth/google')
    expect(res.status).toBe(302)
    const loc = new URL(res.headers.get('location')!)
    expect(loc.searchParams.get('state')).toBeTruthy()
    expect(loc.searchParams.get('redirect_uri')).toBe('https://pf.test/api/auth/google/callback')
    expect(res.headers.get('set-cookie')).toMatch(/pf_oauth_state=.*HttpOnly/i)
  })

  it('E05-REQ-01: URL Google thật xin drive + spreadsheets, offline, consent', async () => {
    const { googleOAuth } = await import('../src/auth/google.ts')
    const url = new URL(googleOAuth('cid', 'secret').authUrl('s', 'https://pf.test/cb'))
    const scope = url.searchParams.get('scope')!
    expect(scope).toContain('https://www.googleapis.com/auth/drive')
    expect(scope).toContain('https://www.googleapis.com/auth/spreadsheets')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
  })

  it('E05-REQ-02: Google trả lỗi → về trang đăng nhập với error, không tạo người dùng', async () => {
    const { app, db } = await setup()
    const res = await app.request('/api/auth/google/callback?error=access_denied')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://pf.test/login?error=access_denied')
    expect(await db.select().from(users)).toHaveLength(0)
  })

  it('E05-REQ-02: state sai → từ chối', async () => {
    const { app, db } = await setup()
    const res = await app.request('/api/auth/google/callback?code=a@x.com|rt&state=abc', { headers: { cookie: 'pf_oauth_state=xyz' } })
    expect(res.headers.get('location')).toBe('https://pf.test/login?error=state')
    expect(await db.select().from(users)).toHaveLength(0)
  })

  it('Google lỗi khi đổi code → về trang đăng nhập', async () => {
    const { login } = await setup()
    const { res, cookie } = await login('fail')
    expect(res.headers.get('location')).toBe('https://pf.test/login?error=google')
    expect(cookie).toBe('')
  })

  it('DB lỗi khi lưu đăng nhập → về trang đăng nhập, log không lộ email hay token', async () => {
    const { login, db } = await setup()
    await db.execute(sql`drop table google_tokens`)
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { res, cookie } = await login('leak@example.com', 'rt-LEAK')
    const logged = spy.mock.calls.flat().join('\n')
    spy.mockRestore()
    expect(res.headers.get('location')).toBe('https://pf.test/login?error=server')
    expect(cookie).toBe('')
    expect(logged).toContain('auth.save_failed')
    expect(logged).not.toMatch(/leak@example\.com|rt-LEAK|v1\./)
  })

  it('E05-REQ-03: email mới là người làm fulfill, có nhật ký tạo', async () => {
    const { login, get, db } = await setup()
    const { res, cookie } = await login('Member@Example.com')
    expect(res.headers.get('location')).toBe('https://pf.test/')
    const me = await json(await get('/api/me', cookie))
    expect(me.user).toMatchObject({ email: 'member@example.com', role: 'fulfill', locked: false })
    const logs = await db.select().from(auditLog)
    expect(logs).toMatchObject([{ field: 'created', entityId: me.user.id, actorId: me.user.id }])
  })

  it('E05-REQ-04: PF_ADMIN_EMAIL là admin', async () => {
    const { login, get } = await setup()
    const { cookie } = await login(ADMIN_EMAIL.toUpperCase())
    expect((await json(await get('/api/me', cookie))).user.role).toBe('admin')
  })

  it('E05-REQ-05, 06: đăng nhập hai lần → đúng một token, mã hoá, là token mới', async () => {
    const { login, db, config } = await setup()
    await login('a@example.com', 'rt-old')
    await login('a@example.com', 'rt-new')
    const rows = await db.select().from(googleTokens)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.refreshTokenEnc).not.toContain('rt-new')
    expect(decrypt(rows[0]!.refreshTokenEnc, config.tokenKey)).toBe('rt-new')
  })

  it('E05-REQ-06: Google không trả refresh token → giữ token cũ', async () => {
    const { login, db, config } = await setup()
    await login('a@example.com', 'rt-old')
    await login('a@example.com', '')
    const rows = await db.select().from(googleTokens)
    expect(rows).toHaveLength(1)
    expect(decrypt(rows[0]!.refreshTokenEnc, config.tokenKey)).toBe('rt-old')
  })

  it('E05-REQ-05: không response nào chứa token', async () => {
    const { login, get } = await setup()
    const { cookie } = await login(ADMIN_EMAIL, 'rt-SECRET-123')
    for (const path of ['/api/me', '/api/admin/users']) {
      const body = await (await get(path, cookie)).text()
      expect(body).not.toMatch(/rt-SECRET-123|refresh|token/i)
    }
  })

  it('cookie phiên httpOnly, Secure, SameSite=Lax', async () => {
    const { login } = await setup()
    const { res } = await login('a@example.com')
    const raw = res.headers.getSetCookie().find((c) => c.startsWith('pf_session='))!
    expect(raw).toMatch(/HttpOnly/i)
    expect(raw).toMatch(/Secure/i)
    expect(raw).toMatch(/SameSite=Lax/i)
  })

  it('đăng xuất xoá cookie', async () => {
    const { app } = await setup()
    const res = await app.request('/api/auth/logout', { method: 'POST' })
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/pf_session=;.*Max-Age=0/i)
  })
})

describe('E05-REQ-07: 401 khi không có phiên hợp lệ', () => {
  it.each([
    ['không cookie', ''],
    ['chữ ký sai', 'pf_session=0190a000-0000-7000-8000-000000000000.9999999999.bad'],
    ['rác', 'pf_session=abc'],
  ])('%s', async (_, cookie) => {
    const { get } = await setup()
    for (const path of ['/api/me', '/api/admin/users']) {
      const res = await get(path, cookie)
      expect(res.status).toBe(401)
      expect(await json(res)).toEqual({ error: { code: 'UNAUTHENTICATED', message: expect.any(String) } })
    }
  })

  it('phiên hết hạn', async () => {
    const { get, login, db, config } = await setup()
    await login('a@example.com')
    const [u] = await db.select().from(users)
    const old = signSession(u!.id, config.sessionSecret, Date.now() - 31 * 24 * 3600 * 1000)
    expect((await get('/api/me', `pf_session=${old}`)).status).toBe(401)
  })

  it('người dùng đã bị xoá khỏi DB', async () => {
    const { get, login, db } = await setup()
    const { cookie } = await login('a@example.com')
    await db.delete(auditLog)
    await db.delete(users).where(eq(users.email, 'a@example.com'))
    expect((await get('/api/me', cookie)).status).toBe(401)
  })
})
