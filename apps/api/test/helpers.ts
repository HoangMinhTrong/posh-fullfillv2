import { randomBytes } from 'node:crypto'
import type { Db } from '@pf/db'
import { createTestDb } from '@pf/db/testing'
import { createApp } from '../src/app.ts'
import type { GoogleOAuth } from '../src/auth/google.ts'

export const ADMIN_EMAIL = 'boss@example.com'

/** Google giả: `code` = `email|refreshToken` (refreshToken rỗng = Google không trả). */
export const fakeGoogle: GoogleOAuth = {
  authUrl: (state, redirectUri) => `https://google.test/auth?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  async exchangeCode(code) {
    const [email = '', refreshToken] = code.split('|')
    if (email === 'fail') throw new Error('boom')
    return { email, emailVerified: true, name: email.split('@')[0]!, refreshToken: refreshToken || undefined, scope: 'drive spreadsheets' }
  },
}

export async function setup() {
  const db: Db = await createTestDb()
  const config = {
    appUrl: 'https://pf.test',
    adminEmail: ADMIN_EMAIL,
    sessionSecret: 'test-secret',
    tokenKey: randomBytes(32).toString('base64'),
  }
  const app = createApp({ db, google: fakeGoogle, config })

  /** Chạy trọn luồng đăng nhập, trả cookie phiên. */
  async function login(email: string, refreshToken = `rt-${email}-${Math.random()}`) {
    const start = await app.request('/api/auth/google')
    const stateCookie = start.headers.get('set-cookie')!.split(';')[0]!
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!
    const res = await app.request(`/api/auth/google/callback?code=${encodeURIComponent(`${email}|${refreshToken}`)}&state=${state}`, {
      headers: { cookie: stateCookie },
    })
    const session = res.headers.getSetCookie().find((c) => c.startsWith('pf_session='))
    return { res, cookie: session?.split(';')[0] ?? '' }
  }

  const get = (path: string, cookie = '') => app.request(path, { headers: { cookie } })
  const patch = (path: string, body: unknown, cookie = '') =>
    app.request(path, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })

  return { app, db, config, login, get, patch }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const json = (res: Response) => res.json() as Promise<any>
