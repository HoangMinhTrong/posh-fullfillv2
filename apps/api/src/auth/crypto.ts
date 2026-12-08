// Mã hoá refresh token Google bằng AES-256-GCM (E05-REQ-05).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

function keyFrom(base64: string) {
  const key = Buffer.from(base64, 'base64')
  if (key.length !== 32) throw new Error('PF_TOKEN_KEY phải là 32 byte base64')
  return key
}

/** Kết quả: `v1.<iv>.<tag>.<ciphertext>` (base64url). */
export function encrypt(plain: string, keyBase64: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFrom(keyBase64), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
}

export function decrypt(sealed: string, keyBase64: string) {
  const [v, iv, tag, data] = sealed.split('.')
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Token mã hoá sai định dạng')
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(keyBase64), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

export const hmac = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('base64url')

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export const randomToken = () => randomBytes(24).toString('base64url')
