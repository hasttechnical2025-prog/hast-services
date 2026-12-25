import { describe, it, expect } from 'vitest'
import {
  computeMonthUsage,
  formatScheduleSummary,
  getNextMonthFirstDate,
  getPrevMonthKey,
  hashAgentKey,
  isScheduleDueNow,
  isValidPrinterSerial,
  parseCrExcludedMachines,
  resolveCrPermissions,
  scheduleFromChotSo,
  shortenModelName,
  type CrSchedule,
} from './counter-reader'

describe('counter-reader helpers', () => {
  it('shortens vendor prefixes cleanly', () => {
    expect(shortenModelName('KONICA MINOLTA bizhub 550i')).toBe('bizhub 550i')
    expect(shortenModelName('FUJI XEROX ApeosPort C3060 Multifunction Printer')).toBe('ApeosPort C3060')
    expect(shortenModelName('EPSON EM-C8100 Series')).toBe('EM-C8100 Series')
  })

  it('computes monthly usage using previous month end baseline', () => {
    const res = computeMonthUsage(
      [
        { reading_date: '2026-11-28', total: 1000, bw: 800, color: 200 },
        { reading_date: '2026-12-10', total: 1150, bw: 900, color: 250 },
        { reading_date: '2026-12-25', total: 1400, bw: 1100, color: 300, synced_sct_month: '2026-12' },
      ],
      '2026-12'
    )
    expect(res.hasData).toBe(true)
    expect(res.usedTotal).toBe(400)
    expect(res.usedBw).toBe(300)
    expect(res.usedColor).toBe(100)
    expect(res.syncedToSct).toBe(true)
  })

  it('evaluates dynamic role permissions and always keeps admin full', () => {
    expect(resolveCrPermissions('admin', '{}').viewCounters).toBe(true)
    expect(resolveCrPermissions('tech_admin', '{}').viewCounters).toBe(false)
    expect(resolveCrPermissions('staff', '{}').viewCounters).toBe(false)
    // KTV chưa bật can_counter_reader -> khóa hoàn toàn kể cả khi saved có bật
    expect(resolveCrPermissions('ktv', '{}', false).viewCounters).toBe(false)
    expect(resolveCrPermissions('ktv', JSON.stringify({ ktv: { viewCounters: true, closePeriod: true } }), false).viewCounters).toBe(false)
    // KTV đã bật can_counter_reader -> nhận quyền KTV mặc định + overrides
    expect(resolveCrPermissions('ktv', '{}', true).viewCounters).toBe(true)
    expect(resolveCrPermissions('ktv', '{}', true).downloadAgentConfig).toBe(true)
    expect(resolveCrPermissions('ktv', '{}', true).closePeriod).toBe(false)

    const saved = JSON.stringify({ staff: { exportCsv: false, downloadAgentConfig: true }, ktv: { closePeriod: true } })
    expect(resolveCrPermissions('admin', saved).configSystem).toBe(true)
    expect(resolveCrPermissions('staff', saved).exportCsv).toBe(false)
    expect(resolveCrPermissions('staff', saved).downloadAgentConfig).toBe(true)
    expect(resolveCrPermissions('staff', saved).configSystem).toBe(false)
    expect(resolveCrPermissions('ktv', saved, true).closePeriod).toBe(true)
  })

  it('triggers schedule on fixed date/time and shifts weekend to Friday', () => {
    const schedule: CrSchedule = {
      recurring: [{ day: 27, time: '16:30' }], // 27/12/2026 is Sunday -> shifts to Friday 25/12/2026
      specificDates: [{ date: '2026-12-29', time: '10:00' }],
      catchUpMissed: true,
      shiftWeekendToFriday: true,
    }
    expect(formatScheduleSummary(schedule)).toContain('Ngày 27 · 16:30')

    // Friday 25/12/2026 16:35 VN = 09:35 UTC -> due!
    const friAfter = new Date('2026-12-25T09:35:00Z')
    expect(isScheduleDueNow(schedule, '2026-12-20T09:00:00Z', friAfter).due).toBe(true)
    // Already synced at 16:31 VN -> not due!
    expect(isScheduleDueNow(schedule, '2026-12-25T09:31:00Z', friAfter).due).toBe(false)
    // Specific date 29/12/2026 10:05 VN = 03:05 UTC -> due!
    const specAfter = new Date('2026-12-29T03:05:00Z')
    expect(isScheduleDueNow(schedule, '2026-12-25T09:31:00Z', specAfter).due).toBe(true)
  })

  it('hashes agent keys deterministically', () => {
    expect(hashAgentKey('ak_test123')).toBe(hashAgentKey(' ak_test123 '))
    expect(hashAgentKey('ak_test123')).toHaveLength(64)
  })

  it('validates printer serial strictly and rejects PostgREST filter injection', () => {
    expect(isValidPrinterSerial('AAJ7090-12345')).toBe(true)
    expect(isValidPrinterSerial('TC101122.01')).toBe(true)
    expect(isValidPrinterSerial('ab')).toBe(false)
    expect(isValidPrinterSerial('123,serial.ilike.%')).toBe(false)
    expect(isValidPrinterSerial('abc(def)')).toBe(false)
    expect(isValidPrinterSerial('abc def')).toBe(false)
  })

  it('computes next and previous month keys cleanly including year rollover', () => {
    expect(getNextMonthFirstDate('2026-04')).toBe('2026-05-01')
    expect(getNextMonthFirstDate('2026-12')).toBe('2027-01-01')
    expect(getPrevMonthKey('2026-12')).toBe('2026-11')
    expect(getPrevMonthKey('2026-01')).toBe('2025-12')
  })

  it('derives default counter schedule from soct_khach_hang chot_so fields', () => {
    expect(scheduleFromChotSo(15, false).recurring).toEqual([{ day: 15, time: '16:30' }])
    expect(scheduleFromChotSo(25, true).recurring).toEqual([{ day: 'last', time: '16:30' }])
    expect(scheduleFromChotSo(null, false).recurring).toEqual([{ day: 25, time: '16:30' }])
  })

  it('parses excluded machines config safely', () => {
    expect(parseCrExcludedMachines(null)).toEqual({})
    expect(parseCrExcludedMachines('bad-json')).toEqual({})
    const parsed = parseCrExcludedMachines(
      JSON.stringify({
        'kh-1': { reason: 'IT khách không cho cài', at: '2026-12-24T01:00:00Z', by: 'Admin' },
        'kh-2': 'Đã lấy qua Email',
      })
    )
    expect(parsed['kh-1']?.reason).toBe('IT khách không cho cài')
    expect(parsed['kh-2']?.reason).toBe('Đã lấy qua Email')
  })
})
