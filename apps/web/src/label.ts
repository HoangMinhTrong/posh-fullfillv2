// Xử lý label trong trình duyệt (AD-2, E01-REQ-14..17, 23): pdf.js render trang 1 lên canvas, `core/label` tìm khung,
// cắt 4×6 bằng pdf-lib và đọc Code128 bằng zxing-wasm. Chạy trên luồng chính, từng label một (lệch AD-2: chưa dùng
// Web Worker); `processLabel` là hàm thuần nên chuyển sang worker sau không đổi API.
import { processLabel, type BarcodeReader, type Box, type LabelPage, type LabelResult, type Rgba } from '@pf/core/label'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
// Nạp wasm từ chính app (Vite đóng gói), không từ CDN.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } })

const readCode128: BarcodeReader = (img) => readBarcodes(img as ImageData, { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 4 })

/** SHA-256 hex của file, so với server để bỏ qua label không đổi (E01-REQ-22). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Trang 1 của PDF dưới dạng `LabelPage`, render lên canvas. */
async function openPdf(bytes: Uint8Array): Promise<LabelPage & { close(): Promise<void> }> {
  // pdf.js chuyển buffer sang worker: đưa bản sao để giữ nguyên byte gốc gửi lên server (INV-11).
  const task = pdfjs.getDocument({ data: bytes.slice() })
  const doc = await task.promise
  const page = await doc.getPage(1)
  const base = page.getViewport({ scale: 1 })
  return {
    numPages: doc.numPages,
    width: base.width,
    height: base.height,
    async render(scale: number, box?: Box): Promise<Rgba> {
      const b = box ?? [0, 0, 1, 1]
      const viewport = page.getViewport({ scale, offsetX: -b[0] * base.width * scale, offsetY: -b[1] * base.height * scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round((b[2] - b[0]) * base.width * scale))
      canvas.height = Math.max(1, Math.round((b[3] - b[1]) * base.height * scale))
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, canvas, viewport }).promise
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      // Giải phóng bộ nhớ canvas ngay (ảnh 2400 px khá nặng).
      canvas.width = canvas.height = 0
      return img
    },
    close: () => task.destroy(),
  }
}

/** Cắt và đọc một label. Ném `LabelError` (hoặc lỗi PDF) khi không cắt được: không gửi label đó. */
export async function cutLabel(fileName: string, bytes: Uint8Array): Promise<LabelResult> {
  const page = await openPdf(bytes)
  try {
    return await processLabel(fileName, bytes, page, readCode128)
  } finally {
    await page.close()
  }
}
