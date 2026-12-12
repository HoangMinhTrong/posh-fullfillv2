import { describe, expect, it } from 'vitest'
import { MAX_SYNC_ATTEMPTS, dayFolder, driveFileName, nextAttempt } from './sync.ts'

describe('driveFileName (E03-REQ-13)', () => {
  it('buyer_tracking.pdf', () => expect(driveFileName('anna', '9400111')).toBe('anna_9400111.pdf'))
  it('bỏ ký tự cấm /\\:*?"<>|', () => expect(driveFileName('a/b\\c:d*e?f"g<h>i|j', '1')).toBe('abcdefghij_1.pdf'))
  it('thiếu một phần → không có _ thừa; rỗng → label.pdf', () => {
    expect(driveFileName('anna', null)).toBe('anna.pdf')
    expect(driveFileName('', '')).toBe('label.pdf')
    expect(driveFileName('///', null)).toBe('label.pdf')
  })
})

describe('dayFolder', () => {
  it('2026-12-08 → 08/12/2026', () => expect(dayFolder('2026-12-08')).toBe('08/12/2026'))
})

describe('nextAttempt (E03-REQ-11, 16)', () => {
  it('relogin: không tăng attempts, 15 phút, vẫn pending', () => {
    expect(nextAttempt(3, 'relogin')).toEqual({ status: 'pending', attempts: 3, delayMin: 15 })
    // INV-4: sheet thiếu cột → chờ admin sửa, không tính là một lần thử.
    expect(nextAttempt(3, 'missing_columns')).toEqual({ status: 'pending', attempts: 3, delayMin: 15 })
    expect(nextAttempt(3, 'settings')).toEqual({ status: 'pending', attempts: 3, delayMin: 15 })
  })
  it('lỗi khác: +1, hẹn min(2^n, 60) phút', () => {
    expect(nextAttempt(0, 'unavailable')).toEqual({ status: 'pending', attempts: 1, delayMin: 2 })
    expect(nextAttempt(4, 'no_access')).toEqual({ status: 'pending', attempts: 5, delayMin: 32 })
    expect(nextAttempt(5, 'not_found')).toEqual({ status: 'pending', attempts: 6, delayMin: 60 })
  })
  it('lần thứ 8 → failed', () => {
    expect(nextAttempt(MAX_SYNC_ATTEMPTS - 2, 'unavailable').status).toBe('pending')
    expect(nextAttempt(MAX_SYNC_ATTEMPTS - 1, 'unavailable').status).toBe('failed')
  })
})
