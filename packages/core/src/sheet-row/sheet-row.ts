// Dòng fulfill → giá trị ô sheet Team (story 3.3, E03-REQ-20, 21). Hàm thuần, không I/O (AD-13).
// Port `sheetBlocks` + `prepareWrite` + `writeRows` của app cũ: số kiểu VN, ngày `d/m`, công thức ID Order, tổng bundle ở dòng đầu.
// Giá trị là chuỗi đúng như gửi Google (`USER_ENTERED`); cũng là ảnh chụp lần ghi (E03-REQ-24).
import { SHEET_FIELDS, type SheetFieldKey } from '../settings/columns.ts'

/** Trường app ghi (INV-9): bỏ ROI. */
export const WRITE_FIELDS = SHEET_FIELDS.filter((f) => f.appWrites).map((f) => f.key) as SheetFieldKey[]

/** Ô gộp của bundle (app cũ `MERGE_COLS`): ID Cus., ID Order, Earning, Cost, Label, Tracking. Chỉ dòng đầu có giá trị. */
export const MERGED_FIELDS = ['customerId', 'orderId', 'earning', 'cost', 'label', 'tracking'] as const satisfies readonly SheetFieldKey[]

export type SheetCells = Partial<Record<SheetFieldKey, string>>

export interface SheetRowItem {
  itemNo: number
  /** Số dòng trên sheet (1 = dòng tiêu đề). */
  sheetRow: number
  size: string
  color: string
  garmentType: string
  printTech: string
  designFront: string
  designBack: string
  mockupFront: string
  mockupBack: string
  variant: string
  note: string
  /** Ảnh của đơn: Mockup MT trống thì dùng ảnh này. */
  image: string | null
  earning: string | null
  cost: string | null
}

export interface SheetOrderContext {
  /** Ngày đơn `yyyy-mm-dd`. */
  orderDate: string
  /** Hôm nay `yyyy-mm-dd` (giờ VN): khác năm thì ghi cả năm. */
  today: string
  team: string
  /** Tên người ghi sổ. */
  seller: string
  /** Mã acc của shop. */
  account: string
  buyer: string
  /** Số áo của đơn: bundle thì ghi chú `Bundle i/n` khi ghi chú trống. */
  itemCount: number
  labelLink: string | null
  tracking: string | null
  /** Chữ cột thật (đã tìm theo tên) của Tên acc, ID Cus., Date cho công thức ID Order. */
  letters: { account: string; customerId: string; date: string }
}

/** Số kiểu VN: "13.60" → "13,6"; null, rỗng, không phải số → "". */
export function vnNum(v: string | number | null | undefined): string {
  if (v == null || v === '') return ''
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100).replace('.', ',') : ''
}

/** Ngày đơn → ô Date: cùng năm với hôm nay `d/m`, khác năm `d/m/yyyy`. */
export function sheetDate(iso: string, today: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return y === Number(today.slice(0, 4)) ? `${d}/${m}` : `${d}/${m}/${y}`
}

/** Công thức ID Order của sheet (dấu `;` như sheet đang dùng), theo chữ cột đã tìm. */
export function orderIdFormula(row: number, l: SheetOrderContext['letters']): string {
  return `=${l.account}${row}&"_"&SUBSTITUTE(${l.customerId}${row};"_";"")&"_"&TEXT(${l.date}${row};"DDMMYY")`
}

const sum = (values: (string | null)[]) => {
  const nums = values.filter((v): v is string => v != null && v !== '').map(Number)
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 : null
}

/**
 * E03-REQ-20, 21, INV-8: giá trị từng trường app ghi cho các áo ghi cùng lần (một bundle, hoặc áo thêm sau).
 * Áo xếp theo `item_no`. Dòng đầu giữ tổng Earning, tổng Cost, buyer, công thức, label, tracking; dòng sau trống các ô gộp.
 * Trả theo thứ tự `item_no`.
 */
export function buildOrderCells(rows: readonly SheetRowItem[], ctx: SheetOrderContext): SheetCells[] {
  const sorted = [...rows].sort((a, b) => a.itemNo - b.itemNo)
  const earning = sum(sorted.map((r) => r.earning))
  const cost = sum(sorted.map((r) => r.cost))
  const month = String(Number(ctx.orderDate.split('-')[1]))
  const date = sheetDate(ctx.orderDate, ctx.today)
  return sorted.map((r, i) => {
    const first = i === 0
    const cells: Record<SheetFieldKey, string> = {
      month,
      date,
      team: ctx.team,
      seller: ctx.seller,
      account: ctx.account,
      customerId: ctx.buyer,
      orderId: orderIdFormula(r.sheetRow, ctx.letters),
      size: r.size,
      color: r.color,
      earning: vnNum(earning),
      cost: vnNum(cost),
      roi: '',
      quantity: '1',
      status: '',
      garmentType: r.garmentType,
      label: ctx.labelLink ?? '',
      printTech: r.printTech,
      designFront: r.designFront,
      designBack: r.designBack,
      mockupFront: r.mockupFront || r.image || '',
      mockupBack: r.mockupBack,
      imageFront: '',
      sleeveLeft: '',
      sleeveRight: '',
      variant: r.variant,
      note: r.note || (ctx.itemCount > 1 ? `Bundle ${r.itemNo}/${ctx.itemCount}` : ''),
      tracking: ctx.tracking ? `'${ctx.tracking}` : '',
    }
    if (!first) for (const k of MERGED_FIELDS) cells[k] = ''
    return Object.fromEntries(WRITE_FIELDS.map((k) => [k, cells[k]])) as SheetCells
  })
}

/** Trường có giá trị khác ảnh chụp lần ghi trước (thiếu = rỗng). */
export function changedFields(values: SheetCells, snapshot: SheetCells | null | undefined): SheetFieldKey[] {
  return WRITE_FIELDS.filter((k) => (values[k] ?? '') !== (snapshot?.[k] ?? ''))
}
