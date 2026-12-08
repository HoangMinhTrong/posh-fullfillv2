import { afterEach, describe, expect, it, vi } from 'vitest'
import { SheetsError, googleSheets, quoteTab } from '../src/adapters/sheets.ts'
import { GoogleAuthError, type GoogleOAuth } from '../src/auth/google.ts'

const google = (accessToken: GoogleOAuth['accessToken']): GoogleOAuth => ({
  authUrl: () => '',
  exchangeCode: async () => {
    throw new Error('unused')
  },
  accessToken,
})

const stubFetch = (status: number, body: unknown) => {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => vi.unstubAllGlobals())

describe('adapter Sheets (AD-14, E05-REQ-15)', () => {
  it('chỉ GET dòng 1 của tab, tên tab có nháy đơn được bọc đúng', async () => {
    const fn = stubFetch(200, { values: [['', 'Month', 5]] })
    const row = await googleSheets(google(async () => 'at')).readHeaderRow('rt', 'sheet_ID-1', "Team O'Neil")
    expect(row).toEqual(['', 'Month', '5'])
    const [url, init] = fn.mock.calls[0]!
    expect(decodeURIComponent(url)).toBe("https://sheets.googleapis.com/v4/spreadsheets/sheet_ID-1/values/'Team O''Neil'!1:1?majorDimension=ROWS")
    expect(init?.method ?? 'GET').toBe('GET')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer at')
    expect(quoteTab('Team Trọng')).toBe("'Team Trọng'")
  })

  it('tab trống → mảng rỗng', async () => {
    stubFetch(200, {})
    expect(await googleSheets(google(async () => 'at')).readHeaderRow('rt', 'id', 'T')).toEqual([])
  })

  it.each([
    [401, 'relogin'],
    [403, 'no_access'],
    [404, 'sheet_not_found'],
    [400, 'tab_not_found'],
    [500, 'unavailable'],
  ])('HTTP %i → %s', async (status, reason) => {
    stubFetch(status, { error: {} })
    await expect(googleSheets(google(async () => 'at')).readHeaderRow('rt', 'id', 'T')).rejects.toMatchObject({ reason })
  })

  it('refresh token hết hạn → relogin; lỗi token tạm → unavailable', async () => {
    const fn = stubFetch(200, {})
    const expired = googleSheets(google(async () => { throw new GoogleAuthError('invalid_grant') }))
    await expect(expired.readHeaderRow('rt', 'id', 'T')).rejects.toBeInstanceOf(SheetsError)
    await expect(expired.readHeaderRow('rt', 'id', 'T')).rejects.toMatchObject({ reason: 'relogin' })
    const flaky = googleSheets(google(async () => { throw new Error('ECONNRESET') }))
    await expect(flaky.readHeaderRow('rt', 'id', 'T')).rejects.toMatchObject({ reason: 'unavailable' })
    expect(fn).not.toHaveBeenCalled()
  })
})
