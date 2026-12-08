// Trang chính: chọn thư mục `Fullfill` một lần, app tự quét và nạp đơn của 3 ngày gần nhất (E01-REQ-01..13, OKR-1).
import { dateToFolder, importWindow, scanRoot } from '@pf/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, type ImportBatch, type ImportResult, type ImportRow } from './api.ts'
import { askPermission, asScanDir, folderPermission, folderSupported, pickFolder, savedFolder, type FsDirHandle } from './folder.ts'

type Folder =
  | { kind: 'unsupported' }
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'prompt'; handle: FsDirHandle }
  | { kind: 'ready'; handle: FsDirHandle }

interface ScanState {
  running: boolean
  summary?: string
  error?: string
}

const dm = (iso: string) => dateToFolder(iso).slice(0, 5).replace('-', '/')
const usd = (v: string | null) => (v == null ? '' : `$${v}`)
const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function summarize(results: ImportResult[], failed: string[], stale: number): string {
  const n = (s: ImportResult['status']) => results.filter((r) => r.status === s).length
  const rows = results.reduce((s, r) => s + r.newRows, 0)
  const parts = [
    n('created') && `${n('created')} lô mới`,
    n('updated') && `${n('updated')} lô có thêm đơn`,
    n('unchanged') && `${n('unchanged')} lô không đổi`,
    n('error') && `${n('error')} file hỏng`,
    failed.length && `${failed.length} file gửi không được`,
    stale && `${stale} thư mục đã quá 3 ngày nên bỏ qua`,
  ].filter(Boolean)
  return `Đã quét ${results.length + failed.length + stale} file: ${parts.join(', ')}. ${rows > 0 ? `Thêm ${rows} dòng.` : 'Không có dòng mới.'}`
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
        for (const f of found) {
          try {
            results.push(await api.importFile({ shop: f.shop, date: f.date, fileName: f.fileName, content: await f.file.text() }))
          } catch (e) {
            // Máy lệch giờ hoặc vừa qua nửa đêm: server thấy ngày đã ra khỏi cửa sổ, thử lại cũng vô ích.
            if (e instanceof ApiError && e.code === 'OUT_OF_WINDOW') stale++
            else failed.push(f.fileName)
          }
        }
        setScan({ running: false, summary: summarize(results, failed, stale), error: failed.length ? `Gửi không được: ${failed.join(', ')}. Bấm Quét lại để thử lần nữa.` : undefined })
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
        <p>App đọc thư mục Fullfill của hôm nay, hôm qua và hôm kia, rồi tách mỗi áo thành một dòng. App chỉ đọc, không sửa file nào.</p>
      </div>

      <FolderBar folder={folder} scanning={scan.running} onChoose={choose} onAllow={allow} onRescan={runScan} />

      <div aria-live="polite">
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
                  <td data-label="Lỗi" colSpan={3} className="intake__error">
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
                    <td data-label="Chưa có label">
                      {b.skipped.length === 0 ? (
                        <span className="intake__muted">Không</span>
                      ) : (
                        <span>
                          Bỏ {b.skipped.length} đơn: <span className="intake__muted">{b.skipped.map((s) => s.buyer).join(', ')}</span>
                        </span>
                      )}
                    </td>
                  </>
                )}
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

function Rows({ rows }: { rows: ImportRow[] }) {
  return (
    <section className="intake__part" aria-labelledby="rows-title">
      <h2 id="rows-title">
        Dòng fulfill <span className="intake__count">{rows.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="intake__empty">Chưa có dòng nào. Dòng hiện ở đây sau khi app quét được đơn đã tải label.</p>
      ) : (
        <table className="roster intake__table">
          <thead>
            <tr>
              <th scope="col">Áo</th>
              <th scope="col">Size</th>
              <th scope="col">Giá</th>
              <th scope="col">Earning</th>
              <th scope="col">Buyer</th>
              <th scope="col">Shop</th>
              <th scope="col">Người nạp</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Áo">
                  <span className="garment">
                    {r.image ? <img className="garment__pic" src={r.image} alt="" width={40} height={40} loading="lazy" referrerPolicy="no-referrer" /> : <span className="garment__pic" />}
                    <span className="garment__text">
                      <span className="garment__title">{r.title || 'Không có tên'}</span>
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
