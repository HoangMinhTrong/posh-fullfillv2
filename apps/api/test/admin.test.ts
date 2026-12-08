import { auditLog, googleTokens, users } from '@pf/db'
import { decrypt } from '../src/auth/crypto.ts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

async function withAdminAndMember() {
  const t = await setup()
  const admin = await t.login(ADMIN_EMAIL)
  const member = await t.login('member@example.com')
  const memberId = (await json(await t.get('/api/me', member.cookie))).user.id as string
  const adminId = (await json(await t.get('/api/me', admin.cookie))).user.id as string
  return { ...t, admin: admin.cookie, member: member.cookie, memberId, adminId }
}

describe('phân quyền admin', () => {
  it('E05-REQ-09: người làm fulfill gọi lệnh admin → 403 FORBIDDEN', async () => {
    const t = await withAdminAndMember()
    const list = await t.get('/api/admin/users', t.member)
    expect(list.status).toBe(403)
    expect((await json(list)).error.code).toBe('FORBIDDEN')
    const res = await t.patch(`/api/admin/users/${t.memberId}`, { role: 'admin' }, t.member)
    expect(res.status).toBe(403)
    const [m] = await t.db.select().from(users).where(eq(users.id, t.memberId))
    expect(m!.role).toBe('fulfill')
  })

  it('designer gọi lệnh admin → 403', async () => {
    const t = await withAdminAndMember()
    await t.patch(`/api/admin/users/${t.memberId}`, { role: 'designer' }, t.admin)
    expect((await t.get('/api/admin/users', t.member)).status).toBe(403)
  })

  it('E05-REQ-08: người bị khoá → 403 LOCKED ngay request kế tiếp', async () => {
    const t = await withAdminAndMember()
    expect((await t.get('/api/me', t.member)).status).toBe(200)
    const res = await t.patch(`/api/admin/users/${t.memberId}`, { locked: true }, t.admin)
    expect(res.status).toBe(200)
    const after = await t.get('/api/me', t.member)
    expect(after.status).toBe(403)
    expect((await json(after)).error.code).toBe('LOCKED')
  })

  it('E05-REQ-08: người bị khoá đăng nhập lại vẫn bị chặn, không lưu token mới', async () => {
    const t = await withAdminAndMember()
    await t.patch(`/api/admin/users/${t.memberId}`, { locked: true }, t.admin)
    const again = await t.login('member@example.com', 'rt-after-lock')
    expect((await t.get('/api/me', again.cookie)).status).toBe(403)
    const [tok] = await t.db.select().from(googleTokens).where(eq(googleTokens.userId, t.memberId))
    expect(decrypt(tok!.refreshTokenEnc, t.config.tokenKey)).not.toBe('rt-after-lock')
  })
})

describe('E05-REQ-10: admin quản lý người dùng', () => {
  it('danh sách người dùng', async () => {
    const t = await withAdminAndMember()
    const body = await json(await t.get('/api/admin/users', t.admin))
    expect(body.users.map((u: { email: string }) => u.email)).toEqual([ADMIN_EMAIL, 'member@example.com'])
  })

  it('đổi vai trò, tên hiển thị, khoá rồi mở khoá', async () => {
    const t = await withAdminAndMember()
    const res = await t.patch(`/api/admin/users/${t.memberId}`, { role: 'designer', displayName: '  Lan  ' }, t.admin)
    expect(res.status).toBe(200)
    expect((await json(res)).user).toMatchObject({ role: 'designer', displayName: 'Lan' })
    await t.patch(`/api/admin/users/${t.memberId}`, { locked: true }, t.admin)
    await t.patch(`/api/admin/users/${t.memberId}`, { locked: false }, t.admin)
    expect((await t.get('/api/me', t.member)).status).toBe(200)
  })

  it('input sai → 400', async () => {
    const t = await withAdminAndMember()
    for (const body of [{}, { role: 'boss' }, { displayName: '' }, { locked: 'yes' }, { email: 'x@y.z' }]) {
      const res = await t.patch(`/api/admin/users/${t.memberId}`, body, t.admin)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect((await json(res)).error.code).toBe('INVALID_INPUT')
    }
  })

  it('id không có → 404', async () => {
    const t = await withAdminAndMember()
    expect((await t.patch('/api/admin/users/0190a000-0000-7000-8000-000000000000', { locked: true }, t.admin)).status).toBe(404)
    expect((await t.patch('/api/admin/users/not-a-uuid', { locked: true }, t.admin)).status).toBe(404)
  })

  it('admin cuối cùng tự bỏ vai trò admin → 409, vai trò giữ nguyên', async () => {
    const t = await withAdminAndMember()
    const res = await t.patch(`/api/admin/users/${t.adminId}`, { role: 'fulfill' }, t.admin)
    expect(res.status).toBe(409)
    expect((await json(res)).error.code).toBe('LAST_ADMIN')
    const [a] = await t.db.select().from(users).where(eq(users.id, t.adminId))
    expect(a!.role).toBe('admin')
  })

  it('admin cuối cùng tự khoá → 409', async () => {
    const t = await withAdminAndMember()
    const res = await t.patch(`/api/admin/users/${t.adminId}`, { locked: true }, t.admin)
    expect(res.status).toBe(409)
    expect((await t.get('/api/me', t.admin)).status).toBe(200)
  })

  it('còn admin khác thì được tự bỏ quyền', async () => {
    const t = await withAdminAndMember()
    await t.patch(`/api/admin/users/${t.memberId}`, { role: 'admin' }, t.admin)
    const res = await t.patch(`/api/admin/users/${t.adminId}`, { role: 'fulfill' }, t.admin)
    expect(res.status).toBe(200)
  })
})

describe('E05-REQ-11, INV-6: nhật ký', () => {
  it('admin khoá một người → nhật ký có người làm, thời điểm, giá trị cũ, mới', async () => {
    const t = await withAdminAndMember()
    const before = Date.now()
    await t.patch(`/api/admin/users/${t.memberId}`, { locked: true }, t.admin)
    const rows = await t.db.select().from(auditLog).where(eq(auditLog.field, 'locked'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actorId: t.adminId, entity: 'user', entityId: t.memberId, oldValue: false, newValue: true })
    expect(rows[0]!.at.getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  it('một dòng mỗi trường đổi; không đổi gì thì không ghi', async () => {
    const t = await withAdminAndMember()
    const count = async () => (await t.db.select().from(auditLog).where(eq(auditLog.actorId, t.adminId))).length
    const base = await count()
    await t.patch(`/api/admin/users/${t.memberId}`, { role: 'designer', displayName: 'Lan' }, t.admin)
    expect((await count()) - base).toBe(2)
    await t.patch(`/api/admin/users/${t.memberId}`, { role: 'designer' }, t.admin)
    expect((await count()) - base).toBe(2)
  })

  it('bị từ chối thì không ghi nhật ký', async () => {
    const t = await withAdminAndMember()
    const before = (await t.db.select().from(auditLog)).length
    await t.patch(`/api/admin/users/${t.adminId}`, { role: 'fulfill' }, t.admin)
    expect((await t.db.select().from(auditLog)).length).toBe(before)
  })
})
