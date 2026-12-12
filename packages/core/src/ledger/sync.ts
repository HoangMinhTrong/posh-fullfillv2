// Quy tắc worker đồng bộ (story 3.2, 3.3): tên file và thư mục trên Drive, lịch thử lại. Hàm thuần (AD-13).

/**
 * Lý do lỗi đồng bộ. `relogin`: token người ghi sổ hết hạn hoặc chưa có (AD-6).
 * `label_missing`: đơn không còn label trong app; `internal`: lỗi trong app (DB…), không phải Google.
 * `missing_columns`: sheet Team thiếu cột trong Ánh xạ cột (INV-4); `settings`: cài đặt chung thiếu (shop chưa có mã acc); `sheet_*`: sheet Team không có hoặc không có quyền.
 */
export type SyncFailure =
  | 'relogin'
  | 'no_access'
  | 'not_found'
  | 'unavailable'
  | 'label_missing'
  | 'internal'
  | 'missing_columns'
  | 'settings'
  | 'sheet_not_found'
  | 'sheet_no_access'

/** Quá số lần này thì việc thành `failed` (E03-REQ-16). */
export const MAX_SYNC_ATTEMPTS = 8
/** Chờ người ghi sổ đăng nhập lại: hẹn kiểm lại sau 15 phút, không tính là một lần thử (E03-REQ-11). */
export const RELOGIN_DELAY_MIN = 15

/** Tên file label trên Drive: `<buyer>_<tracking>.pdf`, bỏ ký tự Drive/hệ điều hành cấm; rỗng → `label.pdf`. */
export function driveFileName(buyer: string | null, tracking: string | null): string {
  const clean = (s: string | null) => (s ?? '').replace(/[/\\:*?"<>|]/g, '').trim()
  return `${[buyer, tracking].map(clean).filter(Boolean).join('_') || 'label'}.pdf`
}

/** Ngày lô `yyyy-mm-dd` → tên thư mục ngày trên Drive `dd/mm/yyyy` (một thư mục, tên có dấu `/`). */
export const dayFolder = (batchDate: string) => batchDate.split('-').reverse().join('/')

/** Thư mục con chứa bản gốc trong thư mục ngày (INV-11). */
export const ORIGINAL_FOLDER = 'goc'

export interface NextAttempt {
  status: 'pending' | 'failed'
  attempts: number
  /** Phút tới lần thử sau. */
  delayMin: number
}

/**
 * Sau một lần lỗi: `relogin`, `missing_columns`, `settings` (chờ người sửa) giữ số lần, hẹn 15 phút;
 * lỗi khác +1 lần, hẹn `min(2^n, 60)` phút, tới 8 lần thì `failed`.
 */
export function nextAttempt(attempts: number, reason: SyncFailure): NextAttempt {
  if (reason === 'relogin' || reason === 'missing_columns' || reason === 'settings') return { status: 'pending', attempts, delayMin: RELOGIN_DELAY_MIN }
  const n = attempts + 1
  return { status: n >= MAX_SYNC_ATTEMPTS ? 'failed' : 'pending', attempts: n, delayMin: Math.min(2 ** n, 60) }
}

/** Lời báo tiếng Việt lưu vào `outbox_jobs.last_error`. */
export const SYNC_ERROR_TEXT: Record<SyncFailure, string> = {
  relogin: 'Cần đăng nhập lại để cấp quyền Google.',
  no_access: 'Tài khoản Google của người ghi sổ không có quyền ghi thư mục label trên Drive.',
  not_found: 'Không tìm thấy thư mục label trên Drive (kiểm ID thư mục trong Cài đặt).',
  unavailable: 'Google tạm lỗi, app sẽ thử lại.',
  label_missing: 'Đơn không còn label trong app.',
  internal: 'Lỗi trong app khi đồng bộ, app sẽ thử lại.',
  missing_columns: 'Sheet Team thiếu cột.',
  settings: 'Cài đặt chung còn thiếu, admin cần sửa.',
  sheet_not_found: 'Không tìm thấy sheet Team hoặc tab (kiểm ID sheet và tên tab trong Cài đặt).',
  sheet_no_access: 'Tài khoản Google của người ghi sổ không có quyền sửa sheet Team.',
}

/** INV-4: lời báo nêu tên cột thiếu. */
export const missingColumnsText = (names: readonly string[]) => `Sheet Team thiếu cột: ${names.join(', ')}`
