import { readFileSync } from 'node:fs'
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

describe('adapter Sheets: ghi (story 3.3, AD-14, INV-1)', () => {
  const sheets = () => googleSheets(google(async () => 'at'))
  const TABS = { sheets: [{ properties: { sheetId: 0, title: 'Khác' } }, { properties: { sheetId: 77, title: 'Team' } }] }

  it('INV-1: mã adapter không có addSheet, deleteSheet, updateSheetProperties', () => {
    const src = readFileSync(new URL('../src/adapters/sheets.ts', import.meta.url), 'utf8')
    for (const word of ['addSheet', 'deleteSheet', 'updateSheetProperties', 'insertDimension', 'deleteDimension', 'appendDimension']) expect(src).not.toContain(word)
    expect(Object.keys(sheets()).sort()).toEqual(['findRowsByMetadata', 'readColumns', 'readHeader', 'readHeaderRow', 'tagAndMerge', 'writeCells'])
  })

  it('writeCells: values:batchUpdate USER_ENTERED, mỗi ô một range theo chữ cột', async () => {
    const fn = stubFetch(200, {})
    await sheets().writeCells('at', 'S', "O'N", [{ row: 121, col: 7, value: '=F121' }, { row: 121, col: 27, value: "'9400" }])
    const [url, init] = fn.mock.calls[0]!
    expect(url).toBe('https://sheets.googleapis.com/v4/spreadsheets/S/values:batchUpdate')
    expect(JSON.parse(init!.body as string)).toEqual({
      valueInputOption: 'USER_ENTERED',
      data: [
        { range: "'O''N'!H121", values: [['=F121']] },
        { range: "'O''N'!AB121", values: [["'9400"]] },
      ],
    })
    fn.mockClear()
    await sheets().writeCells('at', 'S', 'T', [])
    expect(fn).not.toHaveBeenCalled()
  })

  it('readColumns: batchGet theo cột, thiếu cột → mảng rỗng', async () => {
    const fn = stubFetch(200, { valueRanges: [{ values: [['Date', '1/12', '']] }, {}] })
    expect(await sheets().readColumns('at', 'S', 'T', [2, 6])).toEqual([['Date', '1/12', ''], []])
    const url = new URL(fn.mock.calls[0]![0])
    expect(url.searchParams.getAll('ranges')).toEqual(["'T'!C:C", "'T'!G:G"])
    expect(url.searchParams.get('majorDimension')).toBe('COLUMNS')
  })

  it('findRowsByMetadata: chỉ metadata dòng của đúng tab → số dòng', async () => {
    const replies = [
      TABS,
      {
        matchedDeveloperMetadata: [
          { developerMetadata: { metadataKey: 'pf_row_id', metadataValue: 'a', location: { dimensionRange: { sheetId: 77, dimension: 'ROWS', startIndex: 120, endIndex: 121 } } } },
          { developerMetadata: { metadataKey: 'pf_row_id', metadataValue: 'b', location: { dimensionRange: { sheetId: 0, dimension: 'ROWS', startIndex: 5, endIndex: 6 } } } },
        ],
      },
    ]
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(replies.shift())))
    vi.stubGlobal('fetch', fn)
    expect(await sheets().findRowsByMetadata('at', 'S', 'Team', ['a', 'b'])).toEqual(new Map([['a', 121]]))
    const [url, init] = fn.mock.calls[1]!
    expect(url).toBe('https://sheets.googleapis.com/v4/spreadsheets/S/developerMetadata:search')
    expect(JSON.parse(init!.body as string)).toEqual({
      dataFilters: ['a', 'b'].map((v) => ({ developerMetadataLookup: { metadataKey: 'pf_row_id', metadataValue: v } })),
    })
  })

  it('tagAndMerge: chỉ createDeveloperMetadata, mergeCells, repeatCell; tab không có → tab_not_found', async () => {
    const replies = [TABS, {}]
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(replies.shift())))
    vi.stubGlobal('fetch', fn)
    await sheets().tagAndMerge('at', 'S', 'Team', { rows: [{ row: 2, id: 'a' }, { row: 3, id: 'b' }], merges: [{ start: 2, n: 2, cols: [6] }] })
    const body = JSON.parse(fn.mock.calls[1]![1]!.body as string) as { requests: Record<string, unknown>[] }
    expect(body.requests.map((r) => Object.keys(r)[0])).toEqual(['createDeveloperMetadata', 'createDeveloperMetadata', 'mergeCells', 'repeatCell'])
    expect(body.requests[0]).toEqual({
      createDeveloperMetadata: {
        developerMetadata: { metadataKey: 'pf_row_id', metadataValue: 'a', location: { dimensionRange: { sheetId: 77, dimension: 'ROWS', startIndex: 1, endIndex: 2 } }, visibility: 'PROJECT' },
      },
    })
    expect(body.requests[2]).toEqual({ mergeCells: { range: { sheetId: 77, startRowIndex: 1, endRowIndex: 3, startColumnIndex: 6, endColumnIndex: 7 }, mergeType: 'MERGE_ALL' } })

    stubFetch(200, TABS)
    await expect(sheets().tagAndMerge('at', 'S', 'Không có', { rows: [{ row: 2, id: 'a' }], merges: [] })).rejects.toMatchObject({ reason: 'tab_not_found' })
  })

  it('ghi lỗi: 403 hạn mức → unavailable, 403 khác → no_access, 400 khi ghi → unavailable; huỷ bằng signal → unavailable', async () => {
    stubFetch(403, { error: { status: 'RATE_LIMIT_EXCEEDED' } })
    await expect(sheets().writeCells('at', 'S', 'T', [{ row: 2, col: 1, value: 'x' }])).rejects.toMatchObject({ reason: 'unavailable' })
    stubFetch(403, { error: {} })
    await expect(sheets().writeCells('at', 'S', 'T', [{ row: 2, col: 1, value: 'x' }])).rejects.toMatchObject({ reason: 'no_access' })
    stubFetch(400, { error: {} })
    await expect(sheets().writeCells('at', 'S', 'T', [{ row: 2, col: 1, value: 'x' }])).rejects.toMatchObject({ reason: 'unavailable' })
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))))
    await expect(sheets().readHeader('at', 'S', 'T', AbortSignal.timeout(20))).rejects.toMatchObject({ reason: 'unavailable' })
  })
})
