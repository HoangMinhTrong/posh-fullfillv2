import { fileURLToPath } from 'node:url'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import * as schema from './schema.ts'

export * from './schema.ts'
export { schema }

/** Kiểu DB dùng chung cho node-postgres (Supabase) và PGlite (test). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url))
