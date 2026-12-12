import { ROLES, type Sources } from '@pf/core'
import { sql } from 'drizzle-orm'
import { boolean, check, customType, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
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
    /** Lần ghi sổ dòng nháp cuối cùng của lô (E03-REQ-09, OKR-1); null = còn dòng chưa ghi sổ. */
    ledgeredAt: timestamp('ledgered_at', { withTimezone: true }),
  },
  (t) => [unique('import_batches_shop_date_key').on(t.shop, t.batchDate)],
).enableRLS()

/**
 * Đơn Poshmark. `order_id` = 24 hex chữ thường.
 * `placeholder`: đơn tạo từ label lạc (mã đơn chưa có trong `orders.json`), chưa có buyer, tên; `orders.json` nạp sau thì điền (E01-REQ-21).
 */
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
  placeholder: boolean('placeholder').notNull().default(false),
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
    // Ô người điền (E03-REQ-01). Chuỗi rỗng = chưa có.
    color: text('color').notNull().default(''),
    garmentType: text('garment_type').notNull().default(''),
    printTech: text('print_tech').notNull().default(''),
    designFront: text('design_front').notNull().default(''),
    designBack: text('design_back').notNull().default(''),
    /** Trống thì hiển thị và ghi sheet dùng ảnh của đơn (`image`). */
    mockupFront: text('mockup_front').notNull().default(''),
    mockupBack: text('mockup_back').notNull().default(''),
    variant: text('variant').notNull().default(''),
    note: text('note').notNull().default(''),
    /** Giá vốn USD (E03-REQ-04). */
    cost: numeric('cost', { precision: 10, scale: 2 }),
    /** Nguồn từng ô: trường → `nguoi` | `catalog` | `tu_dong` (AD-11). Trường không có = chưa ai đặt. */
    sources: jsonb('sources').$type<Sources>().notNull().default({}),
    /** `draft` = đang điền; `ledgered` = đã ghi sổ (E03-REQ-07, 08); sửa dòng đã ghi sổ thì mở lại việc đồng bộ (E03-REQ-25). */
    status: text('status').$type<'draft' | 'ledgered'>().notNull().default('draft'),
    ledgeredBy: uuid('ledgered_by').references(() => users.id),
    ledgeredAt: timestamp('ledgered_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('fulfillment_rows_order_item_key').on(t.orderId, t.itemNo),
    check('fulfillment_rows_item_no_positive', sql`${t.itemNo} >= 1`),
    check('fulfillment_rows_status_check', sql`${t.status} in ('draft', 'ledgered')`),
    check('fulfillment_rows_cost_nonnegative', sql`${t.cost} >= 0`),
  ],
).enableRLS()

/**
 * Outbox (AD-7): một việc đồng bộ Google cho mỗi đơn ghi sổ (bundle ghi liền, gộp ô).
 * Khoá (order_id, kind): ghi sổ lại không thêm việc thứ hai (E03-REQ-08). Worker `jobs/sync.ts` xử lý (story 3.2).
 * Việc không bao giờ bị xoá: lỗi thì hẹn `next_attempt_at`, quá 8 lần thì `failed`.
 */
export const outboxJobs = pgTable(
  'outbox_jobs',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.orderId),
    kind: text('kind').notNull(),
    status: text('status').$type<'pending' | 'done' | 'failed'>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    /** Lời báo tiếng Việt của lần lỗi gần nhất. */
    lastError: text('last_error'),
    /** `relogin` | `no_access` | `not_found` | `unavailable`; null = chưa lỗi. */
    lastErrorCode: text('last_error_code'),
    /** Lần chạy sớm nhất (thử lại sau lỗi). */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    /** Worker đang giữ việc tới lúc này; quá hạn (worker chết) thì việc tự mở lại. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    /** Người ghi sổ: worker gọi Google bằng token của người này (AD-6). */
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('outbox_jobs_order_kind_key').on(t.orderId, t.kind), check('outbox_jobs_status_check', sql`${t.status} in ('pending', 'done', 'failed')`)],
).enableRLS()

/** File PDF lưu nguyên byte. pg trả `Buffer`, PGlite trả `Uint8Array`: cả hai là `Uint8Array`. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  toDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength)),
})

/**
 * Label: một file PDF trong thư mục `<ngày>/<shop>` (E01-REQ-14..24). Khoá (lô, tên file).
 * Gắn với đơn qua `order_id` (không qua dòng): bundle nhiều áo dùng chung một label (E01-REQ-20).
 * `original` giữ nguyên byte file gốc (INV-11), `cropped` là bản 4×6. Quyết định 2026-12-08: lưu trong Postgres
 * (lệch AD-12). Worker đồng bộ (story 3.2) tải lên Drive và ghi `drive_*`; chưa xoá byte.
 */
export const labels = pgTable(
  'labels',
  {
    id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => importBatches.id),
    fileName: text('file_name').notNull(),
    /** Mã đơn trong tên file; null = tên file không có mã đơn, label không gắn dòng nào. */
    orderId: text('order_id').references(() => orders.orderId),
    /** SHA-256 (hex) của PDF gốc: cùng hash thì trình duyệt không cắt và gửi lại (E01-REQ-22). */
    fileHash: text('file_hash').notNull(),
    tracking: text('tracking'),
    /** `auto` = đọc mã vạch, `manual` = người nhập; `manual` không bị lần quét sau ghi đè (INV-5). */
    trackingSource: text('tracking_source').$type<'auto' | 'manual'>(),
    /** Lý do cần kiểm; rỗng = ổn. */
    review: text('review').notNull().default(''),
    original: bytea('original').notNull(),
    cropped: bytea('cropped').notNull(),
    /** Bản cắt trên Drive (thư mục `dd/mm/yyyy`); null = chưa tải lên (E03-REQ-13, 15). */
    driveFileId: text('drive_file_id'),
    driveLink: text('drive_link'),
    /** Bản gốc trên Drive (thư mục `goc/` của ngày) (INV-11). */
    driveOriginalId: text('drive_original_id'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('labels_batch_file_key').on(t.batchId, t.fileName),
    index('labels_order_id_idx').on(t.orderId),
    check('labels_tracking_source_check', sql`${t.trackingSource} in ('auto', 'manual')`),
  ],
).enableRLS()

export type User = typeof users.$inferSelect

/**
 * Dòng sheet Team của một Dòng fulfill (story 3.3, AD-8, E03-REQ-22..24). Một dòng fulfill tối đa một dòng sheet (INV-2):
 * dòng sheet mang developer metadata `pf_row_id` = `row_id`; `sheet_row` là số dòng lúc ghi (người sắp xếp thì đổi, tìm lại theo metadata).
 * `values`: ảnh chụp giá trị từng trường đã ghi, đúng chuỗi gửi Google; lần ghi sau chỉ ghi ô khác ảnh chụp.
 */
export const sheetRowLinks = pgTable('sheet_row_links', {
  rowId: uuid('row_id')
    .primaryKey()
    .references(() => fulfillmentRows.id),
  sheetId: text('sheet_id').notNull(),
  tab: text('tab').notNull(),
  sheetRow: integer('sheet_row').notNull(),
  values: jsonb('values').$type<Record<string, string>>().notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  /**
   * Story 3.4: giá trị hiển thị đọc lại từ sheet (mốc so sửa tay, AD-9). null = chưa đối chiếu lần nào.
   * Worker ghi ô nào thì bỏ khoá đó (lần đối chiếu sau lấy làm mốc mới, không tính là người sửa).
   */
  readBack: jsonb('read_back').$type<Record<string, string>>(),
  /** Dòng sheet không còn metadata `pf_row_id` (người xoá dòng, E03-REQ-28): worker không thêm lại. */
  missingAt: timestamp('missing_at', { withTimezone: true }),
  reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
}).enableRLS()

/** Mỗi lần chạy đối chiếu (story 3.4, OKR-4): số dòng đã đọc, số ô lấy từ sheet, số dòng mất; `error` = lý do bỏ lượt. */
export const reconcileRuns = pgTable('reconcile_runs', {
  id: uuid('id').primaryKey().$defaultFn(() => uuidv7()),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  rowsChecked: integer('rows_checked').notNull().default(0),
  cellsPulled: integer('cells_pulled').notNull().default(0),
  rowsMissing: integer('rows_missing').notNull().default(0),
  error: text('error'),
}).enableRLS()

/**
 * Khoá ngắn giữa các worker (story 3.3): `sheet-append` = chỉ một worker chọn chỗ thêm dòng sheet ở một thời điểm.
 * Quá `until` thì worker khác lấy được (worker chết không giữ khoá mãi). Không giữ transaction trong lúc gọi Google.
 */
export const syncLeases = pgTable('sync_leases', {
  name: text('name').primaryKey(),
  holder: text('holder').notNull(),
  until: timestamp('until', { withTimezone: true }).notNull(),
}).enableRLS()
