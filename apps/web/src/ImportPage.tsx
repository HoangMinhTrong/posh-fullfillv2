// Trang chính: chọn thư mục `Fullfill` một lần, app tự quét và nạp đơn của 3 ngày gần nhất (E01-REQ-01..13, OKR-1),
// rồi cắt label mới, đọc tracking và gửi lên server (E01-REQ-14..24).
import { MAX_LABEL_PDF, dateToFolder, importWindow, normalizeTracking, scanRoot, type FoundFile } from '@pf/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError, api, type ImportBatch, type ImportResult, type ImportRow, type RowLabel } from './api.ts'
import { askPermission, asScanDir, folderPermission, folderSupported, pickFolder, savedFolder, type FsDirHandle } from './folder.ts'

type Folder =
  | { kind: 'unsupported' }
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'prompt'; handle: FsDirHandle }
  | { kind: 'ready'; handle: FsDirHandle }

interface ScanState {
  running: boolean
  /** Tiến độ khi đang chạy: "Đang cắt label 12/50". */
  progress?: string
  summary?: string
  error?: string
}

/** Kết quả phần label của một lần quét. */
interface LabelTally {
  saved: number
  unchanged: number
  noTracking: number
  /** Không cắt được: không gửi. */
  uncut: string[]
  /** Cắt được nhưng gửi không được. */
  failed: string[]
  /** Lớn hơn `MAX_LABEL_PDF`: không cắt, không gửi. */
  tooBig: string[]
  stale: number
}

const emptyTally = (): LabelTally => ({ saved: 0, unchanged: 0, noTracking: 0, uncut: [], failed: [], tooBig: [], stale: 0 })

/** Nhường luồng chính giữa hai label để trang không đứng. */
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0))

const dm = (iso: string) => dateToFolder(iso).slice(0, 5).replace('-', '/')
const usd = (v: string | null) => (v == null ? '' : `$${v}`)
const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function summarize(results: ImportResult[], failed: string[], stale: number, labels: LabelTally): string {
  const n = (s: ImportResult['status']) => results.filter((r) => r.status === s).length
  const rows = results.reduce((s, r) => s + r.newRows, 0)
  const parts = [
    n('created') && `${n('created')} lô mới`,
    n('updated') && `${n('updated')} lô có thêm đơn`,
    n('unchanged') && `${n('unchanged')} lô không đổi`,
    n('error') && `${n('error')} file hỏng`,
    failed.length && `${failed.length} file gửi không được`,
    stale + labels.stale && `${stale + labels.stale} file của thư mục đã quá 3 ngày nên bỏ qua`,
  ].filter(Boolean)
  const labelParts = [
    labels.saved && `${labels.saved} label mới cắt`,
    labels.unchanged && `${labels.unchanged} label không đổi`,
    labels.noTracking && `${labels.noTracking} label cần nhập tracking`,
    labels.uncut.length && `${labels.uncut.length} label không cắt được`,
    labels.failed.length && `${labels.failed.length} label gửi không được`,
    labels.tooBig.length && `${labels.tooBig.length} file quá lớn`,
  ].filter(Boolean)
  const total = results.length + failed.length + stale
  return [
    total ? `Đã quét ${total} file orders.json: ${parts.join(', ') || 'không có gì mới'}. ${rows > 0 ? `Thêm ${rows} dòng.` : 'Không có dòng mới.'}` : 'Không có orders.json nào.',
    labelParts.length ? `Label: ${labelParts.join(', ')}.` : 'Không có label nào.',
  ].join(' ')
}

/**
 * E01-REQ-14..23: label mới hoặc đã đổi (khác SHA-256 trên server) → cắt, đọc tracking, gửi. Từng label một.
 * Label không cắt được thì không gửi (Never: gửi label mà không cắt được).
 */
async function sendLabels(files: FoundFile[], onProgress: (text: string) => void): Promise<LabelTally> {
  const tally = emptyTally()
  if (files.length === 0) return tally
  const known = new Map((await api.imports()).labels.map((l) => [`${l.shop}|${l.date}|${l.fileName}`, l.fileHash]))
  // Nạp pdf.js, pdf-lib, zxing khi thật sự có label (gói lớn).
  const { cutLabel, sha256Hex } = await import('./label.ts')

  const todo: { f: FoundFile; bytes: Uint8Array }[] = []
  for (const f of files) {
    try {
      const bytes = await f.file.bytes()
      if (bytes.length > MAX_LABEL_PDF) {
        tally.tooBig.push(f.fileName)
        continue
      }
      if (known.get(`${f.shop}|${f.date}|${f.name}`) === (await sha256Hex(bytes))) tally.unchanged++
      else todo.push({ f, bytes })
    } catch {
      tally.uncut.push(f.fileName)
    }
  }
  for (const [i, { f, bytes }] of todo.entries()) {
    onProgress(`Đang cắt label ${i + 1}/${todo.length}`)
    await yieldToUi()
    let cut
    try {
      cut = await cutLabel(f.name, bytes)
    } catch {
      tally.uncut.push(f.fileName)
      continue
    }
    try {
      await api.uploadLabel({ shop: f.shop, date: f.date, fileName: f.name, tracking: cut.tracking, review: cut.review, original: bytes, cropped: cut.cropped })
      tally.saved++
      if (!cut.tracking) tally.noTracking++
    } catch (e) {
      if (e instanceof ApiError && e.code === 'OUT_OF_WINDOW') tally.stale++
      else tally.failed.push(f.fileName)
    }
  }
  return tally
}

export function ImportPage() {
  const qc = useQueryClient()
  const view = useQuery({ queryKey: ['imports'], queryFn: api.imports })
  const [folder, setFolder] = useState<Folder>(() => (folderSupported() ? { kind: 'loading' } : { kind: 'unsupported' }))
  const [scan, setScan] = useState<ScanState>({ running: false })
  const autoScanned = useRef(false)

  const runScan = useCallback(
    async (handle: FsDirHandle) => {
      setScan({ running: true })
      try {
        const found = await scanRoot(asScanDir(handle), importWindow(new Date()))
        if (found.length === 0) {
          setScan({
            running: false,
            summary: `Không thấy thư mục ngày nào của hôm nay, hôm qua hay hôm kia trong “${handle.name}”. Kiểm lại đã chọn đúng thư mục Fullfill chưa.`,
          })
          return
        }
        const results: ImportResult[] = []
        const failed: string[] = []
        let stale = 0
        for (const f of found.filter((x) => x.kind === 'orders')) {
          try {
            results.push(await api.importFile({ shop: f.shop, date: f.date, fileName: f.fileName, content: await f.file.text() }))
          } catch (e) {
            // Máy lệch giờ hoặc vừa qua nửa đêm: server thấy ngày đã ra khỏi cửa sổ, thử lại cũng vô ích.
            if (e instanceof ApiError && e.code === 'OUT_OF_WINDOW') stale++
            else failed.push(f.fileName)
          }
        }
        // Lỗi ở bước label (mạng, nạp pdf.js/wasm) không làm mất kết quả nạp orders.json.
        let labels = emptyTally()
        let labelStageError: string | null = null
        try {
          labels = await sendLabels(
            found.filter((x) => x.kind === 'label'),
            (progress) => setScan({ running: true, progress }),
          )
        } catch {
          labelStageError = 'Không xử lý được label lần này (mạng hoặc trình duyệt không tải được bộ cắt label).'
        }
        const problems = [
          labelStageError,
          labels.tooBig.length && `File quá ${MAX_LABEL_PDF / 1024 / 1024} MB nên không cắt, không gửi: ${labels.tooBig.join(', ')}. Label thật chỉ khoảng 80 KB: kiểm lại file.`,
          failed.length && `Gửi không được: ${failed.join(', ')}.`,
          labels.failed.length && `Label gửi không được: ${labels.failed.join(', ')}.`,
          labels.uncut.length && `Label không cắt được nên chưa gửi: ${labels.uncut.join(', ')}. Mở file kiểm lại.`,
        ].filter(Boolean)
        setScan({
          running: false,
          summary: summarize(results, failed, stale, labels),
          error: problems.length ? `${problems.join(' ')} Bấm Quét lại để thử lần nữa.` : undefined,
        })
      } catch (e) {
        // Thư mục bị đổi tên, xoá hoặc quyền bị thu giữa chừng.
        const name = e instanceof DOMException ? e.name : ''
        if (name === 'NotAllowedError' || name === 'SecurityError') setFolder({ kind: 'prompt', handle })
        setScan({
          running: false,
          error: name === 'NotFoundError' ? `Không mở được thư mục “${handle.name}”: có thể đã bị đổi tên hoặc chuyển chỗ. Chọn lại thư mục.` : `Không đọc được thư mục “${handle.name}”. Thử Quét lại.`,
        })
      } finally {
        qc.invalidateQueries({ queryKey: ['imports'] })
      }
    },
    [qc],
  )

  // OKR-1: mở app là tự quét nếu thư mục đã chọn và còn quyền.
  useEffect(() => {
    if (!folderSupported()) return
    let live = true
    ;(async () => {
      const handle = await savedFolder().catch(() => null)
      if (!live) return
      if (!handle) return setFolder({ kind: 'none' })
      const perm = await folderPermission(handle).catch(() => 'prompt' as const)
      if (!live) return
      if (perm !== 'granted') return setFolder({ kind: 'prompt', handle })
      setFolder({ kind: 'ready', handle })
      if (!autoScanned.current) {
        autoScanned.current = true
        void runScan(handle)
      }
    })()
    return () => {
      live = false
    }
  }, [runScan])

  const choose = async () => {
    try {
      const handle = await pickFolder()
      if (!handle) return
      setFolder({ kind: 'ready', handle })
      await runScan(handle)
    } catch {
      setScan({ running: false, error: 'Không chọn được thư mục. Thử lại.' })
    }
  }

  // E01-REQ-04: từ chối thì giữ nút, không quét.
  const allow = async (handle: FsDirHandle) => {
    const perm = await askPermission(handle).catch(() => 'denied' as const)
    if (perm !== 'granted') {
      setScan({ running: false, error: 'Chưa có quyền đọc thư mục, nên app chưa quét. Bấm “Cho phép đọc thư mục” rồi chọn Cho phép.' })
      return
    }
    setFolder({ kind: 'ready', handle })
    await runScan(handle)
  }

  return (
    <section className="intake" aria-labelledby="intake-title">
      <div className="screen__head">
        <h1 id="intake-title">Nạp đơn</h1>
        <p>App đọc thư mục Fullfill của hôm nay, hôm qua và hôm kia, tách mỗi áo thành một dòng, cắt label 4×6 và đọc tracking. App chỉ đọc, không sửa file nào.</p>
      </div>

      <FolderBar folder={folder} scanning={scan.running} onChoose={choose} onAllow={allow} onRescan={runScan} />

      <div aria-live="polite">
        {scan.running && scan.progress && <p className="intake__summary">{scan.progress}</p>}
        {scan.summary && <p className="intake__summary">{scan.summary}</p>}
        {scan.error && (
          <p className="notice" role="alert">
            {scan.error}
          </p>
        )}
      </div>

      {view.isPending ? (
        <Loading />
      ) : view.isError ? (
        <div className="notice notice__row" role="alert">
          <span>{view.error.message}</span>
          <button className="btn btn--card" onClick={() => view.refetch()}>
            Tải lại
          </button>
        </div>
      ) : (
        <>
          <Batches batches={view.data.batches} />
          <Rows rows={view.data.rows} />
        </>
      )}
    </section>
  )
}

function FolderBar(p: {
  folder: Folder
  scanning: boolean
  onChoose: () => void
  onAllow: (h: FsDirHandle) => void
  onRescan: (h: FsDirHandle) => void
}) {
  const { folder, scanning } = p
  if (folder.kind === 'unsupported')
    return (
      <p className="notice" role="alert">
        Dùng Chrome hoặc Edge trên máy tính để chọn thư mục.
      </p>
    )
  if (folder.kind === 'loading')
    return (
      <div className="folder" aria-busy="true">
        <span className="skeleton skeleton--wide" />
      </div>
    )
  if (folder.kind === 'none')
    return (
      <div className="folder">
        <div className="folder__text">
          <span className="folder__label">Chưa chọn thư mục</span>
          <span className="folder__hint">Chọn thư mục Fullfill (chứa các thư mục ngày như 08-12-2026) một lần trên máy này.</span>
        </div>
        <button className="btn btn--ink" onClick={p.onChoose}>
          Chọn thư mục Fullfill
        </button>
      </div>
    )
  const { handle } = folder
  return (
    <div className="folder">
      <div className="folder__text">
        <span className="folder__label">Thư mục</span>
        <span className="folder__name">{handle.name}</span>
        {folder.kind === 'prompt' && <span className="folder__hint">Trình duyệt cần bạn cho phép đọc lại thư mục này.</span>}
      </div>
      <div className="folder__actions">
        {folder.kind === 'prompt' ? (
          <button className="btn btn--ink" onClick={() => p.onAllow(handle)}>
            Cho phép đọc thư mục
          </button>
        ) : (
          <button className="btn btn--ink" disabled={scanning} onClick={() => p.onRescan(handle)}>
            {scanning ? 'Đang quét…' : 'Quét lại'}
          </button>
        )}
        <button className="btn btn--text" disabled={scanning} onClick={p.onChoose}>
          Chọn thư mục khác
        </button>
      </div>
    </div>
  )
}

function Batches({ batches }: { batches: ImportBatch[] }) {
  return (
    <section className="intake__part" aria-labelledby="batches-title">
      <h2 id="batches-title">Lô nạp</h2>
      {batches.length === 0 ? (
        <p className="intake__empty">Chưa có lô nào của hôm nay, hôm qua hay hôm kia.</p>
      ) : (
        <table className="roster intake__table">
          <thead>
            <tr>
              <th scope="col">Ngày</th>
              <th scope="col">Shop</th>
              <th scope="col">Đơn</th>
              <th scope="col">Dòng</th>
              <th scope="col">Label</th>
              <th scope="col">Chưa có label</th>
              <th scope="col">Người nạp</th>
              <th scope="col">Quét lúc</th>
            </tr>
          </thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id} data-error={!!b.error}>
                <td data-label="Ngày" className="intake__num">
                  {dm(b.date)}
                </td>
                <td data-label="Shop">{b.shop}</td>
                {b.error ? (
                  <td data-label="Lỗi" colSpan={2} className="intake__error">
                    {b.error}
                  </td>
                ) : (
                  <>
                    <td data-label="Đơn" className="intake__num">
                      {b.orderCount}
                    </td>
                    <td data-label="Dòng" className="intake__num">
                      {b.rowCount}
                    </td>
                  </>
                )}
                <td data-label="Label">
                  <span className="intake__num">{b.labelCount}</span>
                  {b.unmatchedLabels.length > 0 && (
                    <span className="intake__note">Không gắn đơn: {b.unmatchedLabels.join(', ')}</span>
                  )}
                </td>
                <td data-label="Chưa có label">
                  {b.error ? null : b.skipped.length === 0 ? (
                    <span className="intake__muted">Không</span>
                  ) : (
                    <span>
                      Bỏ {b.skipped.length} đơn: <span className="intake__muted">{b.skipped.map((s) => s.buyer).join(', ')}</span>
                    </span>
                  )}
                </td>
                <td data-label="Người nạp">
                  {b.importedBy}
                  {b.scannedBy !== b.importedBy && <span className="intake__muted"> · quét lại: {b.scannedBy}</span>}
                </td>
                <td data-label="Quét lúc">
                  <time className="roster__when" dateTime={b.scannedAt}>
                    {when(b.scannedAt)}
                  </time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Tải từng file PDF 4×6, mỗi label một lần (bundle chỉ một file). */
async function downloadLabels(ids: string[]) {
  for (const id of ids) {
    const a = document.createElement('a')
    a.href = api.croppedUrl(id)
    a.download = ''
    document.body.append(a)
    a.click()
    a.remove()
    // Chrome bỏ qua lượt tải dồn dập; giãn ra một chút.
    await new Promise((r) => setTimeout(r, 400))
  }
}

function Rows({ rows }: { rows: ImportRow[] }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [downloading, setDownloading] = useState(false)
  // Dòng đã biến mất (đổi cửa sổ ngày) thì bỏ khỏi lựa chọn.
  const chosen = useMemo(() => rows.filter((r) => picked.has(r.id)), [rows, picked])
  const labelIds = useMemo(() => [...new Set(chosen.flatMap((r) => (r.label ? [r.label.id] : [])))], [chosen])
  const withLabel = rows.filter((r) => r.label)
  const allPicked = withLabel.length > 0 && withLabel.every((r) => picked.has(r.id))
  const needCheck = rows.filter((r) => r.label && needsCheck(r.label)).length

  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleAll = () => setPicked(allPicked ? new Set() : new Set(withLabel.map((r) => r.id)))
  const download = async () => {
    setDownloading(true)
    try {
      await downloadLabels(labelIds)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <section className="intake__part" aria-labelledby="rows-title">
      <div className="intake__bar">
        <h2 id="rows-title">
          Dòng fulfill <span className="intake__count">{rows.length}</span>
        </h2>
        {needCheck > 0 && <span className="intake__flag">{needCheck} dòng cần kiểm tra label</span>}
        <button className="btn btn--ink intake__download" disabled={labelIds.length === 0 || downloading} onClick={download}>
          {downloading ? 'Đang tải…' : `Tải label (${labelIds.length})`}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="intake__empty">Chưa có dòng nào. Dòng hiện ở đây sau khi app quét được đơn đã tải label.</p>
      ) : (
        <table className="roster intake__table">
          <thead>
            <tr>
              <th scope="col" className="intake__pick">
                <input type="checkbox" aria-label="Chọn mọi dòng có label" checked={allPicked} disabled={withLabel.length === 0} onChange={toggleAll} />
              </th>
              <th scope="col">Áo</th>
              <th scope="col">Size</th>
              <th scope="col">Giá</th>
              <th scope="col">Earning</th>
              <th scope="col">Buyer</th>
              <th scope="col">Tracking</th>
              <th scope="col">Shop</th>
              <th scope="col">Người nạp</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} data-picked={picked.has(r.id)}>
                <td className="intake__pick">
                  <input
                    type="checkbox"
                    aria-label={`Chọn dòng ${r.title || r.orderId}`}
                    checked={picked.has(r.id)}
                    disabled={!r.label}
                    onChange={() => toggle(r.id)}
                  />
                </td>
                <td data-label="Áo">
                  <span className="garment">
                    {r.image ? <img className="garment__pic" src={r.image} alt="" width={40} height={40} loading="lazy" referrerPolicy="no-referrer" /> : <span className="garment__pic" />}
                    <span className="garment__text">
                      <span className="garment__title">{r.placeholder ? <span className="intake__muted">Label lạc: đơn chưa có trong orders.json</span> : r.title || 'Không có tên'}</span>
                      <span className="garment__meta">
                        {r.itemCount > 1 && `Bundle ${r.itemNo}/${r.itemCount} · `}
                        {r.sides === 2 && '2 mặt · '}
                        <span className="intake__num">{r.orderId}</span>
                      </span>
                    </span>
                  </span>
                </td>
                <td data-label="Size">{r.size}</td>
                <td data-label="Giá" className="intake__num">
                  {usd(r.price)}
                </td>
                <td data-label="Earning" className="intake__num">
                  {usd(r.earning)}
                </td>
                <td data-label="Buyer">{r.buyer}</td>
                <td data-label="Tracking">
                  <TrackingCell label={r.label} />
                </td>
                <td data-label="Shop">
                  {r.shop} <span className="intake__muted">· {dm(r.date)}</span>
                </td>
                <td data-label="Người nạp">{r.createdBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Cờ "cần kiểm tra": chưa có tracking, hoặc máy cắt có lý do nghi ngờ mà chưa ai nhập tay xác nhận. */
const needsCheck = (l: RowLabel) => !l.tracking || (l.review !== '' && l.trackingSource !== 'manual')

/** E01-REQ-18, 19: tracking đọc được, cờ cần kiểm tra, ô nhập tay. */
function TrackingCell({ label }: { label: RowLabel | null }) {
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (tracking: string) => api.setTracking(label!.id, tracking),
    onSuccess: () => {
      setEditing(false)
      setValue('')
      setError(null)
      return qc.invalidateQueries({ queryKey: ['imports'] })
    },
    onError: (e) => setError(e.message),
  })
  if (!label) return <span className="intake__muted">Chưa có label</span>

  const open = editing || !label.tracking
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!normalizeTracking(value)) {
      setError('Tracking cần 20 hoặc 22 số (USPS) hay 1Z… (UPS).')
      return
    }
    save.mutate(value)
  }
  const inputId = `tracking-${label.id}`
  return (
    <div className="track">
      {label.tracking && (
        <span className="track__value">
          <span className="intake__num">{label.tracking}</span>
          {label.trackingSource === 'manual' && <span className="track__src">nhập tay</span>}
        </span>
      )}
      {needsCheck(label) && (
        <span className="intake__flag" title={label.review || undefined}>
          Cần kiểm tra{label.review ? `: ${label.review}` : ''}
        </span>
      )}
      {open ? (
        <form className="track__form" onSubmit={submit} noValidate>
          <label className="visually-hidden" htmlFor={inputId}>
            Tracking của {label.fileName}
          </label>
          <input
            id={inputId}
            className="field track__field"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="Nhập tracking"
            value={value}
            aria-invalid={!!error}
            aria-describedby={error ? `${inputId}-err` : undefined}
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
          />
          <button className="btn btn--card" type="submit" disabled={save.isPending || value.trim() === ''}>
            {save.isPending ? 'Đang lưu…' : 'Lưu'}
          </button>
          {editing && (
            <button className="btn btn--text" type="button" onClick={() => (setEditing(false), setError(null), setValue(''))}>
              Huỷ
            </button>
          )}
          {error && (
            <span id={`${inputId}-err`} className="intake__error track__error" role="alert">
              {error}
            </span>
          )}
        </form>
      ) : (
        <button className="btn btn--text track__edit" onClick={() => (setEditing(true), setValue(label.tracking ?? ''))}>
          Sửa
        </button>
      )}
    </div>
  )
}

function Loading() {
  return (
    <table className="roster intake__part" aria-busy="true">
      <caption className="visually-hidden">Đang tải…</caption>
      <tbody>
        {[0, 1, 2].map((i) => (
          <tr key={i}>
            <td><span className="skeleton skeleton--mid" /></td>
            <td><span className="skeleton skeleton--short" /></td>
            <td><span className="skeleton skeleton--short" /></td>
            <td><span className="skeleton skeleton--wide" /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
