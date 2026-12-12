// Trang chính: chọn thư mục `Fullfill` một lần, app tự quét và nạp đơn của 3 ngày gần nhất (E01-REQ-01..13, OKR-1),
// rồi cắt label mới, đọc tracking và gửi lên server (E01-REQ-14..24).
// Người điền ô thiếu của từng dòng và ghi sổ dòng sẵn sàng của mỗi lô (E03-REQ-01..09).
import {
  FIELD_LABEL,
  GARMENT_TYPES,
  MAX_LABEL_PDF,
  MISSING_LABEL,
  dateToFolder,
  importWindow,
  normalizeTracking,
  scanRoot,
  type EditableField,
  type FoundFile,
  type MissingKey,
} from '@pf/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError, api, type ImportBatch, type ImportResult, type ImportRow, type LedgerResult, type RowLabel, type RowSync } from './api.ts'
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
  const view = useQuery({
    queryKey: ['imports'],
    queryFn: api.imports,
    // Lịch mỗi phút có thể đang giữ việc đồng bộ: tải lại tới khi hết dòng đang chờ.
    refetchInterval: (q) => (q.state.data?.rows.some((r) => r.sync?.state === 'pending') ? 15_000 : false),
  })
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

const missingText = (keys: readonly MissingKey[]) => keys.map((k) => MISSING_LABEL[k]).join(', ')

/** Lời báo sau khi ghi sổ một lô: số dòng ghi được, đơn bị giữ và lý do. */
function ledgerSummary(r: LedgerResult): string {
  const done = r.ledgered > 0 ? `Đã ghi sổ ${r.ledgered} dòng (${r.orders} đơn).` : 'Không có dòng mới nào để ghi sổ.'
  if (r.held.length === 0) return done
  const held = r.held.map((h) => `${h.buyer || h.orderId} (thiếu ${missingText(h.missing)})`).join('; ')
  return `${done} Giữ lại ${r.held.length} đơn: ${held}.`
}

/** E03-REQ-10: sau ghi sổ, chạy đồng bộ việc của mình tới khi hết việc đến hạn. Lỗi mạng thì thôi: lịch mỗi phút làm tiếp. */
async function drainSync() {
  // Mỗi lần gọi tối đa ~45 giây; giới hạn số vòng phòng việc cứ đến hạn lại.
  for (let i = 0; i < 20; i++) {
    const r = await api.syncRows().catch(() => null)
    if (!r || r.pending === 0) return
  }
}

function Batches({ batches }: { batches: ImportBatch[] }) {
  const qc = useQueryClient()
  const [result, setResult] = useState<{ batchId: string; text: string; error?: boolean } | null>(null)
  const ledger = useMutation({
    mutationFn: (batchId: string) => api.ledger([batchId]),
    onSuccess: (r, batchId) => {
      setResult({ batchId, text: ledgerSummary(r) })
      if (r.orders > 0) void drainSync().then(() => qc.invalidateQueries({ queryKey: ['imports'] }))
    },
    onError: (e, batchId) => setResult({ batchId, text: e.message, error: true }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['imports'] }),
  })
  const resultBatch = result && batches.find((b) => b.id === result.batchId)
  return (
    <section className="intake__part" aria-labelledby="batches-title">
      <h2 id="batches-title">Lô nạp</h2>
      <div aria-live="polite">
        {result && resultBatch && (
          <p className={result.error ? 'notice' : 'intake__summary'} role={result.error ? 'alert' : undefined}>
            {resultBatch.shop} · {dm(resultBatch.date)}: {result.text}
          </p>
        )}
      </div>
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
              <th scope="col">Ghi sổ</th>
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
                <td data-label="Ghi sổ">
                  {b.rowCount === 0 ? null : b.draftCount === 0 ? (
                    <span className="intake__muted">
                      Đã ghi sổ hết{b.ledgeredAt && <> · <time dateTime={b.ledgeredAt}>{when(b.ledgeredAt)}</time></>}
                    </span>
                  ) : (
                    <span className="ledger">
                      <button
                        className="btn btn--ink"
                        disabled={b.readyCount === 0 || ledger.isPending}
                        onClick={() => ledger.mutate(b.id)}
                      >
                        {ledger.isPending && ledger.variables === b.id ? 'Đang ghi sổ…' : `Ghi sổ (${b.readyCount} dòng sẵn sàng)`}
                      </button>
                      {b.draftCount > b.readyCount && <span className="intake__note">{b.draftCount - b.readyCount} dòng còn thiếu ô</span>}
                    </span>
                  )}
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
  // Dòng đang mở phần design, mockup, ghi chú.
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggleOpen = (id: string) =>
    setOpen((p) => {
      const next = new Set(p)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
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
      <datalist id="garment-types">
        {GARMENT_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <datalist id="print-techs">
        {PRINT_TECHS.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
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
              <th scope="col">Màu</th>
              <th scope="col">Loại áo</th>
              <th scope="col">Công nghệ in</th>
              <th scope="col">Giá vốn</th>
              <th scope="col">Earning</th>
              <th scope="col">Buyer</th>
              <th scope="col">Tracking</th>
              <th scope="col">Thiếu</th>
              <th scope="col">Shop</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr data-picked={picked.has(r.id)} data-ledgered={r.status === 'ledgered'}>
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
                          {r.price && `Giá ${usd(r.price)} · `}
                          <span className="intake__num">{r.orderId}</span>
                        </span>
                        <button
                          className="btn btn--text garment__more"
                          aria-expanded={open.has(r.id)}
                          aria-controls={`more-${r.id}`}
                          onClick={() => toggleOpen(r.id)}
                        >
                          {open.has(r.id) ? 'Ẩn design, mockup' : 'Design, mockup, ghi chú'}
                        </button>
                      </span>
                    </span>
                  </td>
                  <td data-label="Size">
                    <EditCell row={r} field="size" width="short" />
                  </td>
                  <td data-label="Màu">
                    <EditCell row={r} field="color" />
                  </td>
                  <td data-label="Loại áo">
                    <EditCell row={r} field="garmentType" list="garment-types" width="wide" />
                  </td>
                  <td data-label="Công nghệ in">
                    <EditCell row={r} field="printTech" list="print-techs" width="short" />
                  </td>
                  <td data-label="Giá vốn">
                    <EditCell row={r} field="cost" width="short" money />
                  </td>
                  <td data-label="Earning">
                    <EditCell row={r} field="earning" width="short" money />
                  </td>
                  <td data-label="Buyer">{r.buyer}</td>
                  <td data-label="Tracking">
                    <TrackingCell label={r.label} />
                  </td>
                  <td data-label="Thiếu">
                    <MissingCell row={r} />
                  </td>
                  <td data-label="Shop">
                    {r.shop} <span className="intake__muted">· {dm(r.date)}</span>
                    <span className="intake__note">Nạp: {r.createdBy}</span>
                  </td>
                </tr>
                {open.has(r.id) && (
                  <tr id={`more-${r.id}`} className="more" data-ledgered={r.status === 'ledgered'}>
                    <td />
                    <td colSpan={11}>
                      <div className="more__grid">
                        {(['designFront', 'designBack', 'mockupFront', 'mockupBack', 'variant', 'note'] as const).map((f) => (
                          <label key={f} className="more__field">
                            <span className="more__label">{FIELD_LABEL[f]}</span>
                            <EditCell
                              row={r}
                              field={f}
                              width="full"
                              placeholder={f === 'mockupFront' && r.image ? 'Trống: dùng ảnh của đơn' : undefined}
                              labelled
                            />
                          </label>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Gợi ý công nghệ in (app cũ): MK, OP, DTG. Người gõ được giá trị khác. */
const PRINT_TECHS = ['MK', 'OP', 'DTG'] as const

const SOURCE_TEXT = { nguoi: 'nhập tay', catalog: 'theo catalog', tu_dong: 'theo bảng giá' } as const

/**
 * E03-REQ-01: một ô sửa được. Lưu khi rời ô hoặc bấm Enter, chỉ khi giá trị đổi; Esc trả lại giá trị cũ.
 * Dòng đã ghi sổ vẫn sửa được: server mở lại việc đồng bộ để ghi ô đã đổi ra sheet Team (E03-REQ-25).
 */
function EditCell(p: {
  row: ImportRow
  field: EditableField
  list?: string
  width?: 'short' | 'wide' | 'full'
  money?: boolean
  placeholder?: string
  /** Ô đã có nhãn hiện bên ngoài (`<label>` bọc ngoài). */
  labelled?: boolean
}) {
  const { row, field } = p
  const qc = useQueryClient()
  const server = row[field] ?? ''
  const [value, setValue] = useState(server)
  const [error, setError] = useState<string | null>(null)
  // Dữ liệu mới từ server (người khác sửa, tải lại) thay giá trị đang hiện.
  useEffect(() => setValue(server), [server])
  const save = useMutation({
    mutationFn: (v: string) => api.editRow(row.id, { [field]: v }),
    onSuccess: (data) => {
      setError(null)
      // Server chuẩn hoá ("13,6" → "13.60"): hiện đúng giá trị đã lưu.
      setValue(data.row[field] ?? '')
      return qc.invalidateQueries({ queryKey: ['imports'] })
    },
    onError: (e) => setError(e.message),
  })
  const source = row.sources[field]
  const commit = () => {
    const next = value.trim()
    if (next === server || save.isPending) return
    save.mutate(next)
  }
  const id = `cell-${row.id}-${field}`
  const missing = row.missing.includes(field as MissingKey)
  return (
    <span className={`cell cell--${p.width ?? 'mid'}`}>
      <input
        id={id}
        className={`field cell__field${p.money ? ' intake__num' : ''}`}
        aria-label={p.labelled ? undefined : `${FIELD_LABEL[field]} của ${row.title || row.orderId}`}
        aria-invalid={!!error || missing}
        aria-describedby={error ? `${id}-err` : undefined}
        list={p.list}
        inputMode={p.money ? 'decimal' : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={p.placeholder ?? (missing ? 'Thiếu' : '')}
        value={value}
        disabled={save.isPending}
        onChange={(e) => {
          setValue(e.target.value)
          setError(null)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') (setValue(server), setError(null))
        }}
      />
      {source && source !== 'nguoi' && <span className="cell__src">{SOURCE_TEXT[source]}</span>}
      {error && (
        <span id={`${id}-err`} className="intake__error cell__error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

/** E03-REQ-05, 06: ô còn thiếu của dòng; đơn bị giữ vì áo khác; hoặc đã ghi sổ. */
function MissingCell({ row }: { row: ImportRow }) {
  if (row.status === 'ledgered')
    return (
      <span className="ledger__done">
        Đã ghi sổ
        {row.ledgeredBy && <span className="intake__note">{row.ledgeredBy}{row.ledgeredAt && ` · ${when(row.ledgeredAt)}`}</span>}
        {row.sync && <SyncNote sync={row.sync} />}
      </span>
    )
  if (row.missing.length > 0) return <span className="intake__flag">{missingText(row.missing)}</span>
  if (row.orderMissing.length > 0) return <span className="intake__muted">Chờ đơn: thiếu {missingText(row.orderMissing)}</span>
  return <span className="ledger__ready">Sẵn sàng</span>
}

/** E03-REQ-16, 24: trạng thái đồng bộ Drive + sheet Team của dòng đã ghi sổ. */
function SyncNote({ sync }: { sync: RowSync }) {
  if (sync.sheetMissing) return <span className="intake__flag">Lệch: dòng sheet đã bị xoá</span>
  if (sync.state === 'done')
    return (
      <span className="intake__note">
        {sync.sheetRow ? `Đã lên sheet (dòng ${sync.sheetRow})` : 'Đã đồng bộ'}
        {sync.driveLink && (
          <>
            {' · '}
            <a href={sync.driveLink} target="_blank" rel="noreferrer">
              Label trên Drive
            </a>
          </>
        )}
      </span>
    )
  if (sync.state === 'relogin') return <span className="intake__flag">Cần đăng nhập lại: {sync.ledgeredBy}</span>
  // `failed`, hoặc `pending` kèm lỗi tạm đang chờ thử lại.
  if (sync.error) return <span className="intake__flag">Lỗi đồng bộ: {sync.error}</span>
  return <span className="intake__muted">Đang đồng bộ…</span>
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
