// Dựng app với phụ thuộc thật từ biến môi trường (Vercel và chạy trên máy).
import { connect } from '@pf/db/client'
import { createApp } from './app.ts'
import { googleOAuth } from './auth/google.ts'
import { configFromEnv } from './env.ts'

export function createServerApp(env = process.env) {
  const need = (k: string) => env[k] || (() => { throw new Error(`Thiếu biến môi trường ${k}`) })()
  return createApp({
    db: connect(need('DATABASE_URL')),
    google: googleOAuth(need('GOOGLE_CLIENT_ID'), need('GOOGLE_CLIENT_SECRET')),
    config: configFromEnv(env),
  })
}
