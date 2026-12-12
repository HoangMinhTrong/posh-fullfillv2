import {
  GARMENT_TYPES,
  SHEET_FIELDS,
  SIZES,
  columnLetter,
  normalizeHeader,
  parsePrice,
  stableJson,
  type ColumnMap,
  type CostEntry,
  type GeneralSettings,
} from '@pf/core'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useId, useState, type ReactNode } from 'react'
import { api, type ColumnCheck, type CostInput } from './api.ts'

// Cài đặt của admin (E05-REQ-12..15): ba phần, mỗi phần tải, sửa và lưu riêng.

export function SettingsPage() {
  return (
    <section aria-labelledby="settings-title" className="settings">
      <div className="screen__head">
        <h1 id="settings-title">Cài đặt</h1>
        <p>Cài đặt dùng chung cho cả team. Mỗi phần lưu riêng, và mỗi lần lưu đều ghi lại ai đổi gì.</p>
      </div>
      <SyncHealthPart />
      <GeneralPart />
      <CostsPart />
      <ColumnsPart />
    </section>
  )
}

// ---------- khung chung ----------

function Part({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className="part" aria-labelledby={id}>
      <header className="part__head">
        <h2 id={id}>{title}</h2>
        <p>{lede}</p>
      </header>
      {children}
    </section>
  )
}

/** Tải, lỗi, hoặc nội dung. `rows` = số dòng khung xám khi đang tải. */
function Loaded<T>({ query, rows, children }: { query: UseQueryResult<T>; rows: number; children: (data: T) => ReactNode }) {
  if (query.isPending)
    return (
      <div className="part__loading" aria-busy="true" role="status">
        <span className="visually-hidden">Đang tải…</span>
        {Array.from({ length: rows }, (_, i) => (
          <span key={i} className={`skeleton ${i % 2 ? 'skeleton--mid' : 'skeleton--wide'}`} />
        ))}
      </div>
    )
  if (query.isError)
    return (
      <div className="notice notice__row" role="alert">
        <span>{query.error.message}</span>
        <button className="btn btn--card" onClick={() => query.refetch()}>
          Tải lại
        </button>
      </div>
    )
  return <>{children(query.data)}</>
}

function SaveBar({ dirty, busy, done, label, onSave, children }: { dirty: boolean; busy: boolean; done: boolean; label: string; onSave: () => void; children?: ReactNode }) {
  return (
    <div className="part__foot">
      <button className="btn btn--ink" disabled={!dirty || busy} onClick={onSave}>
        {busy ? 'Đang lưu…' : label}
      </button>
      {children}
      <span className="part__state" role="status">
        {dirty ? 'Có thay đổi chưa lưu.' : done ? 'Đã lưu.' : ''}
      </span>
    </div>
  )
}

const ErrorNote = ({ error }: { error: Error | null }) =>
  error ? (
    <p className="notice" role="alert">
      {error.message}
    </p>
  ) : null

const NotSavedNote = () => <p className="part__note">Chưa lưu lần nào: đang hiện giá trị của app cũ.</p>

// ---------- cài đặt chung ----------

// ---------- tình trạng đồng bộ (E03-REQ-29, OKR-4) ----------

const when = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })

function SyncHealthPart() {
  const q = useQuery({ queryKey: ['admin', 'sync-health'], queryFn: api.syncHealth, refetchInterval: 60_000 })
  return (
    <Part title="Tình trạng đồng bộ" lede="Việc đồng bộ lỗi, dòng sheet bị lệch, ô người sửa trên sheet và lần đối chiếu gần nhất (mỗi 5 phút).">
      <Loaded query={q} rows={3}>
        {(h) => (
          <ul className="part__note">
            <li>
              Việc đồng bộ lỗi (dừng thử lại): {h.failedJobs.count}
              {h.failedJobs.reasons.length > 0 && (
                <ul>
                  {h.failedJobs.reasons.map((r) => (
                    <li key={r.error}>
                      {r.count} × {r.error || 'không rõ lý do'}
                    </li>
                  ))}
                </ul>
              )}
            </li>
            <li>Dòng lệch (dòng sheet đã bị xoá): {h.missingRows}</li>
            <li>
              Ô lấy từ sheet vào app: hôm nay {h.pulledToday}, 7 ngày {h.pulled7Days}
            </li>
            <li>
              Lô còn dòng chưa ghi sổ: {h.unledgeredBatches.length === 0 ? 'không có' : h.unledgeredBatches.map((b) => `${b.shop} ${b.date}`).join(', ')}
            </li>
            <li>
              Đối chiếu gần nhất:{' '}
              {h.lastReconcile
                ? `${when(h.lastReconcile.startedAt)}, đọc ${h.lastReconcile.rowsChecked} dòng, lấy ${h.lastReconcile.cellsPulled} ô, ${h.lastReconcile.rowsMissing} dòng mất`
                : 'chưa chạy'}
              {h.lastReconcile?.error && <span className="intake__flag"> Lỗi: {h.lastReconcile.error}</span>}
            </li>
          </ul>
        )}
      </Loaded>
    </Part>
  )
}

const GENERAL_KEY = ['settings', 'general']

function GeneralPart() {
  const q = useQuery({ queryKey: GENERAL_KEY, queryFn: api.general })
  return (
    <Part title="Cài đặt chung" lede="Team, Shop và nơi app đọc, ghi trên Google.">
      <Loaded query={q} rows={4}>
        {(d) => <GeneralForm initial={d.general} saved={d.saved} />}
      </Loaded>
    </Part>
  )
}

function GeneralForm({ initial, saved }: { initial: GeneralSettings; saved: boolean }) {
  const qc = useQueryClient()
  // Form chỉ lấy dữ liệu lúc mở; tải lại khi quay lại cửa sổ không xoá phần đang sửa. Lưu xong thì lấy bản server trả.
  const [base, setBase] = useState({ general: initial, saved })
  const [draft, setDraft] = useState(initial)
  const save = useMutation({
    mutationFn: api.saveGeneral,
    onSuccess: (data) => {
      qc.setQueryData(GENERAL_KEY, data)
      setBase(data)
      setDraft(data.general)
    },
  })
  const set = <K extends keyof GeneralSettings>(k: K, v: GeneralSettings[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const setShop = (i: number, patch: Partial<GeneralSettings['shops'][number]>) =>
    set('shops', draft.shops.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const dirty = !base.saved || stableJson(draft) !== stableJson(base.general)

  const text = (k: 'team' | 'sheetId' | 'tabName' | 'labelFolderId' | 'designFolderId', label: string, hint?: string) => (
    <label className="part__field">
      <span className="part__label">{label}</span>
      <input
        className="field"
        value={draft[k]}
        aria-invalid={!draft[k].trim() || undefined}
        spellCheck={false}
        onChange={(e) => set(k, e.target.value)}
      />
      {hint && <span className="part__hint">{hint}</span>}
    </label>
  )

  return (
    <>
      {!base.saved && <NotSavedNote />}
      <ErrorNote error={save.error} />
      <div className="part__grid">
        {text('team', 'Team', 'Ghi vào cột Team của sheet.')}
        {text('tabName', 'Tên tab sheet Team')}
        {text('sheetId', 'ID sheet Team', 'Phần giữa /d/ và /edit trong link sheet.')}
        {text('labelFolderId', 'ID thư mục label trên Drive')}
        {text('designFolderId', 'ID thư mục design trên Drive')}
      </div>

      <h3 className="part__sub">Shop</h3>
      {draft.shops.length === 0 ? (
        <p className="part__empty">Chưa có Shop nào.</p>
      ) : (
        <table className="roster part__table">
          <thead>
            <tr>
              <th scope="col">Closet Poshmark</th>
              <th scope="col">Mã acc</th>
              <th scope="col">
                <span className="visually-hidden">Xoá</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {draft.shops.map((s, i) => (
              <tr key={i}>
                <td data-label="Closet Poshmark">
                  <input className="field" aria-label={`Closet của Shop ${i + 1}`} value={s.closet} spellCheck={false} onChange={(e) => setShop(i, { closet: e.target.value })} />
                </td>
                <td data-label="Mã acc">
                  <input className="field part__short" aria-label={`Mã acc của Shop ${i + 1}`} value={s.code} spellCheck={false} onChange={(e) => setShop(i, { code: e.target.value })} />
                </td>
                <td>
                  <button className="btn btn--text" onClick={() => set('shops', draft.shops.filter((_, j) => j !== i))}>
                    Xoá
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button className="btn btn--text part__add" onClick={() => set('shops', [...draft.shops, { closet: '', code: '' }])}>
        Thêm Shop
      </button>

      <SaveBar dirty={dirty} busy={save.isPending} done={save.isSuccess} label="Lưu cài đặt chung" onSave={() => save.mutate(draft)} />
    </>
  )
}

// ---------- giá vốn ----------

const COSTS_KEY = ['settings', 'costs']

function CostsPart() {
  const q = useQuery({ queryKey: COSTS_KEY, queryFn: api.costs })
  return (
    <Part title="Giá vốn" lede="Giá vốn mỗi áo theo loại áo và size, đơn vị USD. Gõ 5,49 hay 5.49 đều được.">
      <Loaded query={q} rows={3}>
        {(d) => <CostsForm initial={d} />}
      </Loaded>
    </Part>
  )
}

type CostRow = CostInput & { id: number }
let nextRowId = 1
const toRow = (c: CostEntry): CostRow => ({ id: nextRowId++, garmentType: c.garmentType, size: c.size, price: c.price.replace('.', ',') })
const plain = (rows: CostRow[]) => rows.map(({ garmentType, size, price }) => ({ garmentType: garmentType.trim(), size: size.trim(), price: parsePrice(price) ?? price }))

function CostsForm({ initial }: { initial: CostEntry[] }) {
  const qc = useQueryClient()
  const [base, setBase] = useState(initial)
  const [rows, setRows] = useState(() => initial.map(toRow))
  const save = useMutation({
    mutationFn: () => api.saveCosts(rows.map(({ garmentType, size, price }) => ({ garmentType, size, price }))),
    onSuccess: (data) => {
      qc.setQueryData(COSTS_KEY, data)
      setBase(data)
      setRows(data.map(toRow))
    },
  })
  const setRow = (id: number, patch: Partial<CostInput>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const dirty = stableJson(plain(rows)) !== stableJson(base.map(({ garmentType, size, price }) => ({ garmentType, size, price })))
  const listId = useId()

  return (
    <>
      <ErrorNote error={save.error} />
      {rows.length === 0 ? (
        <p className="part__empty">Chưa có giá vốn nào. Bấm “Thêm dòng” để nhập.</p>
      ) : (
        <table className="roster part__table">
          <thead>
            <tr>
              <th scope="col">Loại áo</th>
              <th scope="col">Size</th>
              <th scope="col">Giá (USD)</th>
              <th scope="col">
                <span className="visually-hidden">Xoá</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id}>
                <td data-label="Loại áo">
                  <input className="field" list={`${listId}-types`} aria-label={`Loại áo dòng ${i + 1}`} value={r.garmentType} onChange={(e) => setRow(r.id, { garmentType: e.target.value })} />
                </td>
                <td data-label="Size">
                  <input className="field part__short" list={`${listId}-sizes`} aria-label={`Size dòng ${i + 1}`} value={r.size} onChange={(e) => setRow(r.id, { size: e.target.value })} />
                </td>
                <td data-label="Giá (USD)">
                  <input
                    className="field part__short part__num"
                    inputMode="decimal"
                    aria-label={`Giá dòng ${i + 1}`}
                    aria-invalid={(r.price.trim() !== '' && parsePrice(r.price) === null) || undefined}
                    value={r.price}
                    onChange={(e) => setRow(r.id, { price: e.target.value })}
                  />
                </td>
                <td>
                  <button className="btn btn--text" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
                    Xoá
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <datalist id={`${listId}-types`}>
        {GARMENT_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <datalist id={`${listId}-sizes`}>
        {SIZES.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <button className="btn btn--text part__add" onClick={() => setRows((rs) => [...rs, { id: nextRowId++, garmentType: rs.at(-1)?.garmentType ?? GARMENT_TYPES[0], size: '', price: '' }])}>
        Thêm dòng
      </button>
      <SaveBar dirty={dirty} busy={save.isPending} done={save.isSuccess} label="Lưu giá vốn" onSave={() => save.mutate()} />
    </>
  )
}

// ---------- Ánh xạ cột ----------

const COLUMNS_KEY = ['settings', 'columns']

function ColumnsPart() {
  const q = useQuery({ queryKey: COLUMNS_KEY, queryFn: api.columns })
  return (
    <Part
      title="Ánh xạ cột"
      lede="Tên tiêu đề ở dòng 1 của tab sheet Team cho từng trường. App tìm cột theo tên, nên sheet thêm hay đổi chỗ cột không cần sửa code. Sheet đổi tên cột thì sửa tên ở đây, bấm kiểm, rồi lưu."
    >
      <Loaded query={q} rows={6}>
        {(d) => <ColumnsForm initial={d.columns} saved={d.saved} />}
      </Loaded>
    </Part>
  )
}

function ColumnsForm({ initial, saved }: { initial: ColumnMap; saved: boolean }) {
  const qc = useQueryClient()
  const [base, setBase] = useState({ columns: initial, saved })
  const [draft, setDraft] = useState(initial)
  // Lỗi hiện ra là lỗi của việc bấm gần nhất (lưu hoặc kiểm).
  const [last, setLast] = useState<'save' | 'check'>('save')
  const save = useMutation({
    mutationFn: () => api.saveColumns(draft),
    onMutate: () => setLast('save'),
    onSuccess: (data) => {
      qc.setQueryData(COLUMNS_KEY, data)
      setBase(data)
      setDraft(data.columns)
    },
  })
  // Kết quả kiểm gắn với ánh xạ lúc bấm kiểm; dòng sửa sau đó hiện "kiểm lại".
  const check = useMutation({
    mutationFn: (map: ColumnMap) => api.checkColumns(map).then((result) => ({ map, result })),
    onMutate: () => setLast('check'),
  })
  const dirty = !base.saved || stableJson(draft) !== stableJson(base.columns)

  return (
    <>
      {!base.saved && <NotSavedNote />}
      <ErrorNote error={last === 'check' ? check.error : save.error} />
      {check.data && <CheckSummary result={check.data.result} />}
      <table className="roster part__table part__map">
        <thead>
          <tr>
            <th scope="col">Cột cũ</th>
            <th scope="col">Trường</th>
            <th scope="col">Tên cột trong sheet</th>
            <th scope="col">Kết quả kiểm</th>
          </tr>
        </thead>
        <tbody>
          {SHEET_FIELDS.map((f) => {
            const name = draft[f.key]
            const result = check.data
            const stale = result && normalizeHeader(result.map[f.key]) !== normalizeHeader(name)
            const at = result?.result.index[f.key]
            return (
              <tr key={f.key} data-missing={!!result && !stale && at === undefined}>
                <td className="part__letter" data-label="Cột cũ">
                  {f.column}
                </td>
                <td data-label="Trường">
                  {f.label}
                  {!f.appWrites && <div className="roster__email">App không ghi cột này.</div>}
                </td>
                <td data-label="Tên cột trong sheet">
                  <input
                    className="field"
                    aria-label={`Tên cột của ${f.label}`}
                    aria-invalid={!name.trim() || undefined}
                    value={name}
                    spellCheck={false}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  />
                </td>
                <td data-label="Kết quả kiểm" className="part__result">
                  {!result ? (
                    <span className="part__idle">Chưa kiểm</span>
                  ) : stale ? (
                    <span className="part__idle">Đã sửa, kiểm lại</span>
                  ) : at === undefined ? (
                    <span className="part__miss">Không có trong sheet</span>
                  ) : (
                    <span className="part__ok">Cột {columnLetter(at)}</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <SaveBar dirty={dirty} busy={save.isPending} done={save.isSuccess} label="Lưu ánh xạ" onSave={() => save.mutate()}>
        <button className="btn btn--card" disabled={check.isPending} onClick={() => check.mutate(draft)}>
          {check.isPending ? 'Đang đọc sheet…' : 'Kiểm với sheet Team'}
        </button>
      </SaveBar>
      <p className="part__note">Kiểm đọc dòng 1 của tab đã lưu ở Cài đặt chung, bằng tài khoản Google của bạn. Kiểm không lưu gì và không sửa gì trong sheet.</p>
    </>
  )
}

function CheckSummary({ result }: { result: ColumnCheck }) {
  if (result.missing.length === 0)
    return (
      <p className="part__verdict part__verdict--ok" role="status">
        Đủ cột. Tab “{result.tabName}” có đủ {SHEET_FIELDS.length} cột trong ánh xạ.
      </p>
    )
  return (
    <div className="part__verdict part__verdict--miss" role="alert">
      <p>
        Tab “{result.tabName}” thiếu {result.missing.length} cột:
      </p>
      <ul>
        {result.missing.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </div>
  )
}
