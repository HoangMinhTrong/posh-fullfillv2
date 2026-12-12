import { DEFAULT_COLUMN_MAP, DEFAULT_GENERAL } from '@pf/core'
import { appSettings, auditLog, costs, googleTokens } from '@pf/db'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ADMIN_EMAIL, json, setup } from './helpers.ts'

const OLD_HEADER = Object.values(DEFAULT_COLUMN_MAP)
const S = '/api/admin/settings'

async function withAdmin() {
  const t = await setup()
  const admin = await t.login(ADMIN_EMAIL, 'rt-admin')
  const member = await t.login('member@example.com')
  const adminId = (await json(await t.get('/api/me', admin.cookie))).user.id as string
  // Sheet Team giả mang tiêu đề app cũ từ cột B.
  t.sheets.tabs[DEFAULT_GENERAL.sheetId] = { [DEFAULT_GENERAL.tabName]: [['', ...OLD_HEADER]] }
  return { ...t, admin: admin.cookie, member: member.cookie, adminId }
}

const audits = (t: Awaited<ReturnType<typeof withAdmin>>, entity: string) =>
  t.db.select().from(auditLog).where(eq(auditLog.entity, entity))

describe('cài đặt chung (E05-REQ-12)', () => {
  it('lần đầu mở: trả giá trị app cũ, saved = false', async () => {
    const t = await withAdmin()
    const res = await t.get(`${S}/general`, t.admin)
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.saved).toBe(false)
    expect(body.general).toEqual({
      team: 'Trọng',
      shops: [
        { closet: 'danielle78999', code: 'DE40' },
        { closet: 'trudismith965', code: 'HT22' },
      ],
      sheetId: '11YmEoDk3KukKlmtoHzMJ1WkWIs2FTab6lYFND-s3Oxo',
      tabName: 'Team Trọng',
      labelFolderId: '1iltjzrRomj59C249usfI6hl3tIP8OcQh',
      designFolderId: '1Vrb6ssT7TEgbCHnKLqAb2_l9N51gsY2r',
    })
  })

  it('đổi tab thành "Team B" → đọc lại thấy "Team B"; nhật ký giá trị cũ là mặc định', async () => {
    const t = await withAdmin()
    const res = await t.put(`${S}/general`, { ...DEFAULT_GENERAL, tabName: '  Team B ' }, t.admin)
    expect(res.status).toBe(200)
    const body = await json(await t.get(`${S}/general`, t.admin))
    expect(body).toMatchObject({ saved: true, general: { tabName: 'Team B' } })
    const rows = await audits(t, 'settings')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actorId: t.adminId, entityId: 'general', field: 'tabName', oldValue: 'Team Trọng', newValue: 'Team B' })
  })

  it('closet lưu chữ thường; đổi Shop ghi nhật ký trường shops', async () => {
    const t = await withAdmin()
    const shops = [...DEFAULT_GENERAL.shops, { closet: ' NewShop1 ', code: 'NS1' }]
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, shops }, t.admin)
    const body = await json(await t.get(`${S}/general`, t.admin))
    expect(body.general.shops.at(-1)).toEqual({ closet: 'newshop1', code: 'NS1' })
    const [row] = await audits(t, 'settings')
    expect(row).toMatchObject({ field: 'shops', oldValue: DEFAULT_GENERAL.shops })
  })

  it('thiếu ID sheet, thiếu tab, Shop trùng, trường lạ → 400, dữ liệu giữ nguyên', async () => {
    const t = await withAdmin()
    const bad = [
      { ...DEFAULT_GENERAL, sheetId: '' },
      { ...DEFAULT_GENERAL, tabName: '   ' },
      { ...DEFAULT_GENERAL, sheetId: '../../etc' },
      { ...DEFAULT_GENERAL, shops: [...DEFAULT_GENERAL.shops, { closet: 'DANIELLE78999', code: 'X1' }] },
      { ...DEFAULT_GENERAL, shops: [...DEFAULT_GENERAL.shops, { closet: 'other', code: 'de40' }] },
      { ...DEFAULT_GENERAL, seller: 'Trọng' },
      (({ team: _team, ...rest }) => rest)(DEFAULT_GENERAL),
      null,
    ]
    for (const body of bad) {
      const res = await t.put(`${S}/general`, body, t.admin)
      expect(res.status, JSON.stringify(body)).toBe(400)
      const err = (await json(res)).error
      expect(err.code).toBe('INVALID_INPUT')
      expect(err.message).toMatch(/[ạảãáàâăêôơưđịệố]/) // tiếng Việt
    }
    expect((await json(await t.put(`${S}/general`, { ...DEFAULT_GENERAL, sheetId: '' }, t.admin))).error.message).toMatch(/ID sheet/)
    expect((await json(await t.put(`${S}/general`, bad[3], t.admin))).error.message).toMatch(/danielle78999 bị trùng/)
    expect((await json(await t.get(`${S}/general`, t.admin))).saved).toBe(false)
    expect(await audits(t, 'settings')).toHaveLength(0)
  })

  it('E05-REQ-11: lưu mà không đổi gì → không ghi nhật ký', async () => {
    const t = await withAdmin()
    await t.put(`${S}/general`, DEFAULT_GENERAL, t.admin)
    expect(await audits(t, 'settings')).toHaveLength(0)
    expect((await json(await t.get(`${S}/general`, t.admin))).saved).toBe(true)
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, team: 'B' }, t.admin)
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, team: 'B' }, t.admin)
    expect(await audits(t, 'settings')).toHaveLength(1)
  })
})

describe('giá vốn (E05-REQ-13)', () => {
  it('chưa có giá → danh sách rỗng', async () => {
    const t = await withAdmin()
    expect(await json(await t.get(`${S}/costs`, t.admin))).toEqual({ costs: [] })
  })

  it('"Classic T-Shirt" + "S" = "5,49" → đọc lại 5.49, lưu numeric(10,2)', async () => {
    const t = await withAdmin()
    const res = await t.put(`${S}/costs`, { costs: [{ garmentType: 'Classic T-Shirt', size: 'S', price: '5,49' }] }, t.admin)
    expect(res.status).toBe(200)
    const body = await json(await t.get(`${S}/costs`, t.admin))
    expect(body.costs).toEqual([{ garmentType: 'Classic T-Shirt', size: 'S', price: '5.49' }])
    const [row] = await t.db.select().from(costs)
    expect(row!.price).toBe('5.49')
  })

  it('sắp theo loại áo rồi size', async () => {
    const t = await withAdmin()
    const input = [
      { garmentType: 'Hoodie', size: 'XL', price: 9 },
      { garmentType: 'Classic T-Shirt', size: 'L', price: '5,49' },
      { garmentType: 'Hoodie', size: 'S', price: '8.5' },
      { garmentType: 'Classic T-Shirt', size: 'S', price: '5,49' },
    ]
    await t.put(`${S}/costs`, { costs: input }, t.admin)
    const body = await json(await t.get(`${S}/costs`, t.admin))
    expect(body.costs.map((c: { garmentType: string; size: string }) => `${c.garmentType}|${c.size}`)).toEqual([
      'Classic T-Shirt|S',
      'Classic T-Shirt|L',
      'Hoodie|S',
      'Hoodie|XL',
    ])
    expect(body.costs[3].price).toBe('9.00')
  })

  it('giá âm, không phải số, cặp trùng → 400, bảng giữ nguyên', async () => {
    const t = await withAdmin()
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Hoodie', size: 'S', price: '8' }] }, t.admin)
    const bad = [
      [{ garmentType: 'Hoodie', size: 'S', price: '-1' }],
      [{ garmentType: 'Hoodie', size: 'S', price: 'năm đô' }],
      [{ garmentType: 'Hoodie', size: 'S', price: -2 }],
      [
        { garmentType: 'Hoodie', size: 'M', price: '8' },
        { garmentType: 'hoodie', size: 'm', price: '9' },
      ],
      [{ garmentType: '', size: 'S', price: '1' }],
      [{ garmentType: 'Hoodie', size: 'S' }],
    ]
    for (const list of bad) {
      const res = await t.put(`${S}/costs`, { costs: list }, t.admin)
      expect(res.status, JSON.stringify(list)).toBe(400)
      expect((await json(res)).error.code).toBe('INVALID_INPUT')
    }
    expect((await json(await t.get(`${S}/costs`, t.admin))).costs).toEqual([{ garmentType: 'Hoodie', size: 'S', price: '8.00' }])
  })

  it('E05-REQ-11: đổi 5.49 → 5.99 ghi nhật ký entity cost, field "Classic T-Shirt|S", cũ, mới, người làm', async () => {
    const t = await withAdmin()
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Classic T-Shirt', size: 'S', price: '5,49' }] }, t.admin)
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Classic T-Shirt', size: 'S', price: '5,99' }] }, t.admin)
    const rows = await audits(t, 'cost')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ field: 'Classic T-Shirt|S', oldValue: null, newValue: 5.49, actorId: t.adminId })
    expect(rows[1]).toMatchObject({ field: 'Classic T-Shirt|S', oldValue: 5.49, newValue: 5.99, actorId: t.adminId })
  })

  it('thêm, xoá ghi từng cặp; lưu lại y hệt không ghi gì', async () => {
    const t = await withAdmin()
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Hoodie', size: 'S', price: '8' }] }, t.admin)
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Hoodie', size: 'M', price: '8' }] }, t.admin)
    const rows = await audits(t, 'cost')
    expect(rows.slice(1).map((r) => [r.field, r.oldValue, r.newValue])).toEqual([
      ['Hoodie|S', 8, null],
      ['Hoodie|M', null, 8],
    ])
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Hoodie', size: 'M', price: '8,00' }] }, t.admin)
    expect(await audits(t, 'cost')).toHaveLength(3)
  })

  it('xoá hết giá vốn', async () => {
    const t = await withAdmin()
    await t.put(`${S}/costs`, { costs: [{ garmentType: 'Hoodie', size: 'S', price: '8' }] }, t.admin)
    expect((await t.put(`${S}/costs`, { costs: [] }, t.admin)).status).toBe(200)
    expect((await json(await t.get(`${S}/costs`, t.admin))).costs).toEqual([])
  })
})

describe('Ánh xạ cột (E05-REQ-14, 16)', () => {
  it('DB trống → đủ 27 trường với tên tiêu đề app cũ', async () => {
    const t = await withAdmin()
    const body = await json(await t.get(`${S}/columns`, t.admin))
    expect(body.saved).toBe(false)
    expect(Object.keys(body.columns)).toHaveLength(27)
    expect(Object.values(body.columns)).toEqual(OLD_HEADER)
    expect(body.columns.month).toBe('Month')
    expect(body.columns.tracking).toBe('Tracking')
  })

  it('đổi "Tracking" → "Tracking số" → đọc lại thấy tên mới, nhật ký một dòng', async () => {
    const t = await withAdmin()
    const res = await t.put(`${S}/columns`, { columns: { ...DEFAULT_COLUMN_MAP, tracking: 'Tracking số' } }, t.admin)
    expect(res.status).toBe(200)
    const body = await json(await t.get(`${S}/columns`, t.admin))
    expect(body).toMatchObject({ saved: true, columns: { tracking: 'Tracking số' } })
    const rows = await audits(t, 'settings')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entityId: 'column_map', field: 'tracking', oldValue: 'Tracking', newValue: 'Tracking số', actorId: t.adminId })
  })

  it('tên trống, tên trùng, thiếu trường, trường lạ → 400', async () => {
    const t = await withAdmin()
    const { tracking: _t, ...missing } = DEFAULT_COLUMN_MAP
    const bad = [
      { ...DEFAULT_COLUMN_MAP, tracking: '  ' },
      { ...DEFAULT_COLUMN_MAP, note: 'TRACKING' },
      missing,
      { ...DEFAULT_COLUMN_MAP, extra: 'X' },
    ]
    for (const columns of bad) {
      const res = await t.put(`${S}/columns`, { columns }, t.admin)
      expect(res.status, JSON.stringify(columns)).toBe(400)
      expect((await json(res)).error.code).toBe('INVALID_INPUT')
    }
    expect((await json(await t.put(`${S}/columns`, { columns: bad[1] }, t.admin))).error.message).toMatch(/cùng dùng tên cột/)
    expect((await json(await t.get(`${S}/columns`, t.admin))).saved).toBe(false)
  })

  it('E05-REQ-11: lưu ánh xạ không đổi → không ghi nhật ký', async () => {
    const t = await withAdmin()
    await t.put(`${S}/columns`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    await t.put(`${S}/columns`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(await audits(t, 'settings')).toHaveLength(0)
  })
})

describe('kiểm với sheet Team (E05-REQ-15, 17)', () => {
  it('sheet đủ cột → missing rỗng, chỉ số cột đúng; dùng sheet + tab đã lưu và token của admin', async () => {
    const t = await withAdmin()
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(200)
    const body = await json(res)
    expect(body.missing).toEqual([])
    expect(body.index.month).toBe(1)
    expect(body.index.tracking).toBe(27)
    expect(body).toMatchObject({ sheetId: DEFAULT_GENERAL.sheetId, tabName: DEFAULT_GENERAL.tabName })
    expect(t.sheets.calls).toEqual([{ refreshToken: 'rt-admin', sheetId: DEFAULT_GENERAL.sheetId, tab: DEFAULT_GENERAL.tabName }])
  })

  it('sheet không còn cột "Tracking" → missing = ["Tracking"]', async () => {
    const t = await withAdmin()
    t.sheets.tabs[DEFAULT_GENERAL.sheetId]![DEFAULT_GENERAL.tabName] = [OLD_HEADER.filter((h) => h !== 'Tracking')]
    const body = await json(await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin))
    expect(body.missing).toEqual(['Tracking'])
  })

  it('OKR-5: sheet đổi tên cột → sửa ánh xạ đang sửa, kiểm lại hết thiếu, rồi lưu', async () => {
    const t = await withAdmin()
    t.sheets.tabs[DEFAULT_GENERAL.sheetId]![DEFAULT_GENERAL.tabName] = [OLD_HEADER.map((h) => (h === 'Tracking' ? 'Tracking số' : h))]
    expect((await json(await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin))).missing).toEqual(['Tracking'])
    const edited = { ...DEFAULT_COLUMN_MAP, tracking: 'Tracking số' }
    expect((await json(await t.post(`${S}/columns/check`, { columns: edited }, t.admin))).missing).toEqual([])
    // Kiểm không lưu gì.
    expect((await json(await t.get(`${S}/columns`, t.admin))).saved).toBe(false)
    expect((await t.put(`${S}/columns`, { columns: edited }, t.admin)).status).toBe(200)
  })

  it('E05-REQ-17: tiêu đề đổi chỗ, khác hoa thường, thừa khoảng trắng → đúng chỉ số', async () => {
    const t = await withAdmin()
    t.sheets.tabs[DEFAULT_GENERAL.sheetId]![DEFAULT_GENERAL.tabName] = [['  TRACKING ', ...OLD_HEADER.filter((h) => h !== 'Tracking').map((h) => ` ${h.toLowerCase()}`)]]
    const body = await json(await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin))
    expect(body.missing).toEqual([])
    expect(body.index.tracking).toBe(0)
    expect(body.index.month).toBe(1)
  })

  it('dùng ID sheet + tab đã lưu ở cài đặt chung', async () => {
    const t = await withAdmin()
    t.sheets.tabs[DEFAULT_GENERAL.sheetId]!['Team B'] = [['Month']]
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, tabName: 'Team B' }, t.admin)
    const body = await json(await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin))
    expect(body.tabName).toBe('Team B')
    expect(body.missing).toHaveLength(26)
  })

  it('admin không có token → 409 NEED_RELOGIN, lời báo tiếng Việt', async () => {
    const t = await withAdmin()
    await t.db.delete(googleTokens).where(eq(googleTokens.userId, t.adminId))
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(409)
    const err = (await json(res)).error
    expect(err.code).toBe('NEED_RELOGIN')
    expect(err.message).toMatch(/đăng nhập lại/)
    expect(t.sheets.calls).toHaveLength(0)
  })

  it('token không có quyền Sheets → 409 NEED_RELOGIN nói rõ quyền Sheets, không gọi Google', async () => {
    const t = await withAdmin()
    await t.db.update(googleTokens).set({ scope: 'openid email profile https://www.googleapis.com/auth/drive' }).where(eq(googleTokens.userId, t.adminId))
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(409)
    const err = (await json(res)).error
    expect(err.code).toBe('NEED_RELOGIN')
    expect(err.message).toMatch(/Google Sheets/)
    expect(t.sheets.calls).toHaveLength(0)
  })

  it('token không giải mã được (PF_TOKEN_KEY đã đổi) → 409 NEED_RELOGIN, không gọi Google', async () => {
    const t = await withAdmin()
    await t.db.update(googleTokens).set({ refreshTokenEnc: 'v1.hong.hong.hong' }).where(eq(googleTokens.userId, t.adminId))
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(409)
    expect((await json(res)).error.code).toBe('NEED_RELOGIN')
    expect(t.sheets.calls).toHaveLength(0)
  })

  it('refresh token hết hạn → 409 NEED_RELOGIN', async () => {
    const t = await setup()
    const admin = await t.login(ADMIN_EMAIL, 'rt-expired')
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, admin.cookie)
    expect(res.status).toBe(409)
    expect((await json(res)).error.code).toBe('NEED_RELOGIN')
  })

  it('sheet sai ID → 502 SHEET_UNREADABLE nói rõ ID', async () => {
    const t = await withAdmin()
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, sheetId: 'wrongSheetId123' }, t.admin)
    const res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(502)
    const err = (await json(res)).error
    expect(err.code).toBe('SHEET_UNREADABLE')
    expect(err.message).toMatch(/không tìm thấy sheet có ID wrongSheetId123/)
  })

  it('tab không có → 502 nói rõ tên tab', async () => {
    const t = await withAdmin()
    await t.put(`${S}/general`, { ...DEFAULT_GENERAL, tabName: 'Team X' }, t.admin)
    const err = (await json(await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin))).error
    expect(err).toMatchObject({ code: 'SHEET_UNREADABLE' })
    expect(err.message).toMatch(/không có tab "Team X"/)
  })

  it('không có quyền xem sheet → 502 nói rõ quyền; Google lỗi tạm → 502', async () => {
    const t = await withAdmin()
    t.sheets.failNext = 'no_access'
    let res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(502)
    expect((await json(res)).error.message).toMatch(/không có quyền xem sheet/)
    t.sheets.failNext = 'unavailable'
    res = await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.admin)
    expect(res.status).toBe(502)
    expect((await json(res)).error.code).toBe('SHEET_UNREADABLE')
  })

  it('ánh xạ gửi lên sai → 400, không gọi Google', async () => {
    const t = await withAdmin()
    const res = await t.post(`${S}/columns/check`, { columns: { ...DEFAULT_COLUMN_MAP, size: '' } }, t.admin)
    expect(res.status).toBe(400)
    expect(t.sheets.calls).toHaveLength(0)
  })
})

describe('INV-10: chỉ admin', () => {
  it('người làm fulfill đọc hoặc lưu bất kỳ phần nào → 403, dữ liệu giữ nguyên', async () => {
    const t = await withAdmin()
    for (const path of ['general', 'costs', 'columns']) expect((await t.get(`${S}/${path}`, t.member)).status).toBe(403)
    const puts: [string, unknown][] = [
      ['general', { ...DEFAULT_GENERAL, tabName: 'Hack' }],
      ['costs', { costs: [{ garmentType: 'Hoodie', size: 'S', price: '1' }] }],
      ['columns', { columns: { ...DEFAULT_COLUMN_MAP, tracking: 'X' } }],
    ]
    for (const [path, body] of puts) {
      const res = await t.put(`${S}/${path}`, body, t.member)
      expect(res.status).toBe(403)
      expect((await json(res)).error.code).toBe('FORBIDDEN')
    }
    expect((await t.post(`${S}/columns/check`, { columns: DEFAULT_COLUMN_MAP }, t.member)).status).toBe(403)
    expect(await t.db.select().from(appSettings)).toHaveLength(0)
    expect(await t.db.select().from(costs)).toHaveLength(0)
    expect(await t.db.select().from(auditLog).where(and(eq(auditLog.entity, 'settings')))).toHaveLength(0)
    expect(t.sheets.calls).toHaveLength(0)
  })

  it('chưa đăng nhập → 401', async () => {
    const t = await withAdmin()
    expect((await t.get(`${S}/general`)).status).toBe(401)
    expect((await t.put(`${S}/costs`, { costs: [] })).status).toBe(401)
  })
})
