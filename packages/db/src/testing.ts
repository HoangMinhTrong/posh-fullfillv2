// DB Postgres trong bộ nhớ cho test (PGlite), đã chạy migration.
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import * as schema from './schema.ts'
import { MIGRATIONS_DIR, type Db } from './index.ts'

export async function createTestDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema })
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR })
  return db as unknown as Db
}
