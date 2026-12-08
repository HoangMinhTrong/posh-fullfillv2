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
  labelCount: number
  /** Label có tên file không chứa mã đơn. */
  unmatchedLabels: string[]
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
  /** Đơn tạo từ label lạc, chưa có trong orders.json. */
  placeholder: boolean
  createdBy: string
  label: RowLabel | null
}

export type TrackingSource = 'auto' | 'manual'

export interface RowLabel {
  id: string
  fileName: string
  tracking: string | null
  trackingSource: TrackingSource | null
  /** Lý do cần kiểm; rỗng = ổn. */
  review: string
}

/** Label đã lưu, để so SHA-256 với file trên máy. */
export interface KnownLabel {
  id: string
  shop: string
  date: string
  fileName: string
  fileHash: string
}

export interface LabelUpload {
  shop: string
  date: string
  fileName: string
  tracking: string
  review: string
  original: Uint8Array
  cropped: Uint8Array
}

export interface LabelSaved {
  status: 'created' | 'updated' | 'unchanged'
  labelId: string
  orderId: string | null
  stray: boolean
  tracking: string | null
  trackingSource: TrackingSource | null
}

const pdfBlob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })

export interface ImportsView {
  /** Ngày trong cửa sổ quét, mới nhất trước. */
  window: string[]
  batches: ImportBatch[]
  rows: ImportRow[]
  labels: KnownLabel[]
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
  uploadLabel: (l: LabelUpload) => {
    const form = new FormData()
    for (const k of ['shop', 'date', 'fileName', 'tracking', 'review'] as const) form.set(k, l[k])
    form.set('original', pdfBlob(l.original), l.fileName)
    form.set('cropped', pdfBlob(l.cropped), l.fileName.replace(/\.pdf$/i, '-4x6.pdf'))
    return call<LabelSaved>('/api/labels', { method: 'POST', body: form })
  },
  setTracking: (id: string, tracking: string) =>
    call<{ id: string; tracking: string; trackingSource: TrackingSource }>(`/api/labels/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tracking }),
    }),
  croppedUrl: (id: string) => `/api/labels/${id}/cropped`,
  importFile: (file: { shop: string; date: string; fileName: string; content: string }) => call<ImportResult>('/api/imports', send('POST', file)),
}
