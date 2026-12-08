import { describe, expect, it } from 'vitest'
import { dateToFolder, folderToDate, importWindow, scanRoot, type ScanDir, type ScanEntry } from './scan.ts'

/** Thư mục giả: object lồng nhau, chuỗi = file. Ghi lại file nào bị đọc. */
function fakeDir(name: string, tree: Record<string, unknown>, reads: string[] = []): ScanDir {
  return {
    kind: 'directory',
    name,
    async *children(): AsyncIterable<ScanEntry> {
      for (const [k, v] of Object.entries(tree)) {
        if (typeof v === 'string') yield { kind: 'file', name: k, text: async () => (reads.push(k), v), bytes: async () => (reads.push(k), new TextEncoder().encode(v)) }
        else yield fakeDir(k, v as Record<string, unknown>, reads)
      }
    },
  }
}

describe('importWindow', () => {
  it('3 ngày theo giờ Việt Nam: 23:30 UTC ngày 7 là ngày 8 ở VN', () => {
    expect(importWindow(new Date('2026-12-07T23:30:00Z'))).toEqual(['2026-12-08', '2026-12-07', '2026-12-06'])
    expect(importWindow(new Date('2026-12-07T16:59:00Z'))).toEqual(['2026-12-07', '2026-12-06', '2026-12-05'])
  })
  it('qua tháng, qua năm', () => {
    expect(importWindow(new Date('2027-01-01T03:00:00Z'))).toEqual(['2027-01-01', '2026-12-31', '2026-12-30'])
  })
})

describe('folderToDate', () => {
  it('dd-mm-yyyy → yyyy-mm-dd; tên khác hoặc ngày không có thật → null', () => {
    expect(folderToDate('08-12-2026')).toBe('2026-12-08')
    expect(folderToDate('Bao-cao')).toBeNull()
    expect(folderToDate('31-02-2026')).toBeNull()
    expect(folderToDate('8-12-2026')).toBeNull()
    expect(dateToFolder('2026-12-08')).toBe('08-12-2026')
  })
})

describe('scanRoot (E01-REQ-02, 03)', () => {
  const tree = {
    '08-12-2026': {
      trudismith965: { 'orders.json': '{"a":1}', '6b16baa5cb00f344aaa1a661.pdf': 'pdf' },
      danielle78999: { 'orders.json': '{"b":1}' },
      'chi-co-pdf': { 'x.pdf': 'pdf' },
    },
    '07-12-2026': { trudismith965: { 'orders.json': '{}' } },
    '01-12-2026': { trudismith965: { 'orders.json': '{}' } },
    'Bao-cao': { x: { 'orders.json': '{}' } },
    'orders.json': '{}',
  }

  it('chỉ lấy thư mục trong cửa sổ ngày; orders.json trước label; Shop chỉ có label vẫn lấy; không đọc file', async () => {
    const reads: string[] = []
    const found = await scanRoot(fakeDir('Fullfill', tree, reads), ['2026-12-08', '2026-12-07', '2026-12-06'])
    expect(found.map((f) => [f.kind, f.date, f.shop, f.fileName])).toEqual([
      ['label', '2026-12-08', 'chi-co-pdf', '08-12-2026/chi-co-pdf/x.pdf'],
      ['orders', '2026-12-08', 'danielle78999', '08-12-2026/danielle78999/orders.json'],
      ['orders', '2026-12-08', 'trudismith965', '08-12-2026/trudismith965/orders.json'],
      ['label', '2026-12-08', 'trudismith965', '08-12-2026/trudismith965/6b16baa5cb00f344aaa1a661.pdf'],
      ['orders', '2026-12-07', 'trudismith965', '07-12-2026/trudismith965/orders.json'],
    ])
    expect(found[3]!.name).toBe('6b16baa5cb00f344aaa1a661.pdf')
    expect(reads).toEqual([])
    expect(await found[1]!.file.text()).toBe('{"b":1}')
  })

  it('file lạ, file ẩn bị bỏ; đuôi .PDF chữ hoa vẫn là label', async () => {
    const found = await scanRoot(
      fakeDir('r', { '08-12-2026': { shop: { '.DS_Store': 'x', '._a.pdf': 'x', 'note.txt': 'x', 'B.PDF': 'x', 'a.pdf': 'x' } } }),
      ['2026-12-08'],
    )
    expect(found.map((f) => [f.kind, f.name])).toEqual([
      ['label', 'a.pdf'],
      ['label', 'B.PDF'],
    ])
  })

  it('tên Shop chữ hoa → chữ thường; tên lạ bị bỏ', async () => {
    const found = await scanRoot(fakeDir('r', { '08-12-2026': { DanieLLE: { 'orders.json': '{}' }, 'a b': { 'orders.json': '{}' }, '.hidden': { 'orders.json': '{}' } } }), ['2026-12-08'])
    expect(found.map((f) => f.shop)).toEqual(['danielle'])
  })

  it('không có thư mục nào trong cửa sổ → rỗng', async () => {
    expect(await scanRoot(fakeDir('r', tree), ['2026-12-20'])).toEqual([])
  })
})
