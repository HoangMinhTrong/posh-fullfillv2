import { ROLE_LABEL } from '@pf/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, api } from './api.ts'
import { LoginPage } from './LoginPage.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { UsersPage } from './UsersPage.tsx'

export function App() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const err = me.error instanceof ApiError ? me.error : null

  if (me.isPending) return <div className="center" role="status">Đang tải…</div>
  if (err?.status === 401) return <LoginPage />
  if (err?.code === 'LOCKED') return <Blocked title="Tài khoản đã bị khoá" text={err.message} />
  if (me.isError) return <Blocked title="Không tải được app" text={me.error.message} />
  return <Shell user={me.data} />
}

function Shell({ user }: { user: NonNullable<Awaited<ReturnType<typeof api.me>>> }) {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'home' | 'users' | 'settings'>('home')
  const logout = async () => {
    await api.logout()
    qc.clear()
    location.href = '/'
  }
  const isAdmin = user.role === 'admin'
  const onUsers = tab === 'users' && isAdmin
  const onSettings = tab === 'settings' && isAdmin
  return (
    <>
      <header className="bar">
        <div className="container bar__in">
          <span className="bar__mark">Posh Fulfill</span>
          <nav className="bar__nav" aria-label="Chính">
            <button className="bar__link" aria-current={!onUsers && !onSettings ? 'page' : undefined} onClick={() => setTab('home')}>
              Trang chính
            </button>
            {isAdmin && (
              <>
                <button className="bar__link" aria-current={onUsers ? 'page' : undefined} onClick={() => setTab('users')}>
                  Người dùng
                </button>
                <button className="bar__link" aria-current={onSettings ? 'page' : undefined} onClick={() => setTab('settings')}>
                  Cài đặt
                </button>
              </>
            )}
          </nav>
          <div className="bar__account">
            <span className="bar__who">
              <span className="bar__name">{user.displayName}</span>
              <span className="bar__role">{ROLE_LABEL[user.role]}</span>
            </span>
            <button className="btn btn--card" onClick={logout}>
              Đăng xuất
            </button>
          </div>
        </div>
      </header>
      <main className="container screen">
        {onUsers ? (
          <UsersPage meId={user.id} />
        ) : onSettings ? (
          <SettingsPage />
        ) : (
          <section className="today">
            <div className="screen__head">
              <h1>Chào {user.displayName}</h1>
              <p>Đơn hôm nay sẽ nằm ở đây.</p>
            </div>
            <div className="stock today__sheet">
              <h2>Chưa có màn hình nạp đơn</h2>
              <p>Màn hình nạp đơn và label sẽ có ở bản sau.</p>
            </div>
          </section>
        )}
      </main>
    </>
  )
}

function Blocked({ title, text }: { title: string; text: string }) {
  return (
    <main className="desk">
      <section className="stock signin blocked" role="alert">
        <span className="signin__mark">Posh Fulfill</span>
        <h1>{title}</h1>
        <p>{text}</p>
        <button className="btn btn--card" onClick={() => api.logout().then(() => location.assign('/'))}>
          Đăng nhập tài khoản khác
        </button>
      </section>
    </main>
  )
}
