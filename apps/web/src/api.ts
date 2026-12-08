import type { ColumnMap, CostEntry, GeneralSettings, Role, SheetFieldKey, SkippedOrder } from '@pf/core'

export interface PublicUser {
  id: string
  email: string
  displayName: string
  role: Role
  locked: boolean
  createdAt: string
  lastLoginAt: string | null
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init })
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? `Lỗi ${res.status}`)
  return body as T
}

export interface ColumnCheck {
  sheetId: string
  tabName: string
  header: string[]
  /** Trường → chỉ số cột (0 = A) trong dòng tiêu đề. */
  index: Partial<Record<SheetFieldKey, number>>
  /** Tên tiêu đề không có trong sheet. */
  missing: string[]
}

/** Giá vốn khi gửi lên: giá là chuỗi người gõ, ví dụ "5,49". */
export type CostInput = Omit<CostEntry, 'price'> & { price: string }

const send = (method: 'PUT' | 'POST', body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const S = '/api/admin/settings'

export interface ImportBatch {
  id: string
  shop: string
  /** `yyyy-mm-dd`. */
  date: string
  fileName: string
  extVersion: string | null
  error: string | null
  skipped: SkippedOrder[]
  orderCount: number
  rowCount: number
  importedBy: string
  scannedBy: string
  scannedAt: string
}

export interface ImportRow {
  id: string
  orderId: string
  itemNo: number
  itemCount: number
  shop: string
  date: string
  buyer: string
  title: string
  size: string
  price: string | null
  earning: string | null
  image: string | null
  sides: number | null
  createdBy: string
}

export interface ImportsView {
  /** Ngày trong cửa sổ quét, mới nhất trước. */
  window: string[]
  batches: ImportBatch[]
  rows: ImportRow[]
}

export interface ImportResult {
  status: 'created' | 'updated' | 'unchanged' | 'error'
  batchId: string
  newOrders: number
  newRows: number
  error: string | null
}

export const api = {
  me: () => call<{ user: PublicUser }>('/api/me').then((r) => r.user),
  logout: () => call<void>('/api/auth/logout', { method: 'POST' }),
  users: () => call<{ users: PublicUser[] }>('/api/admin/users').then((r) => r.users),
  updateUser: (id: string, patch: Partial<Pick<PublicUser, 'displayName' | 'role' | 'locked'>>) =>
    call<{ user: PublicUser }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((r) => r.user),
  general: () => call<{ general: GeneralSettings; saved: boolean }>(`${S}/general`),
  saveGeneral: (general: GeneralSettings) => call<{ general: GeneralSettings; saved: boolean }>(`${S}/general`, send('PUT', general)),
  costs: () => call<{ costs: CostEntry[] }>(`${S}/costs`).then((r) => r.costs),
  saveCosts: (costs: CostInput[]) => call<{ costs: CostEntry[] }>(`${S}/costs`, send('PUT', { costs })).then((r) => r.costs),
  columns: () => call<{ columns: ColumnMap; saved: boolean }>(`${S}/columns`),
  saveColumns: (columns: ColumnMap) => call<{ columns: ColumnMap; saved: boolean }>(`${S}/columns`, send('PUT', { columns })),
  checkColumns: (columns: ColumnMap) => call<ColumnCheck>(`${S}/columns/check`, send('POST', { columns })),
  imports: () => call<ImportsView>('/api/imports'),
  importFile: (file: { shop: string; date: string; fileName: string; content: string }) => call<ImportResult>('/api/imports', send('POST', file)),
}
