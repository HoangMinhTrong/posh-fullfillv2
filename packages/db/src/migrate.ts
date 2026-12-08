// Chạy migration lên DATABASE_URL: npm run db:migrate
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { MIGRATIONS_DIR } from './index.ts'

const url = process.env.DATABASE_URL
if (!url) throw new Error('Thiếu DATABASE_URL')
const pool = new pg.Pool({ connectionString: url, max: 1, ssl: url.includes('localhost') ? false : { rejectUnauthorized: false } })
await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR })
await pool.end()
console.log('Đã chạy migration')
