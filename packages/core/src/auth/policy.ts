// Quy tắc phân quyền (E05). Hàm thuần, không I/O (AD-13).

export const ROLES = ['admin', 'fulfill', 'designer'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  fulfill: 'Người làm fulfill',
  designer: 'Designer',
}

export interface Principal {
  role: Role
  locked: boolean
}

/** `fulfill` = admin hoặc người làm fulfill (nạp đơn); designer không được. */
export type Need = 'user' | 'fulfill' | 'admin'

export interface Denial {
  status: 401 | 403 | 409
  code: 'UNAUTHENTICATED' | 'LOCKED' | 'FORBIDDEN' | 'LAST_ADMIN'
  message: string
}

const DENY = {
  unauthenticated: { status: 401, code: 'UNAUTHENTICATED', message: 'Bạn chưa đăng nhập hoặc phiên đã hết hạn.' },
  locked: { status: 403, code: 'LOCKED', message: 'Tài khoản của bạn đã bị khoá. Liên hệ admin.' },
  forbidden: { status: 403, code: 'FORBIDDEN', message: 'Chỉ admin được làm việc này.' },
  notFulfill: { status: 403, code: 'FORBIDDEN', message: 'Chỉ admin và người làm fulfill được nạp đơn.' },
  lastAdmin: { status: 409, code: 'LAST_ADMIN', message: 'Phải còn ít nhất một admin chưa bị khoá.' },
} as const satisfies Record<string, Denial>

/** E05-REQ-07, 08, 09: null = cho phép. */
export function authorize(user: Principal | null, need: Need): Denial | null {
  if (!user) return DENY.unauthenticated
  if (user.locked) return DENY.locked
  if (need === 'admin' && user.role !== 'admin') return DENY.forbidden
  if (need === 'fulfill' && user.role === 'designer') return DENY.notFulfill
  return null
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

/** E05-REQ-03, 04: vai trò sau lần đăng nhập này. `existing` = vai trò đang có, null nếu email mới. */
export function roleOnLogin(email: string, adminEmail: string | undefined, existing: Role | null): Role {
  if (adminEmail && normalizeEmail(email) === normalizeEmail(adminEmail)) return 'admin'
  return existing ?? 'fulfill'
}

export interface UserPatch {
  displayName?: string
  role?: Role
  locked?: boolean
}

const isActiveAdmin = (p: Principal) => p.role === 'admin' && !p.locked

/**
 * E05-REQ-10: từ chối thay đổi làm số admin chưa khoá về 0.
 * `activeAdminCount` = số admin chưa khoá trước thay đổi (tính cả `target`).
 */
export function checkUserPatch(target: Principal, patch: UserPatch, activeAdminCount: number): Denial | null {
  const after: Principal = { role: patch.role ?? target.role, locked: patch.locked ?? target.locked }
  if (isActiveAdmin(target) && !isActiveAdmin(after) && activeAdminCount <= 1) return DENY.lastAdmin
  return null
}

/** Các trường thật sự đổi, để ghi nhật ký (E05-REQ-11). */
export function diffUser<T extends Record<string, unknown>>(before: T, patch: Partial<T>) {
  const changes: { field: keyof T & string; oldValue: unknown; newValue: unknown }[] = []
  for (const key of Object.keys(patch) as (keyof T & string)[]) {
    const next = patch[key]
    if (next !== undefined && next !== before[key]) changes.push({ field: key, oldValue: before[key], newValue: next })
  }
  return changes
}
