import type { Db, User } from '@pf/db'
import type { SheetsReader } from './adapters/sheets.ts'
import type { GoogleOAuth } from './auth/google.ts'

export interface AppConfig {
  /** Địa chỉ app, không có / cuối. */
  appUrl: string
  adminEmail?: string
  sessionSecret: string
  tokenKey: string
}

export interface Deps {
  db: Db
  google: GoogleOAuth
  sheets: SheetsReader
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
  }
}
