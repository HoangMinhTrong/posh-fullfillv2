import { ROLES } from '@pf/core'
import { sql } from 'drizzle-orm'
import { boolean, check, index, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { uuidv7 } from 'uuidv7'

export const roleEnum = pgEnum('role', ROLES)

// Bật RLS không có policy: Data API của Supabase (anon key) không đọc được; server dùng role postgres.

/** Người dùng (E05). Email lưu chữ thường. */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  role: roleEnum('role').notNull().default('fulfill'),
  locked: boolean('locked').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
}).enableRLS()

/** Refresh token Google, mã hoá AES-256-GCM (AD-6). Một dòng mỗi người. */
export const googleTokens = pgTable('google_tokens', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  refreshTokenEnc: text('refresh_token_enc').notNull(),
  scope: text('scope').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS()

/** Nhật ký thay đổi (INV-6, E05-REQ-11). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    actorId: uuid('actor_id').references(() => users.id),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    field: text('field').notNull(),
    oldValue: jsonb('old_value'),
    newValue: jsonb('new_value'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_log_entity_idx').on(t.entity, t.entityId)],
).enableRLS()

/**
 * Cài đặt lưu theo khoá, đọc và lưu cả khối (E05-REQ-12, 14).
 * Khoá: `general` (cài đặt chung), `column_map` (Ánh xạ cột sheet Team). Chưa có dòng = dùng mặc định trong `core`.
 */
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id),
}).enableRLS()

/** Giá vốn theo loại áo + size, USD (E05-REQ-13). */
export const costs = pgTable(
  'costs',
  {
    garmentType: text('garment_type').notNull(),
    size: text('size').notNull(),
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.garmentType, t.size] }), check('costs_price_nonnegative', sql`${t.price} >= 0`)],
).enableRLS()

export type User = typeof users.$inferSelect
