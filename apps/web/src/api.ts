import type { Role } from '@pf/core'

export interface PublicUser {
  id: string
  email: string
  displayName: string
  role: Role
  locked: boolean
  createdAt: string
  lastLoginAt: string | null
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init })
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'UNKNOWN', body?.error?.message ?? `Lỗi ${res.status}`)
  return body as T
}

export const api = {
  me: () => call<{ user: PublicUser }>('/api/me').then((r) => r.user),
  logout: () => call<void>('/api/auth/logout', { method: 'POST' }),
  users: () => call<{ users: PublicUser[] }>('/api/admin/users').then((r) => r.users),
  updateUser: (id: string, patch: Partial<Pick<PublicUser, 'displayName' | 'role' | 'locked'>>) =>
    call<{ user: PublicUser }>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((r) => r.user),
}
