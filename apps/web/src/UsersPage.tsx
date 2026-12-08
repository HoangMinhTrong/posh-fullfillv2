import { ROLES, ROLE_LABEL, type Role } from '@pf/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, type PublicUser } from './api.ts'

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—')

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

  if (users.isPending) return <div className="muted">Đang tải…</div>
  if (users.isError) return <div className="err">{users.error.message}</div>

  return (
    <div className="card wide">
      <h2>Người dùng</h2>
      <p className="muted">
        Người mới đăng nhập lần đầu có vai trò người làm fulfill. Muốn thêm người: thêm email vào Test users của project
        Google Cloud <code>posh-fulfill</code>.
      </p>
      {error && <div className="err">{error}</div>}
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Tên hiển thị</th>
            <th>Vai trò</th>
            <th>Đăng nhập gần nhất</th>
            <th>Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {users.data.map((u) => (
            <Row key={`${u.id}:${u.displayName}:${failures}`} u={u} isMe={u.id === meId} busy={update.isPending} save={(patch) => update.mutate({ id: u.id, patch })} />
          ))}
        </tbody>
      </table>
    </div>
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
    <tr className={u.locked ? 'locked' : ''}>
      <td>
        {u.email} {isMe && <span className="pill">bạn</span>}
      </td>
      <td>
        <input value={name} maxLength={80} disabled={busy} onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </td>
      <td>
        <select value={u.role} disabled={busy} onChange={(e) => save({ role: e.target.value as Role })}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </td>
      <td className="muted">{fmt(u.lastLoginAt)}</td>
      <td>
        <button className={u.locked ? 'ghost' : 'danger'} disabled={busy} onClick={() => save({ locked: !u.locked })}>
          {u.locked ? 'Mở khoá' : 'Khoá'}
        </button>
      </td>
    </tr>
  )
}
