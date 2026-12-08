// Cookie phiên ký HMAC: `<userId>.<hết hạn giây>.<chữ ký>`. Không lưu phiên trong DB;
// mỗi request vẫn đọc bảng users để kiểm khoá và vai trò.
import { hmac, safeEqual } from './crypto.ts'

export const SESSION_COOKIE = 'pf_session'
export const STATE_COOKIE = 'pf_oauth_state'
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30 // 30 ngày

export function signSession(userId: string, secret: string, now = Date.now()) {
  const exp = Math.floor(now / 1000) + SESSION_MAX_AGE
  const body = `${userId}.${exp}`
  return `${body}.${hmac(body, secret)}`
}

/** Trả userId nếu chữ ký đúng và chưa hết hạn. */
export function verifySession(value: string | undefined, secret: string, now = Date.now()): string | null {
  if (!value) return null
  const parts = value.split('.')
  if (parts.length !== 3) return null
  const [userId, exp, sig] = parts as [string, string, string]
  if (!safeEqual(sig, hmac(`${userId}.${exp}`, secret))) return null
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 <= now) return null
  return userId
}
