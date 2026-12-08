// Adapter Google Drive cho worker đồng bộ (story 3.2): tìm/tạo thư mục, tìm file theo tên, tải PDF lên.
// Gọi REST bằng `fetch` ở server (AD-6), như `sheets.ts`. Nhận access token (worker đổi refresh token một lần mỗi việc).
// Không log token hay nội dung PDF.
import type { SyncFailure } from '@pf/core'

export class DriveError extends Error {
  constructor(public reason: SyncFailure, detail: string = reason) {
    super(detail)
    this.name = 'DriveError'
  }
}

export interface DriveFile {
  id: string
  link: string
}

/** `signal`: worker huỷ lời gọi treo để một lần chạy không vượt giới hạn 60 giây của Vercel. */
export interface DriveClient {
  /**
   * Thư mục con `name` của `parentId`: có thì dùng lại, chưa có thì tạo. Trả id thư mục cũ nhất cùng tên,
   * để hai worker cùng tạo vẫn dùng chung một thư mục.
   */
  ensureFolder(token: string, parentId: string, name: string, signal?: AbortSignal): Promise<string>
  /** File (không phải thư mục) tên `name` trong `folderId` có nội dung MD5 `md5` (hex); null = chưa có. */
  findFile(token: string, folderId: string, name: string, md5: string, signal?: AbortSignal): Promise<DriveFile | null>
  uploadPdf(token: string, folderId: string, name: string, bytes: Uint8Array, signal?: AbortSignal): Promise<DriveFile>
}

const API = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const FOLDER = 'application/vnd.google-apps.folder'
// Thư mục label có thể nằm trong Shared drive.
const ALL_DRIVES = 'supportsAllDrives=true'

/** Chuỗi trong truy vấn `q` của Drive: bọc nháy đơn, escape `\` và `'`. */
export const driveQuote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

async function call<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } })
  } catch (e) {
    // Mạng lỗi hoặc worker huỷ (hết giờ): lỗi tạm.
    throw new DriveError('unavailable', (e as Error).name)
  }
  if (res.status === 401) throw new DriveError('relogin', 'Drive 401')
  // 403 cả khi vượt hạn mức (rateLimitExceeded): coi là lỗi tạm.
  if (res.status === 403) {
    const body = await res.text().catch(() => '')
    throw new DriveError(/rateLimitExceeded/i.test(body) ? 'unavailable' : 'no_access', 'Drive 403')
  }
  if (res.status === 404) throw new DriveError('not_found', 'Drive 404')
  if (!res.ok) throw new DriveError('unavailable', `Drive ${res.status}`)
  try {
    return (await res.json()) as T
  } catch (e) {
    throw new DriveError('unavailable', (e as Error).name)
  }
}

const list = (token: string, q: string, signal?: AbortSignal) =>
  call<{ files?: { id: string; webViewLink?: string; md5Checksum?: string }[] }>(
    token,
    `${API}?${new URLSearchParams({ q, fields: 'files(id,webViewLink,md5Checksum)', orderBy: 'createdTime', pageSize: '100', includeItemsFromAllDrives: 'true', supportsAllDrives: 'true' })}`,
    { signal },
  ).then((r) => r.files ?? [])

const linkOf = (f: { id: string; webViewLink?: string }): DriveFile => ({ id: f.id, link: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view` })

export function googleDrive(): DriveClient {
  return {
    async ensureFolder(token, parentId, name, signal) {
      const q = `${driveQuote(parentId)} in parents and name = ${driveQuote(name)} and mimeType = '${FOLDER}' and trashed = false`
      const [found] = await list(token, q, signal)
      if (found) return found.id
      const created = await call<{ id: string }>(token, `${API}?${ALL_DRIVES}&fields=id`, {
        signal,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
      })
      // Worker khác có thể vừa tạo cùng tên: mọi worker dùng thư mục cũ nhất.
      const [oldest] = await list(token, q, signal)
      return oldest?.id ?? created.id
    },
    async findFile(token, folderId, name, md5, signal) {
      const files = await list(token, `${driveQuote(folderId)} in parents and name = ${driveQuote(name)} and mimeType != '${FOLDER}' and trashed = false`, signal)
      // Chỉ dùng lại file cùng nội dung: label sửa (PDF mới, cùng tên) phải tải bản mới.
      const found = files.find((f) => f.md5Checksum === md5)
      return found ? linkOf(found) : null
    },
    async uploadPdf(token, folderId, name, bytes, signal) {
      const boundary = `pf${crypto.randomUUID()}`
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId], mimeType: 'application/pdf' })}\r\n`),
        Buffer.from(`--${boundary}\r\ncontent-type: application/pdf\r\n\r\n`),
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        Buffer.from(`\r\n--${boundary}--`),
      ])
      const f = await call<{ id: string; webViewLink?: string }>(token, `${UPLOAD}?uploadType=multipart&${ALL_DRIVES}&fields=id,webViewLink`, {
        signal,
        method: 'POST',
        headers: { 'content-type': `multipart/related; boundary=${boundary}` },
        body,
      })
      return linkOf(f)
    },
  }
}
