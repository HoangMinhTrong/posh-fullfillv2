// Chỉ cho test và script trong Node: render PDF bằng pdf.js + @napi-rs/canvas, đọc mã vạch bằng zxing-wasm,
// đọc/ghi PNG xám. Không export từ `@pf/core` (trình duyệt có bản riêng ở `apps/web/src/label.ts`).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { deflateSync, inflateSync } from 'node:zlib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import type { BarcodeReader, Box, LabelPage, Rgba } from './label.ts'

const require = createRequire(import.meta.url)
let zxingReady = false

/** zxing-wasm trong Node: nạp file wasm có sẵn trong gói, không tải từ CDN. */
export const readBarcodesNode: BarcodeReader = async (img) => {
  if (!zxingReady) {
    const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))
    prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer }, fireImmediately: true })
    zxingReady = true
  }
  return readBarcodes(img as Parameters<typeof readBarcodes>[0], { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 4 })
}

interface NodeCanvas {
  getContext(kind: '2d'): {
    fillStyle: string
    fillRect(x: number, y: number, w: number, h: number): void
    getImageData(x: number, y: number, w: number, h: number): Rgba
  }
}

/** Mở PDF trong Node, trả trang 1 dạng `LabelPage`. Gọi `close()` khi xong. */
export async function openPdfNode(bytes: Uint8Array): Promise<LabelPage & { close(): Promise<void> }> {
  const loading = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 })
  const doc = await loading.promise
  const page = await doc.getPage(1)
  const base = page.getViewport({ scale: 1 })
  const { createCanvas } = require('@napi-rs/canvas') as { createCanvas(w: number, h: number): NodeCanvas }
  return {
    numPages: doc.numPages,
    width: base.width,
    height: base.height,
    async render(scale: number, box?: Box): Promise<Rgba> {
      const b = box ?? [0, 0, 1, 1]
      const viewport = page.getViewport({ scale, offsetX: -b[0] * base.width * scale, offsetY: -b[1] * base.height * scale })
      const w = Math.max(1, Math.round((b[2] - b[0]) * base.width * scale))
      const h = Math.max(1, Math.round((b[3] - b[1]) * base.height * scale))
      const canvas = createCanvas(w, h)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport }).promise
      const img = ctx.getImageData(0, 0, w, h)
      return { data: new Uint8ClampedArray(img.data), width: w, height: h }
    },
    close: () => loading.destroy(),
  }
}

// ---------- PNG xám 8 bit (fixture) ----------

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf: Uint8Array) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  out.set(data, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

export interface GrayImage {
  data: Uint8Array
  width: number
  height: number
}

/** Ảnh xám → PNG (màu xám 8 bit, lọc Up cho file nhỏ). */
export function encodeGrayPng({ data, width, height }: GrayImage): Uint8Array {
  const raw = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 2 // Up
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = (data[y * width + x]! - (y ? data[(y - 1) * width + x]! : 0)) & 0xff
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 0, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())])
}

/** Đọc PNG xám 8 bit không interlace (đúng loại `encodeGrayPng` ghi). */
export function decodeGrayPng(png: Uint8Array): GrayImage {
  const buf = Buffer.from(png)
  let p = 8
  let width = 0
  let height = 0
  const idat: Buffer[] = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p)
    const type = buf.toString('ascii', p + 4, p + 8)
    const body = buf.subarray(p + 8, p + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) throw new Error('Chỉ đọc PNG xám 8 bit')
    } else if (type === 'IDAT') idat.push(body)
    p += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const data = new Uint8Array(width * height)
  const bpp = 1
  for (let y = 0; y < height; y++) {
    const f = raw[y * (width + 1)]!
    for (let x = 0; x < width; x++) {
      const v = raw[y * (width + 1) + 1 + x]!
      const a = x >= bpp ? data[y * width + x - bpp]! : 0
      const b = y ? data[(y - 1) * width + x]! : 0
      const c = x >= bpp && y ? data[(y - 1) * width + x - bpp]! : 0
      let pred = 0
      if (f === 1) pred = a
      else if (f === 2) pred = b
      else if (f === 3) pred = (a + b) >> 1
      else if (f === 4) {
        const pa = Math.abs(b - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + b - 2 * c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      data[y * width + x] = (v + pred) & 0xff
    }
  }
  return { data, width, height }
}

/** Ảnh xám → RGBA cho zxing. */
export function grayToRgba({ data, width, height }: GrayImage): Rgba {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i++) out.set([data[i]!, data[i]!, data[i]!, 255], i * 4)
  return { data: out, width, height }
}
