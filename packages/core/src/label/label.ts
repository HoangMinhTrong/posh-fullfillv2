// Cắt label 4×6 và đọc tracking (E01-REQ-14..17, AD-2). Port thuật toán đã kiểm chứng của app cũ (`app/src/label.ts`).
// Hàm thuần: việc render PDF và đọc mã vạch do nơi gọi cấp (trình duyệt: pdf.js + canvas + zxing-wasm;
// Node: pdf.js + @napi-rs/canvas), nên chạy được cả trong test.
import { PDFDocument, degrees } from 'pdf-lib'
import { orderIdFromName, parseTracking } from './tracking.ts'

/** Vùng trên trang, tính theo phần của chiều rộng/cao trang đã render: [trái, trên, phải, dưới], 0..1. */
export type Box = readonly [number, number, number, number]

/** Ảnh RGBA như `ImageData` (canvas, zxing-wasm nhận trực tiếp). */
export interface Rgba {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Khổ label ra: 4×6 inch = 288×432 pt. */
export const LABEL_W = 288
export const LABEL_H = 432

/** Cạnh dài của ảnh render trang để tìm khung (như app cũ). */
export const DETECT_PX = 1800
/** Độ phân giải thử đọc mã vạch, theo cạnh ngắn của vùng label: 0 = dùng ảnh tìm khung. */
export const BARCODE_TARGETS = [0, 1600, 2400, 1100] as const

export const REVIEW = {
  manyFrames: 'Có nhiều khung label trên trang',
  noFrame: 'Không thấy khung kín, cắt theo biên nội dung',
  ratio: 'Tỷ lệ khác 4×6',
  noTracking: 'Không đọc được tracking, nhập tay',
  noOrderId: 'Tên file không chứa mã đơn',
  barcodeError: 'Lỗi đọc mã vạch',
  pages: (n: number) => `PDF có ${n} trang, chỉ lấy trang 1`,
} as const

/** RGBA → xám (0..255), cùng công thức app cũ. */
export function toGray(img: Rgba): Uint8Array {
  const { data } = img
  const gray = new Uint8Array(img.width * img.height)
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * 299 + data[i * 4 + 1]! * 587 + data[i * 4 + 2]! * 114) / 1000
  return gray
}

export interface Detected {
  box: Box
  /** Lý do cần người kiểm; rỗng = cắt chắc chắn. */
  review: string[]
}

const TWO_THIRDS = 2 / 3

/**
 * E01-REQ-14..16: tìm khung kín tỷ lệ 2:3 lớn nhất trên ảnh xám (flood-fill, đủ 4 cạnh > 80%).
 * Không có khung → biên nội dung + cờ. Trang trắng → null (không cắt được).
 */
export function detectBox(gray: Uint8Array, w: number, h: number): Detected | null {
  const n = w * h
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) mask[i] = gray[i]! < 210 ? 1 : 0
  const seen = new Uint8Array(n)
  const stack = new Int32Array(n)
  const cands: { area: number; b: [number, number, number, number] }[] = []

  for (let start = 0; start < n; start++) {
    if (!mask[start] || seen[start]) continue
    let sp = 0
    stack[sp++] = start
    seen[start] = 1
    let x0 = w
    let y0 = h
    let x1 = 0
    let y1 = 0
    while (sp) {
      const p = stack[--sp]!
      const x = p % w
      const y = (p / w) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), (stack[sp++] = p - 1)
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), (stack[sp++] = p + 1)
      if (y > 0 && mask[p - w] && !seen[p - w]) (seen[p - w] = 1), (stack[sp++] = p - w)
      if (y < h - 1 && mask[p + w] && !seen[p + w]) (seen[p + w] = 1), (stack[sp++] = p + w)
    }
    const cw = x1 - x0 + 1
    const ch = y1 - y0 + 1
    if (cw * ch < n * 0.12) continue
    if (Math.abs(Math.min(cw, ch) / Math.max(cw, ch) / TWO_THIRDS - 1) > 0.08) continue
    // Đủ 4 cạnh: mỗi cạnh có nét đậm trên > 80% chiều dài, trong dải dày `strip`.
    const strip = Math.max(2, Math.round(Math.min(cw, ch) * 0.008))
    const side = (horiz: boolean, from: number) => {
      const len = horiz ? cw : ch
      let hit = 0
      for (let i = 0; i < len; i++) {
        for (let s = 0; s < strip; s++) {
          const x = horiz ? x0 + i : from + s
          const y = horiz ? from + s : y0 + i
          if (mask[y * w + x] === 1) {
            hit++
            break
          }
        }
      }
      return hit / len
    }
    const sides = [side(true, y0), side(true, y1 - strip + 1), side(false, x0), side(false, x1 - strip + 1)]
    if (Math.min(...sides) > 0.8) cands.push({ area: cw * ch, b: [x0, y0, x1 + 1, y1 + 1] })
  }

  let px: [number, number, number, number]
  const review: string[] = []
  if (cands.length) {
    cands.sort((a, b) => b.area - a.area)
    px = cands[0]!.b
    const [l, t, r, btm] = px
    // Khung khác nằm ngoài khung lớn nhất: trang có hai label.
    if (cands.slice(1).some(({ b }) => b[0] >= r || b[2] <= l || b[1] >= btm || b[3] <= t)) review.push(REVIEW.manyFrames)
  } else {
    let x0 = w
    let y0 = h
    let x1 = -1
    let y1 = -1
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (mask[y * w + x]) {
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
    if (x1 < 0) return null
    px = [x0, y0, x1 + 1, y1 + 1]
    review.push(REVIEW.noFrame)
  }
  const [a, b, c, d] = px
  if (Math.abs(Math.min(c - a, d - b) / Math.max(c - a, d - b) / TWO_THIRDS - 1) > 0.025) review.push(REVIEW.ratio)
  return { box: [a / w, b / h, c / w, d / h], review }
}

/** Cắt vùng `box` khỏi ảnh RGBA (cùng hệ toạ độ). */
export function cropRgba(img: Rgba, box: Box): Rgba {
  const x0 = Math.max(0, Math.floor(box[0] * img.width))
  const y0 = Math.max(0, Math.floor(box[1] * img.height))
  const x1 = Math.min(img.width, Math.max(x0 + 1, Math.ceil(box[2] * img.width)))
  const y1 = Math.min(img.height, Math.max(y0 + 1, Math.ceil(box[3] * img.height)))
  const width = x1 - x0
  const height = y1 - y0
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x1) * 4), y * width * 4)
  return { data, width, height }
}

/**
 * E01-REQ-14, 15: cắt `box` (theo trang 1 như pdf.js hiện, đã tính /Rotate) ra PDF một trang 288×432 pt.
 * Vùng nằm ngang thì xoay 90° cho trang ra dọc. Byte gốc không đổi (INV-11): pdf-lib đọc bản sao.
 */
export async function cropPdf(bytes: Uint8Array, box: Box): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes.slice(), { ignoreEncryption: true })
  const out = await PDFDocument.create()
  const page = src.getPage(0)
  const cb = page.getCropBox()
  const rot = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270
  const [x0, y0, x1, y1] = box

  // Toạ độ trên ảnh render (x sang phải, y xuống dưới) → toạ độ PDF chưa xoay (u sang phải, v lên trên).
  const toPdf = (x: number, y: number): [number, number] => {
    switch (rot) {
      case 90:
        return [y, x]
      case 180:
        return [1 - x, y]
      case 270:
        return [1 - y, 1 - x]
      default:
        return [x, 1 - y]
    }
  }
  const [ua, va] = toPdf(x0, y0)
  const [ub, vb] = toPdf(x1, y1)
  const left = cb.x + Math.min(ua, ub) * cb.width
  const right = cb.x + Math.max(ua, ub) * cb.width
  const bottom = cb.y + Math.min(va, vb) * cb.height
  const top = cb.y + Math.max(va, vb) * cb.height
  const embedded = await out.embedPage(page, { left, right, bottom, top })

  // Vùng ngang trên ảnh render → xoay thêm 90°. Góc pdf-lib ngược chiều kim đồng hồ; /Rotate theo chiều kim đồng hồ.
  const shownLandscape = (x1 - x0) * (rot % 180 ? cb.height : cb.width) > (y1 - y0) * (rot % 180 ? cb.width : cb.height)
  const angle = (360 - rot + (shownLandscape ? 90 : 0)) % 360
  const np = out.addPage([LABEL_W, LABEL_H])
  const place = {
    0: { x: 0, y: 0, width: LABEL_W, height: LABEL_H },
    90: { x: LABEL_W, y: 0, width: LABEL_H, height: LABEL_W },
    180: { x: LABEL_W, y: LABEL_H, width: LABEL_W, height: LABEL_H },
    270: { x: 0, y: LABEL_H, width: LABEL_H, height: LABEL_W },
  }[angle as 0 | 90 | 180 | 270]
  np.drawPage(embedded, { ...place, rotate: degrees(angle) })
  return out.save()
}

/** Đọc mã vạch Code128 trên một ảnh. Trình duyệt và Node đều dùng `readBarcodes` của zxing-wasm. */
export type BarcodeReader = (img: Rgba) => Promise<readonly { text: string }[]>

/**
 * E01-REQ-17: thử lần lượt các ảnh (tạo lười, từ nét thấp tới nét cao) tới khi một mã vạch là tracking.
 * Trả tracking hoặc chuỗi rỗng. Lỗi của bộ đọc thì ném ra cho nơi gọi gắn cờ.
 */
export async function readTracking(images: AsyncIterable<Rgba> | Iterable<Rgba>, read: BarcodeReader): Promise<string> {
  for await (const img of images) {
    for (const r of await read(img)) {
      const t = parseTracking(r.text)
      if (t) return t
    }
  }
  return ''
}

/** Trang 1 của PDF label, do nơi gọi render (pdf.js). Kích thước theo pt, đã tính /Rotate. */
export interface LabelPage {
  numPages: number
  width: number
  height: number
  /** Render trang 1 ở `scale` (px / pt), nền trắng; có `box` thì chỉ vùng đó. */
  render(scale: number, box?: Box): Promise<Rgba>
}

export interface LabelResult {
  /** Mã đơn trong tên file, hoặc null (label lưu nhưng không gắn dòng). */
  orderId: string | null
  /** Tracking đọc từ mã vạch, hoặc chuỗi rỗng. */
  tracking: string
  box: Box
  /** Lý do cần kiểm, nối bằng ` · `; rỗng = ổn. */
  review: string
  /** PDF 4×6 đã cắt. */
  cropped: Uint8Array
}

export class LabelError extends Error {}

/**
 * E01-REQ-14..17: label PDF → khung, tracking, PDF 4×6. Không cắt được (trang trắng) → `LabelError`:
 * nơi gọi không gửi label đó lên server.
 */
export async function processLabel(fileName: string, bytes: Uint8Array, page: LabelPage, read: BarcodeReader): Promise<LabelResult> {
  const scale = Math.min(2.5, DETECT_PX / Math.max(page.width, page.height))
  const full = await page.render(scale)
  const found = detectBox(toGray(full), full.width, full.height)
  if (!found) throw new LabelError('Trang 1 trắng, không có gì để cắt')
  const { box } = found
  const review = [...found.review]

  const boxW = (box[2] - box[0]) * page.width
  const boxH = (box[3] - box[1]) * page.height
  async function* images() {
    for (const target of BARCODE_TARGETS) yield target === 0 ? cropRgba(full, box) : await page.render(target / Math.min(boxW, boxH), box)
  }
  let tracking = ''
  try {
    tracking = await readTracking(images(), read)
  } catch {
    review.push(REVIEW.barcodeError)
  }
  if (!tracking) review.push(REVIEW.noTracking)
  if (page.numPages > 1) review.push(REVIEW.pages(page.numPages))
  const orderId = orderIdFromName(fileName)
  if (!orderId) review.push(REVIEW.noOrderId)

  return { orderId, tracking, box, review: review.join(' · '), cropped: await cropPdf(bytes, box) }
}
