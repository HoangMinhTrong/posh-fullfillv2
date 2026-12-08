// Tracking và mã đơn của label (E01-REQ-17, 18, 21). Hàm thuần, không phụ thuộc pdf-lib: API dùng được mà không kéo thư viện PDF.

/** Tên file label của extension: `<orderId>.pdf`, orderId 24 hex. */
const ORDER_ID_IN_NAME = /[0-9a-f]{24}/i

/** `6b16baa5cb00f344aaa1a661.pdf` → `6b16baa5cb00f344aaa1a661`; tên không có mã đơn (`scan.pdf`) → null. */
export function orderIdFromName(fileName: string): string | null {
  const base = fileName.split(/[\\/]/).pop() ?? ''
  return ORDER_ID_IN_NAME.exec(base)?.[0]?.toLowerCase() ?? null
}

/** Tracking hợp lệ: USPS 20 hoặc 22 số bắt đầu 92–95, hoặc UPS `1Z` + 16 ký tự. */
export const TRACKING = /^(?:9[2-5]\d{18}|9[2-5]\d{20}|1Z[A-Z0-9]{16})$/

/** Nhãn PDF lớn nhất gửi lên server, mỗi file (gốc, bản cắt): 2 × 2 MB + trường < 4,5 MB thân request của Vercel. */
export const MAX_LABEL_PDF = 2 * 1024 * 1024

const USPS = /^9[2-5](?:\d{18}|\d{20})$/

/**
 * E01-REQ-17: nội dung mã vạch → tracking, hoặc chuỗi rỗng nếu không phải mã tracking.
 * Mã IMpb của USPS có tiền tố `420` + ZIP 5 số hoặc ZIP+4 9 số trước tracking: bỏ đúng tiền tố đó trước,
 * phần còn lại phải là cả một tracking 20/22 số (không bắt phần đuôi, vì ZIP có thể tận cùng bằng 92–95).
 */
export function parseTracking(raw: string): string {
  const s = raw.replace(/[^0-9A-Z]/gi, '').toUpperCase()
  const ups = /1Z[A-Z0-9]{16}/.exec(s)
  if (ups) return ups[0]
  if (USPS.test(s)) return s
  if (s.startsWith('420'))
    for (const zip of [5, 9]) {
      const rest = s.slice(3 + zip)
      if (/^\d+$/.test(s.slice(3, 3 + zip)) && USPS.test(rest)) return rest
    }
  return ''
}

/**
 * E01-REQ-18: tracking người gõ tay → dạng chuẩn, hoặc null nếu sai định dạng.
 * Bỏ khoảng trắng, gạch, dấu `'` đầu (chép từ sheet Team); không bỏ tiền tố IMpb vì người gõ số in dưới mã vạch.
 */
export function normalizeTracking(input: string): string | null {
  const s = input.trim().replace(/^'/, '').replace(/[\s-]/g, '').toUpperCase()
  return TRACKING.test(s) ? s : null
}

/** Nguồn của tracking (OKR-3): máy đọc mã vạch hay người nhập. Người thắng máy (INV-5). */
export type TrackingSource = 'auto' | 'manual'
