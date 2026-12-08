// Tạo fixture label đã ẩn thông tin khách từ label thật (OKR-6). Chỉ đọc thư mục Fullfill.
//   npx tsx scripts/make-label-fixtures.mts ~/Documents/Fullfill/08-12-2026
// Label của Poshmark là một ảnh trong PDF, không có lớp chữ (`getTextContent` rỗng), nên không tô theo ô chữ được.
// Cách ẩn: giữ lại đúng dải viền của khung 4×6 và vùng vạch của mã vạch tracking; mọi điểm ảnh khác tô trắng
// (tên, địa chỉ, số tracking in chữ, logo). Kiểm mắt từng PNG trước khi commit.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { readBarcodes } from 'zxing-wasm/reader'
import { DETECT_PX, cropRgba, detectBox, toGray } from '../packages/core/src/label/label.ts'
import { parseTracking } from '../packages/core/src/label/tracking.ts'
import { encodeGrayPng, grayToRgba, openPdfNode, readBarcodesNode, type GrayImage } from '../packages/core/src/label/testing.ts'

const dayDir = process.argv[2]
if (!dayDir) throw new Error('Cần đường dẫn thư mục ngày, ví dụ ~/Documents/Fullfill/08-12-2026')
const OUT = new URL('../packages/core/src/label/fixtures/', import.meta.url).pathname
mkdirSync(OUT, { recursive: true })
await readBarcodesNode({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) // nạp wasm

const files = readdirSync(dayDir, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.pdf'))
  .sort()

/** Ảnh xám → PDF một trang khổ `wPt`×`hPt` bọc PNG. */
async function wrapPng(png: Uint8Array, wPt: number, hPt: number) {
  const doc = await PDFDocument.create()
  const img = await doc.embedPng(png)
  doc.addPage([wPt, hPt]).drawImage(img, { x: 0, y: 0, width: wPt, height: hPt })
  return doc.save({ useObjectStreams: false })
}

function rotate90(g: GrayImage): GrayImage {
  // Xoay ngược chiều kim đồng hồ: label nằm ngang trên trang ngang.
  const out = new Uint8Array(g.data.length)
  const w = g.height
  const h = g.width
  for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) out[(g.width - 1 - x) * w + y] = g.data[y * g.width + x]!
  return { data: out, width: w, height: h }
}

const expected: Record<string, { tracking: string; box: number[] }> = {}
let first: { name: string; gray: GrayImage; box: number[]; bar: number[]; wPt: number; hPt: number } | null = null

for (const rel of files) {
  const name = rel.split('/').pop()!
  const bytes = new Uint8Array(readFileSync(join(dayDir, rel)))
  const page = await openPdfNode(bytes)
  // Tìm khung ở độ phân giải như app, rồi render cả trang nét hơn (cạnh ngắn của khung = 1600 px) để mã vạch
  // trong fixture đọc được như bản gốc ở lần thử thứ hai của app.
  const probe = await page.render(Math.min(2.5, DETECT_PX / Math.max(page.width, page.height)))
  const pre = detectBox(toGray(probe), probe.width, probe.height)
  if (!pre) throw new Error(`${rel}: không thấy nội dung`)
  const scale = 1600 / Math.min((pre.box[2] - pre.box[0]) * page.width, (pre.box[3] - pre.box[1]) * page.height)
  const full = await page.render(scale)
  await page.close()
  const { width: w, height: h } = full
  const gray = toGray(full)
  const found = detectBox(gray, w, h)
  if (!found) throw new Error(`${rel}: không thấy nội dung`)
  const [bx0, by0, bx1, by1] = [Math.round(found.box[0] * w), Math.round(found.box[1] * h), Math.round(found.box[2] * w), Math.round(found.box[3] * h)]

  const crop = cropRgba(full, found.box)
  const codes = await readBarcodes(crop as Parameters<typeof readBarcodes>[0], { formats: ['Code128'], tryHarder: true, maxNumberOfSymbols: 4 })
  const code = codes.find((c) => parseTracking(c.text) !== '')
  if (!code) throw new Error(`${rel}: không đọc được mã vạch tracking`)
  const ps = [code.position.topLeft, code.position.topRight, code.position.bottomLeft, code.position.bottomRight].map((p) => ({ x: p.x + bx0, y: p.y + by0 }))
  // Mở rộng ngang để giữ vùng lặng; dọc chỉ 1 px để không lấy dòng số in dưới mã vạch.
  const bar = [Math.min(...ps.map((p) => p.x)) - 40, Math.min(...ps.map((p) => p.y)) - 2, Math.max(...ps.map((p) => p.x)) + 40, Math.max(...ps.map((p) => p.y)) + 2]

  const strip = Math.max(4, Math.round(Math.min(bx1 - bx0, by1 - by0) * 0.012))
  const keep = (x: number, y: number) => {
    const inBar = x >= bar[0]! && x <= bar[2]! && y >= bar[1]! && y <= bar[3]!
    const inBox = x >= bx0 && x < bx1 && y >= by0 && y < by1
    const nearEdge = x < bx0 + strip || x >= bx1 - strip || y < by0 + strip || y >= by1 - strip
    return inBar || (inBox && nearEdge)
  }
  const anon = new Uint8Array(w * h).fill(255)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (keep(x, y)) anon[y * w + x] = gray[y * w + x]! < 128 ? 0 : 255
  // Viền khung gốc chỉ ~2 px ở độ phân giải này; khi app thu nhỏ còn 1800 px thì mờ đi. Kẻ lại viền 5 px đúng chỗ khung gốc.
  const line = 5
  for (let y = by0; y < by1; y++)
    for (let x = bx0; x < bx1; x++) if (x < bx0 + line || x >= bx1 - line || y < by0 + line || y >= by1 - line) anon[y * w + x] = 0
  const img = { data: anon, width: w, height: h }
  const png = encodeGrayPng(img)

  const check = await readBarcodesNode(grayToRgba(img))
  if (!check.some((c) => parseTracking(c.text) === parseTracking(code.text))) throw new Error(`${rel}: bản ẩn không đọc được mã vạch`)

  const stem = name.replace(/\.pdf$/, '')
  writeFileSync(join(OUT, `${stem}.png`), png)
  writeFileSync(join(OUT, `${stem}.pdf`), await wrapPng(png, page.width, page.height))
  expected[`${stem}.pdf`] = { tracking: parseTracking(code.text), box: found.box.map((v) => +v.toFixed(4)) }
  first ??= { name: stem, gray: img, box: [bx0, by0, bx1, by1], bar, wPt: page.width, hPt: page.height }
  console.log(`${rel}: khung ${found.box.map((v) => v.toFixed(3)).join(',')}, ${png.length} byte`)
}

if (first) {
  // Label nằm ngang: xoay cả trang 90°, trang ra khổ ngang (E01-REQ-15).
  const rot = rotate90(first.gray)
  const rotPng = encodeGrayPng(rot)
  writeFileSync(join(OUT, 'ngang.png'), rotPng)
  writeFileSync(join(OUT, 'ngang.pdf'), await wrapPng(rotPng, first.hPt, first.wPt))

  // Không có khung kín: chỉ còn mã vạch (E01-REQ-16).
  const { width: w, height: h } = first.gray
  const [x0, y0, x1, y1] = first.bar as [number, number, number, number]
  const bare = new Uint8Array(w * h).fill(255)
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) bare[y * w + x] = first.gray.data[y * w + x]!
  const barePng = encodeGrayPng({ data: bare, width: w, height: h })
  writeFileSync(join(OUT, 'khong-khung.png'), barePng)
  writeFileSync(join(OUT, 'khong-khung.pdf'), await wrapPng(barePng, first.wPt, first.hPt))
  expected['ngang.pdf'] = expected[`${first.name}.pdf`]!
  expected['khong-khung.pdf'] = { tracking: expected[`${first.name}.pdf`]!.tracking, box: [] }
}

writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 2) + '\n')
console.log(`Đã ghi ${Object.keys(expected).length} fixture vào ${OUT}`)
