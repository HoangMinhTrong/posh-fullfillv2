import { ROLES } from '@pf/core'
import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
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

/**
 * Lô nạp: một `orders.json` của một Shop trong một ngày (E01-REQ-06, 07, 13). Khoá (shop, batch_date) (AD-3).
 * `file_hash` = SHA-256 nội dung file lần nạp cuối; cùng hash thì không ghi gì (E01-REQ-12).
 */
export const importBatches = pgTable(
  'import_batches',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    shop: text('shop').notNull(),
    batchDate: date('batch_date').notNull(),
    fileName: text('file_name').notNull(),
    fileHash: text('file_hash').notNull(),
    extVersion: text('ext_version'),
    /** Lời báo khi file hỏng (E01-REQ-10); null = đọc được. */
    error: text('error'),
    /** Đơn chưa có label, không có dòng: `[{ orderId, buyer }]` (E01-REQ-08, 09). */
    skipped: jsonb('skipped').$type<{ orderId: string; buyer: string }[]>().notNull().default([]),
    /** Người tạo lô (INV-6). */
    importedBy: uuid('imported_by')
      .notNull()
      .references(() => users.id),
    /** Lần quét có thay đổi gần nhất (OKR-1). */
    scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull().defaultNow(),
    scannedBy: uuid('scanned_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('import_batches_shop_date_key').on(t.shop, t.batchDate)],
).enableRLS()

/** Đơn Poshmark. `order_id` = 24 hex chữ thường. Label gắn vào đơn ở story 1.2. */
export const orders = pgTable(
  'orders',
  {
  orderId: text('order_id').primaryKey(),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => importBatches.id),
  shop: text('shop').notNull(),
  buyer: text('buyer').notNull(),
  title: text('title').notNull(),
  orderDate: date('order_date'),
  price: numeric('price', { precision: 10, scale: 2 }),
  earning: numeric('earning', { precision: 10, scale: 2 }),
  itemCount: smallint('item_count').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
},
  (t) => [index('orders_batch_id_idx').on(t.batchId)],
).enableRLS()

/** Dòng fulfill: một áo một dòng, khoá (order_id, item_no) (INV-2, AD-4). */
export const fulfillmentRows = pgTable(
  'fulfillment_rows',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.orderId),
    itemNo: integer('item_no').notNull(),
    title: text('title').notNull(),
    size: text('size').notNull(),
    price: numeric('price', { precision: 10, scale: 2 }),
    image: text('image'),
    imageBack: text('image_back'),
    sides: smallint('sides'),
    /** Tiền về của cả đơn, chỉ ở dòng 1 của bundle. */
    earning: numeric('earning', { precision: 10, scale: 2 }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('fulfillment_rows_order_item_key').on(t.orderId, t.itemNo), check('fulfillment_rows_item_no_positive', sql`${t.itemNo} >= 1`)],
).enableRLS()

export type User = typeof users.$inferSelect
