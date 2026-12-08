// Adapter Google Sheets. Bản này CHỈ có lệnh đọc dòng tiêu đề (AD-14, E05-REQ-15):
// không ghi ô, không tạo tab, không sửa gì trong sheet Team (INV-1, INV-9).
// Gọi REST bằng `fetch` ở server, bằng token của chính người dùng (AD-6).
import { GoogleAuthError, type GoogleOAuth } from '../auth/google.ts'

export type SheetsFailure =
  /** Refresh token không còn dùng được, hoặc Google từ chối access token. */
  | 'relogin'
  /** ID sheet sai hoặc sheet đã bị xoá. */
  | 'sheet_not_found'
  /** Tài khoản Google của người dùng không có quyền xem sheet. */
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

export interface SheetsReader {
  /** Dòng 1 của tab, mỗi phần tử một ô từ cột A. Tab trống → mảng rỗng. Lỗi → `SheetsError`. */
  readHeaderRow(refreshToken: string, sheetId: string, tab: string): Promise<string[]>
}

/** Tên tab trong địa chỉ A1: bọc nháy đơn, nháy đơn bên trong nhân đôi. */
export const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`

export function googleSheets(google: GoogleOAuth): SheetsReader {
  return {
    async readHeaderRow(refreshToken, sheetId, tab) {
      let accessToken: string
      try {
        accessToken = await google.accessToken(refreshToken)
      } catch (e) {
        throw new SheetsError(e instanceof GoogleAuthError ? 'relogin' : 'unavailable', (e as Error).message)
      }

      const range = encodeURIComponent(`${quoteTab(tab)}!1:1`)
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${range}?majorDimension=ROWS`
      let res: Response
      try {
        res = await fetch(url, { headers: { authorization: `Bearer ${accessToken}` } })
      } catch (e) {
        throw new SheetsError('unavailable', (e as Error).message)
      }
      if (res.status === 401) throw new SheetsError('relogin', 'Sheets 401')
      if (res.status === 403) throw new SheetsError('no_access', 'Sheets 403')
      if (res.status === 404) throw new SheetsError('sheet_not_found', 'Sheets 404')
      // 400 "Unable to parse range": tab không tồn tại.
      if (res.status === 400) throw new SheetsError('tab_not_found', 'Sheets 400')
      if (!res.ok) throw new SheetsError('unavailable', `Sheets ${res.status}`)
      const body = (await res.json().catch(() => ({}))) as { values?: unknown[][] }
      return (body.values?.[0] ?? []).map((v) => (v == null ? '' : String(v)))
    },
  }
}
