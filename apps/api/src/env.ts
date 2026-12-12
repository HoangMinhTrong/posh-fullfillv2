import type { Db, User } from '@pf/db'
import type { DriveClient } from './adapters/drive.ts'
import type { SheetsClient } from './adapters/sheets.ts'
import type { GoogleOAuth } from './auth/google.ts'

export interface AppConfig {
  /** Địa chỉ app, không có / cuối. */
  appUrl: string
  adminEmail?: string
  sessionSecret: string
  tokenKey: string
  /** Khoá bí mật lịch gọi `/api/jobs/*` (pg_cron gửi `Authorization: Bearer …`). */
  jobSecret: string
}

export interface Deps {
  db: Db
  google: GoogleOAuth
  sheets: SheetsClient
  drive: DriveClient
  config: AppConfig
}

export type AppEnv = { Variables: { user: User } }

export function configFromEnv(env: NodeJS.ProcessEnv): AppConfig {
  const need = (k: string) => {
    const v = env[k]
    if (!v) throw new Error(`Thiếu biến môi trường ${k}`)
    return v
  }
  return {
    appUrl: need('APP_URL').replace(/\/$/, ''),
    adminEmail: env.PF_ADMIN_EMAIL || undefined,
    sessionSecret: need('PF_SESSION_SECRET'),
    tokenKey: need('PF_TOKEN_KEY'),
    jobSecret: need('PF_JOB_SECRET'),
  }
}
