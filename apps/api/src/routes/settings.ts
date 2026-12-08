// Cài đặt của admin: cài đặt chung, giá vốn, Ánh xạ cột sheet Team (E05-REQ-11..17).
// Gắn dưới /api/admin/settings, nên `guard(deps, 'admin')` đã chặn người không phải admin (INV-10).
import {
  GARMENT_TYPES,
  SHEET_FIELD_KEYS,
  SIZES,
  checkColumnMap,
  checkCosts,
  checkShops,
  completeColumnMap,
  completeGeneral,
  costKey,
  diffRecord,
  parsePrice,
  resolveColumns,
  type ColumnMap,
  type CostEntry,
  type GeneralSettings,
  type SheetFieldKey,
} from '@pf/core'
import { appSettings, auditLog, costs, googleTokens, type Db } from '@pf/db'
import { eq, sql } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { SheetsError, type SheetsFailure } from '../adapters/sheets.ts'
import { decrypt } from '../auth/crypto.ts'
import type { AppEnv, Deps } from '../env.ts'
import { fail, log } from '../errors.ts'

type SettingKey = 'general' | 'column_map'
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type DbOrTx = Db | Tx

// ---------- input ----------

/** ID file / thư mục Google: chữ, số, `-`, `_`. Chặn ký tự lạ lọt vào URL gọi Google. */
const googleId = z.string().trim().regex(/^[A-Za-z0-9_-]{10,200}$/)

const generalSchema = z.strictObject({
  team: z.string().trim().min(1).max(80),
  shops: z
    .array(
      z.strictObject({
        closet: z.string().trim().toLowerCase().regex(/^\S{1,80}$/),
        code: z.string().trim().min(1).max(20),
      }),
    )
    .max(50),
  sheetId: googleId,
  tabName: z.string().trim().min(1).max(100),
  labelFolderId: googleId,
  designFolderId: googleId,
}) satisfies z.ZodType<GeneralSettings>

const GENERAL_LABEL: Record<keyof GeneralSettings, string> = {
  team: 'Tên team',
  shops: 'Danh sách Shop',
  sheetId: 'ID sheet Team',
  tabName: 'Tên tab',
  labelFolderId: 'ID thư mục label',
  designFolderId: 'ID thư mục design',
}

const costsSchema = z.strictObject({
  costs: z
    .array(
      z.strictObject({
        garmentType: z.string().trim().min(1).max(60),
        size: z.string().trim().min(1).max(10),
        price: z.union([z.string(), z.number()]),
      }),
    )
    .max(500),
})

const columnsSchema = z.strictObject({
  columns: z.strictObject(Object.fromEntries(SHEET_FIELD_KEYS.map((k) => [k, z.string().trim().max(100)])) as Record<SheetFieldKey, z.ZodString>),
})

const readJson = (c: Context) => c.req.json().catch(() => null)
const invalid = (c: Context, message: string) => fail(c, 400, 'INVALID_INPUT', message)

// ---------- lưu ----------

/** Khoá theo tên trong transaction, để hai admin lưu cùng lúc không ghi nhật ký sai giá trị cũ. */
export const lock = (tx: Tx, name: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${name}))`)

export async function readSetting(db: Db | Tx, key: SettingKey) {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key))
  return row
}

/**
 * Lưu một khối cài đặt: ghi nhật ký từng trường đổi trong cùng transaction (INV-6, E05-REQ-11).
 * Chưa lưu lần nào thì giá trị cũ trong nhật ký là mặc định.
 */
async function saveSetting<T extends object>(
  db: Db,
  key: SettingKey,
  complete: (stored: never) => T,
  next: T,
  actorId: string,
) {
  return db.transaction(async (tx) => {
    await lock(tx, `app_settings:${key}`)
    const row = await readSetting(tx, key)
    const before = complete((row?.value ?? null) as never)
    const changes = diffRecord(before as Record<string, unknown>, next as Record<string, unknown>)
    if (changes.length === 0 && row) return changes
    await tx
      .insert(appSettings)
      .values({ key, value: next, updatedBy: actorId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: next, updatedBy: actorId, updatedAt: sql`now()` } })
    if (changes.length > 0)
      await tx.insert(auditLog).values(changes.map((ch) => ({ actorId, entity: 'settings', entityId: key, field: ch.field, oldValue: ch.oldValue, newValue: ch.newValue })))
    return changes
  })
}

const typeOrder = (t: string) => {
  const i = (GARMENT_TYPES as readonly string[]).indexOf(t)
  return i < 0 ? GARMENT_TYPES.length : i
}
const sizeOrder = (s: string) => {
  const i = (SIZES as readonly string[]).indexOf(s.toUpperCase())
  return i < 0 ? SIZES.length : i
}
const byTypeThenSize = (a: CostEntry, b: CostEntry) =>
  typeOrder(a.garmentType) - typeOrder(b.garmentType) ||
  a.garmentType.localeCompare(b.garmentType) ||
  sizeOrder(a.size) - sizeOrder(b.size) ||
  a.size.localeCompare(b.size)

/** Giá trong nhật ký là số JSON (5.49), không phải chuỗi: Drizzle đọc jsonb chuỗi "5.49" thành số, nên ghi số luôn cho nhất quán. */
const asNumber = (v: unknown) => (v == null ? null : Number(v))

export async function readCosts(db: Db | Tx): Promise<CostEntry[]> {
  const rows = await db.select().from(costs)
  return rows.map((r) => ({ garmentType: r.garmentType, size: r.size, price: r.price })).sort(byTypeThenSize)
}

// ---------- kiểm với sheet Team ----------

const SHEET_FAILURE: Record<SheetsFailure, (g: GeneralSettings) => { status: 409 | 502; code: string; message: string }> = {
  relogin: () => ({
    status: 409,
    code: 'NEED_RELOGIN',
    message: 'Quyền Google của bạn đã hết hạn hoặc bị thu hồi. Đăng xuất rồi đăng nhập lại để cấp quyền đọc sheet.',
  }),
  sheet_not_found: (g) => ({
    status: 502,
    code: 'SHEET_UNREADABLE',
    message: `Google không tìm thấy sheet có ID ${g.sheetId}. Kiểm lại ID sheet Team trong Cài đặt chung.`,
  }),
  no_access: () => ({
    status: 502,
    code: 'SHEET_UNREADABLE',
    message: 'Tài khoản Google của bạn không có quyền xem sheet Team. Nhờ chủ sheet chia sẻ quyền rồi kiểm lại.',
  }),
  tab_not_found: (g) => ({
    status: 502,
    code: 'SHEET_UNREADABLE',
    message: `Sheet Team không có tab "${g.tabName}". Kiểm lại tên tab trong Cài đặt chung.`,
  }),
  unavailable: () => ({
    status: 502,
    code: 'SHEET_UNREADABLE',
    message: 'Không đọc được sheet Team vì Google không trả lời. Thử lại sau ít phút.',
  }),
}

const NO_TOKEN = {
  status: 409,
  code: 'NEED_RELOGIN',
  message: 'App chưa có quyền Google của bạn. Đăng xuất rồi đăng nhập lại để cấp quyền đọc sheet.',
} as const

const NO_SHEETS_SCOPE = {
  status: 409,
  code: 'NEED_RELOGIN',
  message: 'App chưa có quyền Google Sheets của bạn. Đăng xuất rồi đăng nhập lại và cho phép quyền Google Sheets.',
} as const

export function settingsRoutes({ db, sheets, config }: Deps) {
  return (
    new Hono<AppEnv>()
      // E05-REQ-12: chưa lưu thì trả giá trị app cũ, `saved: false`.
      .get('/general', async (c) => {
        const row = await readSetting(db, 'general')
        return c.json({ general: completeGeneral(row?.value as Partial<GeneralSettings>), saved: !!row })
      })
      .put('/general', async (c) => {
        const parsed = generalSchema.safeParse(await readJson(c))
        if (!parsed.success) {
          const field = parsed.error.issues[0]?.path[0] as keyof GeneralSettings | undefined
          return invalid(c, field && GENERAL_LABEL[field] ? `${GENERAL_LABEL[field]} trống hoặc không hợp lệ.` : 'Dữ liệu gửi lên không hợp lệ.')
        }
        const shopError = checkShops(parsed.data.shops)
        if (shopError) return invalid(c, shopError)
        const actor = c.get('user')
        const changes = await saveSetting(db, 'general', completeGeneral, parsed.data, actor.id)
        log('settings.general_saved', { user_id: actor.id, fields: changes.map((ch) => ch.field) })
        return c.json({ general: parsed.data, saved: true })
      })

      // E05-REQ-13: giá vốn theo loại áo + size.
      .get('/costs', async (c) => c.json({ costs: await readCosts(db) }))
      .put('/costs', async (c) => {
        const parsed = costsSchema.safeParse(await readJson(c))
        if (!parsed.success) return invalid(c, 'Mỗi dòng giá vốn cần loại áo, size và giá.')
        const next: CostEntry[] = []
        for (const row of parsed.data.costs) {
          const price = parsePrice(row.price)
          if (price === null)
            return invalid(c, `Giá của ${row.garmentType} size ${row.size} không hợp lệ: cần số không âm, tối đa 2 chữ số lẻ, ví dụ 5,49.`)
          next.push({ garmentType: row.garmentType, size: row.size, price })
        }
        const dup = checkCosts(next)
        if (dup) return invalid(c, dup)
        const actor = c.get('user')

        // Thay cả bảng trong một transaction; nhật ký ghi từng cặp thêm, đổi hoặc xoá.
        const changes = await db.transaction(async (tx) => {
          await lock(tx, 'costs')
          const before = Object.fromEntries((await readCosts(tx)).map((r) => [costKey(r), r.price]))
          const after = Object.fromEntries(next.map((r) => [costKey(r), r.price]))
          const changes = diffRecord(before, after)
          if (changes.length === 0) return changes
          await tx.delete(costs)
          if (next.length > 0) await tx.insert(costs).values(next)
          await tx
            .insert(auditLog)
            .values(changes.map((ch) => ({ actorId: actor.id, entity: 'cost', entityId: ch.field, field: ch.field, oldValue: asNumber(ch.oldValue), newValue: asNumber(ch.newValue) })))
          return changes
        })
        log('settings.costs_saved', { user_id: actor.id, changed: changes.length })
        return c.json({ costs: [...next].sort(byTypeThenSize) })
      })

      // E05-REQ-14, 16: Ánh xạ cột; chưa lưu thì trả tên tiêu đề app cũ.
      .get('/columns', async (c) => {
        const row = await readSetting(db, 'column_map')
        return c.json({ columns: completeColumnMap(row?.value as Record<string, unknown>), saved: !!row })
      })
      .put('/columns', async (c) => {
        const parsed = columnsSchema.safeParse(await readJson(c))
        if (!parsed.success) return invalid(c, 'Ánh xạ cột cần đủ tên cột cho mọi trường.')
        const map = parsed.data.columns as ColumnMap
        const mapError = checkColumnMap(map)
        if (mapError) return invalid(c, mapError)
        const actor = c.get('user')
        const changes = await saveSetting(db, 'column_map', completeColumnMap, map, actor.id)
        log('settings.columns_saved', { user_id: actor.id, fields: changes.map((ch) => ch.field) })
        return c.json({ columns: map, saved: true })
      })

      // E05-REQ-15: đọc dòng 1 của tab sheet Team bằng token Google của admin, so với ánh xạ đang sửa trên màn hình.
      // Chỉ đọc; ID sheet và tab lấy từ cài đặt chung đã lưu.
      .post('/columns/check', async (c) => {
        const parsed = columnsSchema.safeParse(await readJson(c))
        if (!parsed.success) return invalid(c, 'Ánh xạ cột cần đủ tên cột cho mọi trường.')
        const map = parsed.data.columns as ColumnMap
        const mapError = checkColumnMap(map)
        if (mapError) return invalid(c, mapError)
        const actor = c.get('user')
        const general = completeGeneral((await readSetting(db, 'general'))?.value as Partial<GeneralSettings>)

        const [tok] = await db.select().from(googleTokens).where(eq(googleTokens.userId, actor.id))
        let refreshToken: string
        try {
          if (!tok) return fail(c, NO_TOKEN.status, NO_TOKEN.code, NO_TOKEN.message)
          // Thiếu quyền Sheets thì Google trả 403, dễ nhầm với "chưa được chia sẻ sheet": báo đăng nhập lại ngay.
          if (!tok.scope.includes('spreadsheets')) return fail(c, NO_SHEETS_SCOPE.status, NO_SHEETS_SCOPE.code, NO_SHEETS_SCOPE.message)
          refreshToken = decrypt(tok.refreshTokenEnc, config.tokenKey)
        } catch {
          // Token không giải mã được (PF_TOKEN_KEY đã đổi): như chưa có token.
          return fail(c, NO_TOKEN.status, NO_TOKEN.code, NO_TOKEN.message)
        }

        let header: string[]
        try {
          header = await sheets.readHeaderRow(refreshToken, general.sheetId, general.tabName)
        } catch (e) {
          if (!(e instanceof SheetsError)) throw e
          const f = SHEET_FAILURE[e.reason](general)
          log('settings.columns_check_failed', { user_id: actor.id, reason: e.reason })
          return fail(c, f.status, f.code, f.message)
        }
        const { index, missing } = resolveColumns(header, map)
        log('settings.columns_checked', { user_id: actor.id, missing: missing.length })
        return c.json({ sheetId: general.sheetId, tabName: general.tabName, header, index, missing })
      })
  )
}
