import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema.ts'
import type { Db } from './index.ts'

/** Kết nối Supabase qua transaction pooler; một kết nối mỗi instance hàm Vercel. */
export function connect(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 1, ssl: url.includes('localhost') ? false : { rejectUnauthorized: false } })
  return drizzle(pool, { schema }) as unknown as Db
}
