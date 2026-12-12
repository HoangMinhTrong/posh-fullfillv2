import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '@pf/db'
import { createTestDb } from '@pf/db/testing'
import { DEFAULT_GENERAL, SHEET_FIELDS, type SyncFailure } from '@pf/core'
import { createApp } from '../src/app.ts'
import { DriveError, type DriveClient } from '../src/adapters/drive.ts'
import { SheetsError, type SheetCell, type SheetsClient, type SheetsFailure } from '../src/adapters/sheets.ts'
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
 * Sheets giả trong bộ nhớ: `tabs[sheetId][tab]` = lưới ô, `grid[i][j]` = dòng i + 1, cột j (0 = A); dòng 1 là tiêu đề.
 * Sheet không có → `sheet_not_found`, tab không có → `tab_not_found`. `failNext` buộc lần gọi kế tiếp lỗi.
 * `calls`: mọi lần đọc tiêu đề bằng refresh token (route kiểm cột). `ops`: mọi lệnh của worker (tên lệnh), để kiểm chỉ có lệnh cho phép.
 * `writes`: từng lần `writeCells`. `metadata`: `pf_row_id` → dòng (đi theo dòng như Google). `merges`: các lần gộp ô.
 */
export function fakeSheets(google: GoogleOAuth = fakeGoogle) {
  const state = {
    tabs: {} as Record<string, Record<string, string[][]>>,
    failNext: null as SheetsFailure | null,
    calls: [] as { refreshToken: string; sheetId: string; tab: string }[],
    ops: [] as string[],
    writes: [] as SheetCell[][],
    metadata: [] as { sheetId: string; tab: string; id: string; row: number }[],
    merges: [] as { sheetId: string; tab: string; start: number; n: number; cols: number[] }[],
  }
  const grid = (sheetId: string, tab: string) => {
    if (state.failNext) {
      const reason = state.failNext
      state.failNext = null
      throw new SheetsError(reason)
    }
    const sheet = state.tabs[sheetId]
    if (!sheet) throw new SheetsError('sheet_not_found')
    const g = sheet[tab]
    if (!g) throw new SheetsError('tab_not_found')
    return g
  }
  const op = async (name: string, token: string, signal?: AbortSignal) => {
    state.ops.push(name)
    if (!token.startsWith('at-')) throw new SheetsError('relogin')
    if (signal?.aborted) throw new SheetsError('unavailable', 'aborted')
    // Nhường lượt: hai worker song song xen kẽ nhau thật.
    await new Promise((r) => setTimeout(r, 1))
  }
  const client: SheetsClient = {
    async readHeaderRow(refreshToken, sheetId, tab) {
      state.calls.push({ refreshToken, sheetId, tab })
      try {
        await google.accessToken(refreshToken)
      } catch (e) {
        throw new SheetsError(e instanceof GoogleAuthError ? 'relogin' : 'unavailable')
      }
      return [...(grid(sheetId, tab)[0] ?? [])]
    },
    async readHeader(token, sheetId, tab, signal) {
      await op('readHeader', token, signal)
      return [...(grid(sheetId, tab)[0] ?? [])]
    },
    async readColumns(token, sheetId, tab, cols, signal) {
      await op('readColumns', token, signal)
      const g = grid(sheetId, tab)
      // Như Google: cắt ô trống ở cuối cột.
      return cols.map((c) => {
        const col = g.map((r) => r[c] ?? '')
        while (col.length && col[col.length - 1] === '') col.pop()
        return col
      })
    },
    async findRowsByMetadata(token, sheetId, tab, ids, signal) {
      await op('findRowsByMetadata', token, signal)
      grid(sheetId, tab)
      return new Map(state.metadata.filter((m) => m.sheetId === sheetId && m.tab === tab && ids.includes(m.id)).map((m) => [m.id, m.row]))
    },
    async writeCells(token, sheetId, tab, cells, signal) {
      await op('writeCells', token, signal)
      const g = grid(sheetId, tab)
      for (const c of cells) {
        while (g.length < c.row) g.push([])
        const row = g[c.row - 1]!
        while (row.length <= c.col) row.push('')
        row[c.col] = c.value
      }
      state.writes.push(cells)
    },
    async tagAndMerge(token, sheetId, tab, req, signal) {
      await op('tagAndMerge', token, signal)
      grid(sheetId, tab)
      for (const r of req.rows) state.metadata.push({ sheetId, tab, id: r.id, row: r.row })
      for (const m of req.merges) state.merges.push({ sheetId, tab, ...m })
    },
  }
  return { client, state }
}

/** Tiêu đề sheet Team như app cũ (`rows.ts` HEADER): cột A trống, Month ở B … Tracking ở AB. */
export const TEAM_HEADER = ['', ...SHEET_FIELDS.map((f) => f.header)]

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
  // Sheet Team mặc định: chỉ có dòng tiêu đề.
  sheets.state.tabs[DEFAULT_GENERAL.sheetId] = { [DEFAULT_GENERAL.tabName]: [[...TEAM_HEADER]] }
  // Thư mục label mặc định trong cài đặt chung (DEFAULT_GENERAL.labelFolderId).
  const drive = fakeDrive([DEFAULT_GENERAL.labelFolderId])
  const deps = { db, google: fakeGoogle, sheets: sheets.client, drive: drive.client, config }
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
