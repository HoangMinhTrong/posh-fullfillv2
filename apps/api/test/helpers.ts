import { randomBytes } from 'node:crypto'
import type { Db } from '@pf/db'
import { createTestDb } from '@pf/db/testing'
import { createApp } from '../src/app.ts'
import { SheetsError, type SheetsFailure, type SheetsReader } from '../src/adapters/sheets.ts'
import { GoogleAuthError, type GoogleOAuth } from '../src/auth/google.ts'

export const ADMIN_EMAIL = 'boss@example.com'

/** Google giả: `code` = `email|refreshToken` (refreshToken rỗng = Google không trả). */
export const fakeGoogle: GoogleOAuth = {
  authUrl: (state, redirectUri) => `https://google.test/auth?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  async exchangeCode(code) {
    const [email = '', refreshToken] = code.split('|')
    if (email === 'fail') throw new Error('boom')
    return { email, emailVerified: true, name: email.split('@')[0]!, refreshToken: refreshToken || undefined, scope: 'drive spreadsheets' }
  },
  async accessToken(refreshToken) {
    if (refreshToken.includes('expired')) throw new GoogleAuthError('invalid_grant')
    return `at-${refreshToken}`
  },
}

/**
 * Sheets giả: `tabs[sheetId][tab]` = dòng tiêu đề. Sheet không có → `sheet_not_found`, tab không có → `tab_not_found`.
 * `failNext` buộc lần gọi kế tiếp lỗi. `calls` ghi lại mọi lần gọi để kiểm chỉ có lệnh đọc.
 */
export function fakeSheets(google: GoogleOAuth = fakeGoogle) {
  const state = {
    tabs: {} as Record<string, Record<string, string[]>>,
    failNext: null as SheetsFailure | null,
    calls: [] as { refreshToken: string; sheetId: string; tab: string }[],
  }
  const reader: SheetsReader = {
    async readHeaderRow(refreshToken, sheetId, tab) {
      state.calls.push({ refreshToken, sheetId, tab })
      try {
        await google.accessToken(refreshToken)
      } catch (e) {
        throw new SheetsError(e instanceof GoogleAuthError ? 'relogin' : 'unavailable')
      }
      if (state.failNext) {
        const reason = state.failNext
        state.failNext = null
        throw new SheetsError(reason)
      }
      const sheet = state.tabs[sheetId]
      if (!sheet) throw new SheetsError('sheet_not_found')
      const row = sheet[tab]
      if (!row) throw new SheetsError('tab_not_found')
      return [...row]
    },
  }
  return { reader, state }
}

export async function setup() {
  const db: Db = await createTestDb()
  const config = {
    appUrl: 'https://pf.test',
    adminEmail: ADMIN_EMAIL,
    sessionSecret: 'test-secret',
    tokenKey: randomBytes(32).toString('base64'),
  }
  const sheets = fakeSheets()
  const app = createApp({ db, google: fakeGoogle, sheets: sheets.reader, config })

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
  const send = (method: string) => (path: string, body: unknown, cookie = '') =>
    app.request(path, { method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const patch = send('PATCH')
  const put = send('PUT')
  const post = send('POST')

  return { app, db, config, sheets: sheets.state, login, get, patch, put, post }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const json = (res: Response) => res.json() as Promise<any>
