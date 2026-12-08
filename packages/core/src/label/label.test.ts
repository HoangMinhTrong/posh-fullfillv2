import { readFileSync } from 'node:fs'
import { PDFDocument, degrees } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { LABEL_H, LABEL_W, LabelError, REVIEW, cropPdf, detectBox, processLabel, readTracking, toGray, type Rgba } from './label.ts'
import { decodeGrayPng, encodeGrayPng, openPdfNode, readBarcodesNode } from './testing.ts'
import { normalizeTracking, orderIdFromName, parseTracking } from './tracking.ts'

// Fixture: 6 label thật 08-12-2026 đã ẩn (chỉ còn viền khung và mã vạch), một bản xoay ngang, một bản không khung.
// Tạo bằng `scripts/make-label-fixtures.mts`.
const fx = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const expected = JSON.parse(readFileSync(new URL('./fixtures/expected.json', import.meta.url), 'utf8')) as Record<string, { tracking: string; box: number[] }>
const REAL = Object.keys(expected).filter((n) => /^[0-9a-f]{24}\.pdf$/.test(n))

async function run(name: string, bytes: Uint8Array = fx(name)) {
  const page = await openPdfNode(bytes)
  try {
    return await processLabel(name, bytes, page, readBarcodesNode)
  } finally {
    await page.close()
  }
}

/** Render trang 1 của PDF ra ảnh xám, để kiểm bản cắt. */
async function renderGray(bytes: Uint8Array, px = 900) {
  const page = await openPdfNode(bytes)
  try {
    const img = await page.render(px / Math.max(page.width, page.height))
    return { gray: toGray(img), width: img.width, height: img.height }
  } finally {
    await page.close()
  }
}

describe('parseTracking (E01-REQ-17)', () => {
  it('mã IMpb 420 + ZIP: lấy 22 số tracking', () => {
    expect(parseTracking('(420)070424530(94)34650110837051684991')).toBe('9434650110837051684991')
    expect(parseTracking('42012345' + '9400111899223344556677')).toBe('9400111899223344556677')
  })
  it('420 + ZIP tận cùng 92–95: bỏ đúng tiền tố, không bắt nhầm đuôi', () => {
    expect(parseTracking('42090293' + '92001902345678901234')).toBe('92001902345678901234')
    expect(parseTracking('42090293' + '9400111899223344556677')).toBe('9400111899223344556677')
    expect(parseTracking('420902931234' + '92001902345678901234')).toBe('92001902345678901234')
    expect(parseTracking('4209029' + '92001902345678901234')).toBe('')
  })
    it('20 số, UPS 1Z, mã lạ', () => {
    expect(parseTracking('92001902345678901234')).toBe('92001902345678901234')
    expect(parseTracking('1z999aa10123456784')).toBe('1Z999AA10123456784')
    expect(parseTracking('HELLO123')).toBe('')
  })
})

describe('normalizeTracking (E01-REQ-18)', () => {
  it('bỏ khoảng trắng, dấu nháy; sai định dạng → null', () => {
    expect(normalizeTracking("'9434 6501 1083 7005 1684 991")).toBeNull() // 23 số
    expect(normalizeTracking("'9434 6501 1083 7051 6849 91")).toBe('9434650110837051684991')
    expect(normalizeTracking('1z999aa1-0123456784')).toBe('1Z999AA10123456784')
    expect(normalizeTracking('12345')).toBeNull()
    expect(normalizeTracking('')).toBeNull()
  })
})

describe('orderIdFromName (E01-REQ-21)', () => {
  it('lấy 24 hex chữ thường; không có → null', () => {
    expect(orderIdFromName('6B16BAA5CB00F344AAA1A661.pdf')).toBe('6b16baa5cb00f344aaa1a661')
    expect(orderIdFromName('08-12-2026/trudi/6b16baa5cb00f344aaa1a661.pdf')).toBe('6b16baa5cb00f344aaa1a661')
    expect(orderIdFromName('scan.pdf')).toBeNull()
  })
})

describe('detectBox (E01-REQ-14, 16)', () => {
  it.each(REAL)('label thật %s: khung kín 2:3, không cờ', (name) => {
    const img = decodeGrayPng(fx(name.replace('.pdf', '.png')))
    const found = detectBox(img.data, img.width, img.height)!
    expect(found.review).toEqual([])
    found.box.forEach((v, i) => expect(v).toBeCloseTo(expected[name]!.box[i]!, 2))
  })

  it('không khung: cắt theo biên nội dung, có cờ', () => {
    const img = decodeGrayPng(fx('khong-khung.png'))
    expect(detectBox(img.data, img.width, img.height)!.review).toContain(REVIEW.noFrame)
  })

  it('trang trắng → null (không cắt được)', () => {
    expect(detectBox(new Uint8Array(100).fill(255), 10, 10)).toBeNull()
  })

  it('hai khung tách rời: cờ nhiều khung', () => {
    const w = 300
    const h = 200
    const g = new Uint8Array(w * h).fill(255)
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      for (let x = x0; x <= x1; x++) (g[y0 * w + x] = 0), (g[y1 * w + x] = 0)
      for (let y = y0; y <= y1; y++) (g[y * w + x0] = 0), (g[y * w + x1] = 0)
    }
    rect(5, 5, 124, 184)
    rect(150, 5, 269, 184)
    expect(detectBox(g, w, h)!.review).toContain(REVIEW.manyFrames)
  })
})

describe('processLabel trên label thật đã ẩn (E01-REQ-14, 17, OKR-3)', () => {
  it.each(REAL)('%s: tracking khớp, PDF cắt 1 trang 288×432, khung nằm trọn trong trang', async (name) => {
    const r = await run(name)
    expect(r.tracking).toBe(expected[name]!.tracking)
    expect(r.orderId).toBe(name.slice(0, 24))
    expect(r.review).toBe('')
    const out = await PDFDocument.load(r.cropped)
    expect(out.getPageCount()).toBe(1)
    expect(out.getPage(0).getSize()).toEqual({ width: LABEL_W, height: LABEL_H })
    // Khung của bản cắt phủ gần hết trang và không bị cắt cụt.
    const img = await renderGray(r.cropped)
    const again = detectBox(img.gray, img.width, img.height)!
    expect(again.review).toEqual([])
    const [l, t, rr, b] = again.box
    expect(l).toBeLessThan(0.03)
    expect(t).toBeLessThan(0.03)
    expect(rr).toBeGreaterThan(0.97)
    expect(b).toBeGreaterThan(0.97)
  })

  it('label nằm ngang: trang ra dọc 288×432, nội dung xoay 90°, vẫn đọc được tracking (E01-REQ-15)', async () => {
    const r = await run('ngang.pdf')
    expect(r.tracking).toBe(expected['ngang.pdf']!.tracking)
    expect(r.review).toContain(REVIEW.noOrderId)
    const out = await PDFDocument.load(r.cropped)
    expect(out.getPage(0).getSize()).toEqual({ width: LABEL_W, height: LABEL_H })
    // Sau khi xoay, mã vạch phải nằm ngang như bản dọc: đọc được trên ảnh render của bản cắt.
    const page = await openPdfNode(r.cropped)
    const img = await page.render(1600 / LABEL_W)
    await page.close()
    expect(await readTracking([img], readBarcodesNode)).toBe(expected['ngang.pdf']!.tracking)
    const again = await renderGray(r.cropped)
    expect(detectBox(again.gray, again.width, again.height)!.review).toEqual([])
  })

  it('không khung: vẫn cắt, cờ "cắt theo biên nội dung" (E01-REQ-16)', async () => {
    const r = await run('khong-khung.pdf')
    expect(r.review).toContain('cắt theo biên nội dung')
    expect((await PDFDocument.load(r.cropped)).getPage(0).getSize()).toEqual({ width: LABEL_W, height: LABEL_H })
  })

  it('không có mã vạch: tracking rỗng, cờ cần nhập tay (E01-REQ-18)', async () => {
    // Chỉ còn khung, không mã vạch.
    const img = decodeGrayPng(fx(REAL[0]!.replace('.pdf', '.png')))
    const found = detectBox(img.data, img.width, img.height)!
    const y0 = Math.round(found.box[1] * img.height) + 40
    const y1 = Math.round(found.box[3] * img.height) - 40
    const x0 = Math.round(found.box[0] * img.width) + 40
    const x1 = Math.round(found.box[2] * img.width) - 40
    for (let y = y0; y < y1; y++) img.data.fill(255, y * img.width + x0, y * img.width + x1)
    const doc = await PDFDocument.create()
    const png = await doc.embedPng(encodeGrayPng(img))
    doc.addPage([612, 792]).drawImage(png, { x: 0, y: 0, width: 612, height: 792 })
    const r = await run('scan.pdf', await doc.save())
    expect(r.tracking).toBe('')
    expect(r.orderId).toBeNull()
    expect(r.review).toContain(REVIEW.noTracking)
    expect(r.review).toContain(REVIEW.noOrderId)
  })

  it('trang trắng: LabelError, không có bản cắt', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([612, 792])
    await expect(run('a.pdf', await doc.save())).rejects.toBeInstanceOf(LabelError)
  })

  it('PDF nhiều trang: chỉ lấy trang 1, có cờ', async () => {
    const src = await PDFDocument.load(fx(REAL[0]!))
    src.addPage([612, 792])
    const r = await run(REAL[0]!, await src.save())
    expect(r.tracking).toBe(expected[REAL[0]!]!.tracking)
    expect(r.review).toBe(REVIEW.pages(2))
  })
})

describe('cropPdf', () => {
  it('không sửa byte gốc (INV-11)', async () => {
    const bytes = fx(REAL[0]!)
    const copy = bytes.slice()
    await cropPdf(bytes, [0.2646, 0.0455, 0.7351, 0.5909])
    expect(bytes).toEqual(copy)
  })

  it('trang có /Rotate 90: vẫn cắt đúng vùng đang hiện, trang ra 288×432', async () => {
    const src = await PDFDocument.load(fx(REAL[0]!))
    src.getPage(0).setRotation(degrees(90))
    const bytes = await src.save()
    const r = await run(REAL[0]!, bytes)
    expect(r.tracking).toBe(expected[REAL[0]!]!.tracking)
    const img = await renderGray(r.cropped)
    const again = detectBox(img.gray, img.width, img.height)!
    expect(again.review).toEqual([])
    expect(again.box[0]).toBeLessThan(0.03)
    expect(again.box[3]).toBeGreaterThan(0.97)
  })
})

describe('readTracking', () => {
  it('dừng ở ảnh đầu tiên có tracking, không tạo ảnh sau', async () => {
    const made: number[] = []
    function* images(): Generator<Rgba> {
      for (const i of [1, 2, 3]) {
        made.push(i)
        yield { data: new Uint8ClampedArray(4), width: i, height: 1 }
      }
    }
    const read = async (img: Rgba) => (img.width === 2 ? [{ text: 'abc' }, { text: '42012345' + '9400111899223344556677' }] : [])
    expect(await readTracking(images(), read)).toBe('9400111899223344556677')
    expect(made).toEqual([1, 2])
  })
})
