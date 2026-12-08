import { describe, expect, it } from 'vitest'
import { authorize, checkUserPatch, diffUser, roleOnLogin } from './policy.ts'

const admin = { role: 'admin', locked: false } as const
const fulfill = { role: 'fulfill', locked: false } as const

describe('authorize', () => {
  it('401 khi chưa đăng nhập (E05-REQ-07)', () => {
    expect(authorize(null, 'user')?.status).toBe(401)
    expect(authorize(null, 'admin')?.code).toBe('UNAUTHENTICATED')
  })
  it('403 LOCKED khi bị khoá, kể cả admin (E05-REQ-08)', () => {
    expect(authorize({ ...fulfill, locked: true }, 'user')).toMatchObject({ status: 403, code: 'LOCKED' })
    expect(authorize({ ...admin, locked: true }, 'admin')).toMatchObject({ status: 403, code: 'LOCKED' })
  })
  it('403 FORBIDDEN khi không phải admin gọi lệnh admin (E05-REQ-09, INV-10)', () => {
    expect(authorize(fulfill, 'admin')).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(authorize({ role: 'designer', locked: false }, 'admin')?.code).toBe('FORBIDDEN')
  })
  it('cho phép đúng vai trò', () => {
    expect(authorize(fulfill, 'user')).toBeNull()
    expect(authorize(admin, 'admin')).toBeNull()
  })
  it('nạp đơn: admin và người làm fulfill được, designer 403', () => {
    expect(authorize(fulfill, 'fulfill')).toBeNull()
    expect(authorize(admin, 'fulfill')).toBeNull()
    expect(authorize({ role: 'designer', locked: false }, 'fulfill')).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(authorize({ ...fulfill, locked: true }, 'fulfill')?.code).toBe('LOCKED')
    expect(authorize(null, 'fulfill')?.status).toBe(401)
  })
})

describe('roleOnLogin', () => {
  it('email mới là người làm fulfill (E05-REQ-03)', () => {
    expect(roleOnLogin('a@x.com', 'boss@x.com', null)).toBe('fulfill')
  })
  it('PF_ADMIN_EMAIL là admin, không phân biệt hoa thường (E05-REQ-04)', () => {
    expect(roleOnLogin('Boss@X.com', ' boss@x.com', null)).toBe('admin')
    expect(roleOnLogin('boss@x.com', 'boss@x.com', 'fulfill')).toBe('admin')
  })
  it('giữ vai trò đang có', () => {
    expect(roleOnLogin('d@x.com', 'boss@x.com', 'designer')).toBe('designer')
    expect(roleOnLogin('d@x.com', undefined, 'admin')).toBe('admin')
  })
})

describe('checkUserPatch (E05-REQ-10)', () => {
  it('từ chối admin cuối cùng tự bỏ vai trò', () => {
    expect(checkUserPatch(admin, { role: 'fulfill' }, 1)).toMatchObject({ status: 409, code: 'LAST_ADMIN' })
  })
  it('từ chối khoá admin cuối cùng', () => {
    expect(checkUserPatch(admin, { locked: true }, 1)?.code).toBe('LAST_ADMIN')
  })
  it('cho phép khi còn admin khác', () => {
    expect(checkUserPatch(admin, { role: 'fulfill' }, 2)).toBeNull()
  })
  it('cho phép đổi tên admin cuối cùng và sửa người thường', () => {
    expect(checkUserPatch(admin, { displayName: 'Sếp' }, 1)).toBeNull()
    expect(checkUserPatch(fulfill, { locked: true }, 1)).toBeNull()
  })
})

describe('diffUser', () => {
  it('chỉ trả trường đổi thật', () => {
    expect(diffUser({ role: 'fulfill', locked: false, displayName: 'A' }, { role: 'fulfill', locked: true })).toEqual([
      { field: 'locked', oldValue: false, newValue: true },
    ])
  })
})
