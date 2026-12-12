import type { ColumnMap, CostEntry, EditableField, GeneralSettings, MissingKey, Role, RowPatch, RowStatus, SheetFieldKey, SkippedOrder, Sources } from '@pf/core'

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

const send = (method: 'PUT' | 'POST' | 'PATCH', body: unknown): RequestInit => ({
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
  /** Dòng nháp ghi sổ được ngay (cả đơn sẵn sàng). */
  readyCount: number
  /** Dòng chưa ghi sổ. */
  draftCount: number
  /** Lần ghi sổ hết dòng nháp của lô; null = còn dòng chưa ghi sổ. */
  ledgeredAt: string | null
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
  color: string
  garmentType: string
  printTech: string
  designFront: string
  designBack: string
  /** Trống = dùng ảnh của đơn. */
  mockupFront: string
  mockupBack: string
  variant: string
  note: string
  cost: string | null
  sources: Sources
  status: RowStatus
  ledgeredBy: string | null
  ledgeredAt: string | null
  /** Đơn tạo từ label lạc, chưa có trong orders.json. */
  placeholder: boolean
  createdBy: string
  label: RowLabel | null
  /** Ô thiếu của dòng; rỗng = đủ ô. */
  missing: MissingKey[]
  /** Đơn bị giữ: ô thiếu gộp của mọi áo (bundle). */
  orderMissing: MissingKey[]
  /** Đồng bộ Drive + sheet Team của dòng đã ghi sổ; null = dòng nháp. */
  sync: RowSync | null
}

export interface RowSync {
  /** `pending` kèm `error` = lỗi tạm, đang chờ thử lại. */
  state: 'pending' | 'done' | 'failed' | 'relogin'
  error: string | null
  driveLink: string | null
  /** Số dòng trên sheet Team lúc ghi gần nhất; null = chưa lên sheet. */
  sheetRow: number | null
  /** Dòng sheet đã bị người xoá (đối chiếu không còn thấy); app không thêm lại. */
  sheetMissing: boolean
  /** Người ghi sổ: worker dùng token Google của người này. */
  ledgeredBy: string
}

/** Tình trạng đồng bộ cho admin (E03-REQ-29). */
export interface SyncHealth {
  failedJobs: { count: number; reasons: { error: string; count: number }[] }
  /** Dòng sheet bị xoá (lệch). */
  missingRows: number
  /** Ô lấy từ sheet vào app (người sửa trên sheet). */
  pulledToday: number
  pulled7Days: number
  /** Lô trong cửa sổ còn dòng chưa ghi sổ. */
  unledgeredBatches: { shop: string; date: string }[]
  lastReconcile: { startedAt: string; finishedAt: string | null; rowsChecked: number; cellsPulled: number; rowsMissing: number; error: string | null } | null
}

export interface SyncResult {
  done: number
  failed: number
  /** Việc của mình còn chờ, đã đến hạn. */
  pending: number
}

export type RowValues = Pick<ImportRow, EditableField>

export interface LedgerResult {
  /** Số dòng vừa ghi sổ. */
  ledgered: number
  orders: number
  held: { orderId: string; buyer: string; missing: MissingKey[] }[]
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
  syncHealth: () => call<SyncHealth>('/api/admin/sync-health'),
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
  editRow: (id: string, patch: RowPatch) => call<{ row: RowValues }>(`/api/rows/${id}`, send('PATCH', patch)),
  ledger: (batchIds: string[]) => call<LedgerResult>('/api/rows/ledger', send('POST', { batchIds })),
  syncRows: () => call<SyncResult>('/api/rows/sync', { method: 'POST' }),
  importFile: (file: { shop: string; date: string; fileName: string; content: string }) => call<ImportResult>('/api/imports', send('POST', file)),
}
