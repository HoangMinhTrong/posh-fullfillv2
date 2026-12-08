import { ROLE_LABEL } from '@pf/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, api } from './api.ts'
import { LoginPage } from './LoginPage.tsx'
import { UsersPage } from './UsersPage.tsx'

export function App() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const err = me.error instanceof ApiError ? me.error : null

  if (me.isPending) return <div className="center muted">Đang tải…</div>
  if (err?.status === 401) return <LoginPage />
  if (err?.code === 'LOCKED') return <Blocked title="Tài khoản đã bị khoá" text={err.message} />
  if (me.isError) return <Blocked title="Không tải được app" text={me.error.message} />
  return <Shell user={me.data} />
}

function Shell({ user }: { user: NonNullable<Awaited<ReturnType<typeof api.me>>> }) {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'home' | 'users'>('home')
  const logout = async () => {
    await api.logout()
    qc.clear()
    location.href = '/'
  }
  return (
    <div className="shell">
      <header className="top">
        <img src="/logo.svg" alt="" className="logo-sm" />
        <b>Posh Fulfill</b>
        <nav>
          <button className={tab === 'home' ? 'tab on' : 'tab'} onClick={() => setTab('home')}>Trang chính</button>
          {user.role === 'admin' && (
            <button className={tab === 'users' ? 'tab on' : 'tab'} onClick={() => setTab('users')}>Người dùng</button>
          )}
        </nav>
        <span className="spacer" />
        <span className="who">
          {user.displayName} · <span className="muted">{ROLE_LABEL[user.role]}</span>
        </span>
        <button className="ghost" onClick={logout}>Đăng xuất</button>
      </header>
      <main>
        {tab === 'users' && user.role === 'admin' ? (
          <UsersPage meId={user.id} />
        ) : (
          <div className="card">
            <h2>Chào {user.displayName}</h2>
            <p className="muted">Màn hình nạp đơn và label sẽ có ở bản sau.</p>
          </div>
        )}
      </main>
    </div>
  )
}

function Blocked({ title, text }: { title: string; text: string }) {
  return (
    <div className="center">
      <div className="card login">
        <img className="logo" src="/logo.svg" alt="" />
        <h1>{title}</h1>
        <p className="muted">{text}</p>
        <button className="ghost" onClick={() => api.logout().then(() => location.assign('/'))}>Đăng nhập tài khoản khác</button>
      </div>
    </div>
  )
}
