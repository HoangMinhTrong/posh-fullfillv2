import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '@pf/db'
import { createTestDb } from '@pf/db/testing'
import { DEFAULT_GENERAL, type SyncFailure } from '@pf/core'
import { createApp } from '../src/app.ts'
import { DriveError, type DriveClient } from '../src/adapters/drive.ts'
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

/**
 * Drive giả trong bộ nhớ: `items` = mọi thư mục và file (`roots` là thư mục gốc có sẵn).
 * Token phải là access token của `fakeGoogle` (`at-…`). `failNext` buộc lần gọi kế tiếp lỗi. `uploads` đếm lần tải lên.
 * `hang`: mọi lời gọi treo tới khi `signal` huỷ (giả lập Google không trả lời).
 */
export function fakeDrive(roots: string[] = []) {
  type Item = { id: string; parent: string | null; name: string; folder: boolean; bytes?: Uint8Array }
  const state = {
    items: roots.map((id): Item => ({ id, parent: null, name: id, folder: true })),
    failNext: null as SyncFailure | null,
    uploads: 0,
    tokens: new Set<string>(),
    hang: false,
  }
  let seq = 0
  const check = async (token: string, parentId: string, signal?: AbortSignal) => {
    if (!token.startsWith('at-')) throw new DriveError('relogin')
    state.tokens.add(token)
    if (state.hang)
      await new Promise((_, reject) => {
        if (!signal) return
        signal.addEventListener('abort', () => reject(new DriveError('unavailable', 'aborted')), { once: true })
      })
    // Nhường lượt: hai worker song song xen kẽ nhau thật.
    await new Promise((r) => setTimeout(r, 1))
    if (state.failNext) {
      const reason = state.failNext
      state.failNext = null
      throw new DriveError(reason)
    }
    if (!state.items.some((i) => i.id === parentId && i.folder)) throw new DriveError('not_found')
  }
  const link = (id: string) => `https://drive.test/${id}`
  const client: DriveClient = {
    async ensureFolder(token, parentId, name, signal) {
      await check(token, parentId, signal)
      const found = state.items.find((i) => i.parent === parentId && i.name === name && i.folder)
      if (found) return found.id
      const id = `folder-${++seq}`
      state.items.push({ id, parent: parentId, name, folder: true })
      return id
    },
    async findFile(token, folderId, name, md5, signal) {
      await check(token, folderId, signal)
      const f = state.items.find((i) => i.parent === folderId && i.name === name && !i.folder && createHash('md5').update(i.bytes!).digest('hex') === md5)
      return f ? { id: f.id, link: link(f.id) } : null
    },
    async uploadPdf(token, folderId, name, bytes, signal) {
      await check(token, folderId, signal)
      const id = `file-${++seq}`
      state.items.push({ id, parent: folderId, name, folder: false, bytes })
      state.uploads++
      return { id, link: link(id) }
    },
  }
  /** Đường dẫn `a/b/c` từ gốc → các mục trong đó. */
  const at = (...path: string[]) => {
    let parent: string | null = null
    for (const name of path) {
      const f: Item | undefined = state.items.find((i) => i.parent === parent && i.name === name && i.folder)
      if (!f) return []
      parent = f.id
    }
    return state.items.filter((i) => i.parent === parent)
  }
  return { client, state, at }
}

export const JOB_SECRET = 'job-secret'

export async function setup() {
  const db: Db = await createTestDb()
  const config = {
    appUrl: 'https://pf.test',
    adminEmail: ADMIN_EMAIL,
    sessionSecret: 'test-secret',
    tokenKey: randomBytes(32).toString('base64'),
    jobSecret: JOB_SECRET,
  }
  const sheets = fakeSheets()
  // Thư mục label mặc định trong cài đặt chung (DEFAULT_GENERAL.labelFolderId).
  const drive = fakeDrive([DEFAULT_GENERAL.labelFolderId])
  const deps = { db, google: fakeGoogle, sheets: sheets.reader, drive: drive.client, config }
  const app = createApp(deps)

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

  return { app, db, deps, config, sheets: sheets.state, drive, login, get, patch, put, post }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const json = (res: Response) => res.json() as Promise<any>
