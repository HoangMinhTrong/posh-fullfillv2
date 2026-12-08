// Dựng app với phụ thuộc thật từ biến môi trường (Vercel và chạy trên máy).
import { connect } from '@pf/db/client'
import { googleDrive } from './adapters/drive.ts'
import { googleSheets } from './adapters/sheets.ts'
import { createApp } from './app.ts'
import { googleOAuth } from './auth/google.ts'
import { configFromEnv } from './env.ts'

export function createServerApp(env = process.env) {
  const need = (k: string) => env[k] || (() => { throw new Error(`Thiếu biến môi trường ${k}`) })()
  const google = googleOAuth(need('GOOGLE_CLIENT_ID'), need('GOOGLE_CLIENT_SECRET'))
  return createApp({
    db: connect(need('DATABASE_URL')),
    google,
    sheets: googleSheets(google),
    drive: googleDrive(),
    config: configFromEnv(env),
  })
}
