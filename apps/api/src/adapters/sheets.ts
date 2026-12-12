// Adapter Google Sheets (AD-14): chỉ có đọc dòng tiêu đề, đọc cột, tìm developer metadata, ghi ô theo cột đã tìm,
// gộp ô và gắn metadata. Không có lệnh tạo, xoá hay sửa tab (INV-1), không thêm cột, không xoá dòng (INV-9).
// Gọi REST bằng `fetch` ở server, bằng token của chính người dùng (AD-6).
import { columnLetter } from '@pf/core'
import { GoogleAuthError, type GoogleOAuth } from '../auth/google.ts'

export type SheetsFailure =
  /** Refresh token không còn dùng được, hoặc Google từ chối access token. */
  | 'relogin'
  /** ID sheet sai hoặc sheet đã bị xoá. */
  | 'sheet_not_found'
  /** Tài khoản Google của người dùng không có quyền xem (hoặc sửa) sheet. */
  | 'no_access'
  /** Sheet không có tab mang tên này. */
  | 'tab_not_found'
  /** Google lỗi tạm hoặc mạng lỗi. */
  | 'unavailable'

export class SheetsError extends Error {
  constructor(public reason: SheetsFailure, detail: string = reason) {
    super(detail)
    this.name = 'SheetsError'
  }
}

/** Khoá developer metadata gắn vào mỗi dòng sheet app ghi (AD-8). Giá trị = id Dòng fulfill. */
export const ROW_METADATA_KEY = 'pf_row_id'

export interface SheetCell {
  /** Số dòng (1 = dòng tiêu đề). */
  row: number
  /** Chỉ số cột đã tìm theo tên (0 = A). */
  col: number
  value: string
}

export interface TagAndMerge {
  /** Dòng vừa thêm → id Dòng fulfill. */
  rows: { row: number; id: string }[]
  /** Bundle: gộp `n` dòng từ dòng `start`, ở từng cột `cols` (chỉ số 0 = A). */
  merges: { start: number; n: number; cols: number[] }[]
}

/**
 * `readHeaderRow` nhận refresh token (route kiểm cột của E05). Các lệnh khác nhận access token của worker và `signal`
 * để một lần chạy không vượt giới hạn 60 giây của Vercel. Lỗi → `SheetsError`.
 */
export interface SheetsClient {
  /** Dòng 1 của tab, mỗi phần tử một ô từ cột A. Tab trống → mảng rỗng. */
  readHeaderRow(refreshToken: string, sheetId: string, tab: string): Promise<string[]>
  readHeader(token: string, sheetId: string, tab: string, signal?: AbortSignal): Promise<string[]>
  /** Toàn bộ các cột (chỉ số 0 = A), mỗi cột một mảng ô từ dòng 1. */
  readColumns(token: string, sheetId: string, tab: string, cols: number[], signal?: AbortSignal): Promise<string[][]>
  /** Dòng có metadata `pf_row_id` thuộc `ids` trong tab → số dòng. Id không có metadata thì không có trong Map. */
  findRowsByMetadata(token: string, sheetId: string, tab: string, ids: string[], signal?: AbortSignal): Promise<Map<string, number>>
  /** Ghi từng ô `USER_ENTERED` (công thức, số kiểu VN, `'` trước tracking như người gõ). */
  writeCells(token: string, sheetId: string, tab: string, cells: SheetCell[], signal?: AbortSignal): Promise<void>
  /** Gắn metadata `pf_row_id` vào dòng vừa thêm và gộp ô bundle, trong một lệnh. */
  tagAndMerge(token: string, sheetId: string, tab: string, req: TagAndMerge, signal?: AbortSignal): Promise<void>
}

/** Tên tab trong địa chỉ A1: bọc nháy đơn, nháy đơn bên trong nhân đôi. */
export const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`

const API = 'https://sheets.googleapis.com/v4/spreadsheets'

async function call<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } })
  } catch (e) {
    // Mạng lỗi hoặc worker huỷ (hết giờ): lỗi tạm.
    throw new SheetsError('unavailable', (e as Error).name)
  }
  if (res.status === 401) throw new SheetsError('relogin', 'Sheets 401')
  if (res.status === 403) {
    const body = await res.text().catch(() => '')
    throw new SheetsError(/rateLimitExceeded|RATE_LIMIT/i.test(body) ? 'unavailable' : 'no_access', 'Sheets 403')
  }
  if (res.status === 404) throw new SheetsError('sheet_not_found', 'Sheets 404')
  // 400 khi đọc: "Unable to parse range" = tab không tồn tại. 400 khi ghi: yêu cầu sai, thử lại sau.
  if (res.status === 400) throw new SheetsError(init.method ? 'unavailable' : 'tab_not_found', 'Sheets 400')
  if (res.status === 429 || !res.ok) throw new SheetsError('unavailable', `Sheets ${res.status}`)
  try {
    return (await res.json()) as T
  } catch (e) {
    throw new SheetsError('unavailable', (e as Error).name)
  }
}

const post = <T,>(token: string, url: string, body: unknown, signal?: AbortSignal) =>
  call<T>(token, url, { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

const cellText = (v: unknown) => (v == null ? '' : String(v))

/** Id số của tab (cần cho metadata và gộp ô). */
async function tabId(token: string, sheetId: string, tab: string, signal?: AbortSignal): Promise<number> {
  const meta = await call<{ sheets?: { properties: { sheetId: number; title: string } }[] }>(
    token,
    `${API}/${encodeURIComponent(sheetId)}?fields=${encodeURIComponent('sheets.properties(sheetId,title)')}`,
    { signal },
  )
  const sh = meta.sheets?.find((s) => s.properties.title === tab)
  if (!sh) throw new SheetsError('tab_not_found', 'tab not found')
  return sh.properties.sheetId
}

export function googleSheets(google: GoogleOAuth): SheetsClient {
  const client: SheetsClient = {
    async readHeaderRow(refreshToken, sheetId, tab) {
      let accessToken: string
      try {
        accessToken = await google.accessToken(refreshToken)
      } catch (e) {
        throw new SheetsError(e instanceof GoogleAuthError ? 'relogin' : 'unavailable', (e as Error).message)
      }
      return client.readHeader(accessToken, sheetId, tab)
    },

    async readHeader(token, sheetId, tab, signal) {
      const range = encodeURIComponent(`${quoteTab(tab)}!1:1`)
      const body = await call<{ values?: unknown[][] }>(token, `${API}/${encodeURIComponent(sheetId)}/values/${range}?majorDimension=ROWS`, { signal })
      return (body.values?.[0] ?? []).map(cellText)
    },

    async readColumns(token, sheetId, tab, cols, signal) {
      const params = new URLSearchParams({ majorDimension: 'COLUMNS' })
      for (const c of cols) params.append('ranges', `${quoteTab(tab)}!${columnLetter(c)}:${columnLetter(c)}`)
      const body = await call<{ valueRanges?: { values?: unknown[][] }[] }>(token, `${API}/${encodeURIComponent(sheetId)}/values:batchGet?${params}`, { signal })
      return cols.map((_, i) => (body.valueRanges?.[i]?.values?.[0] ?? []).map(cellText))
    },

    async findRowsByMetadata(token, sheetId, tab, ids, signal) {
      const found = new Map<string, number>()
      if (ids.length === 0) return found
      const id = await tabId(token, sheetId, tab, signal)
      type Match = { developerMetadata?: { metadataValue?: string; location?: { dimensionRange?: { sheetId?: number; dimension?: string; startIndex?: number } } } }
      const body = await post<{ matchedDeveloperMetadata?: Match[] }>(
        token,
        `${API}/${encodeURIComponent(sheetId)}/developerMetadata:search`,
        { dataFilters: ids.map((v) => ({ developerMetadataLookup: { metadataKey: ROW_METADATA_KEY, metadataValue: v } })) },
        signal,
      )
      for (const m of body.matchedDeveloperMetadata ?? []) {
        const d = m.developerMetadata
        const range = d?.location?.dimensionRange
        // Chỉ metadata dòng của đúng tab.
        if (!d?.metadataValue || range?.sheetId !== id || range.dimension !== 'ROWS' || range.startIndex == null) continue
        found.set(d.metadataValue, range.startIndex + 1)
      }
      return found
    },

    async writeCells(token, sheetId, tab, cells, signal) {
      if (cells.length === 0) return
      await post(
        token,
        `${API}/${encodeURIComponent(sheetId)}/values:batchUpdate`,
        { valueInputOption: 'USER_ENTERED', data: cells.map((c) => ({ range: `${quoteTab(tab)}!${columnLetter(c.col)}${c.row}`, values: [[c.value]] })) },
        signal,
      )
    },

    async tagAndMerge(token, sheetId, tab, req, signal) {
      if (req.rows.length === 0 && req.merges.length === 0) return
      const id = await tabId(token, sheetId, tab, signal)
      const requests: unknown[] = req.rows.map((r) => ({
        createDeveloperMetadata: {
          developerMetadata: {
            metadataKey: ROW_METADATA_KEY,
            metadataValue: r.id,
            location: { dimensionRange: { sheetId: id, dimension: 'ROWS', startIndex: r.row - 1, endIndex: r.row } },
            visibility: 'PROJECT',
          },
        },
      }))
      for (const m of req.merges)
        for (const c of m.cols) {
          const range = { sheetId: id, startRowIndex: m.start - 1, endRowIndex: m.start - 1 + m.n, startColumnIndex: c, endColumnIndex: c + 1 }
          requests.push({ mergeCells: { range, mergeType: 'MERGE_ALL' } })
          requests.push({ repeatCell: { range, cell: { userEnteredFormat: { verticalAlignment: 'MIDDLE' } }, fields: 'userEnteredFormat.verticalAlignment' } })
        }
      await post(token, `${API}/${encodeURIComponent(sheetId)}:batchUpdate`, { requests }, signal)
    },
  }
  return client
}
