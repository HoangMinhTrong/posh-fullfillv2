import { ROLES, ROLE_LABEL, type Role } from '@pf/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, type PublicUser } from './api.ts'

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function UsersPage({ meId }: { meId: string }) {
  const qc = useQueryClient()
  const users = useQuery({ queryKey: ['users'], queryFn: api.users })
  const [error, setError] = useState('')
  const [failures, setFailures] = useState(0)
  const update = useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof api.updateUser>[1] }) => api.updateUser(v.id, v.patch),
    onMutate: () => setError(''),
    // Lưu lỗi: tăng `failures` để vẽ lại các dòng theo dữ liệu server, ô tên không giữ giá trị chưa lưu.
    onError: (e) => {
      setError(e.message)
      setFailures((n) => n + 1)
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['users'] })
      qc.invalidateQueries({ queryKey: ['me'] })
    },
  })

  return (
    <section aria-labelledby="users-title">
      <div className="screen__head">
        <h1 id="users-title">Người dùng</h1>
        <p>Đổi tên, vai trò, hoặc khoá người không còn làm. Thay đổi có hiệu lực ngay lần tải trang tới của người đó.</p>
      </div>

      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}

      {users.isPending ? (
        <Loading />
      ) : users.isError ? (
        <div className="notice notice__row" role="alert">
          <span>{users.error.message}</span>
          <button className="btn btn--card" onClick={() => users.refetch()}>
            Tải lại
          </button>
        </div>
      ) : users.data.length === 0 ? (
        <p className="notice">Chưa có ai đăng nhập.</p>
      ) : (
        <table className="roster">
          <thead>
            <tr>
              <th scope="col">Người</th>
              <th scope="col">Vai trò</th>
              <th scope="col">Đăng nhập gần nhất</th>
              <th scope="col">Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            {users.data.map((u) => (
              <Row
                key={`${u.id}:${u.displayName}:${failures}`}
                u={u}
                isMe={u.id === meId}
                busy={update.isPending}
                save={(patch) => update.mutate({ id: u.id, patch })}
              />
            ))}
          </tbody>
        </table>
      )}

      <p className="roster-note">
        Người mới đăng nhập lần đầu có vai trò người làm fulfill. Muốn thêm người: thêm email vào Test users của project
        Google Cloud <code>posh-fulfill</code>.
      </p>
    </section>
  )
}

function Loading() {
  return (
    <table className="roster" aria-busy="true">
      <caption className="visually-hidden">Đang tải…</caption>
      <tbody>
        {[0, 1, 2].map((i) => (
          <tr key={i}>
            <td><span className="skeleton skeleton--mid" /></td>
            <td><span className="skeleton skeleton--wide" /></td>
            <td><span className="skeleton skeleton--short" /></td>
            <td><span className="skeleton skeleton--short" /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Row({ u, isMe, busy, save }: { u: PublicUser; isMe: boolean; busy: boolean; save: (p: Parameters<typeof api.updateUser>[1]) => void }) {
  const [name, setName] = useState(u.displayName)
  const commitName = () => {
    const v = name.trim()
    if (v && v !== u.displayName) save({ displayName: v })
    else setName(u.displayName)
  }
  return (
    <tr data-locked={u.locked}>
      <td className="roster__name" data-label="Người">
        <input
          className="field"
          aria-label={`Tên hiển thị của ${u.email}`}
          value={name}
          maxLength={80}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <div className="roster__email">
          {u.email} {isMe && <span className="roster__you">(bạn)</span>}
        </div>
      </td>
      <td data-label="Vai trò">
        <fieldset className="groove">
          <legend>Vai trò của {u.displayName}</legend>
          {ROLES.map((r) => (
            <label key={r} className="groove__stop">
              <input type="radio" name={`role-${u.id}`} value={r} checked={u.role === r} disabled={busy} onChange={() => save({ role: r as Role })} />
              {ROLE_LABEL[r]}
            </label>
          ))}
        </fieldset>
      </td>
      <td data-label="Đăng nhập gần nhất">
        {u.lastLoginAt ? (
          <time className="roster__when" dateTime={u.lastLoginAt}>
            {fmt(u.lastLoginAt)}
          </time>
        ) : (
          <span className="roster__never">Chưa đăng nhập</span>
        )}
      </td>
      <td data-label="Trạng thái">
        <span className="roster__state">
          {u.locked && <span className="tag">Đã khoá</span>}
          <button className="btn btn--card" disabled={busy} onClick={() => save({ locked: !u.locked })}>
            {u.locked ? 'Mở khoá' : 'Khoá'}
          </button>
        </span>
      </td>
    </tr>
  )
}
