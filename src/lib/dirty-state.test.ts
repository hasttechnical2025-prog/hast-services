import { describe, expect, it } from 'vitest'
import {
  getSaveButtonState,
  isDirtyValue,
  isSameDirtyValue,
  normDirtyCodeList,
  normDirtyNumber,
  normDirtyText,
  normalizeForDirty,
  shouldAcceptServerSync,
} from './dirty-state'

describe('dirty-state — normalizeForDirty & so sánh', () => {
  it('gom null, undefined và chuỗi rỗng/khoảng trắng về tương đương nhau', () => {
    expect(normalizeForDirty(null)).toBeNull()
    expect(normalizeForDirty(undefined)).toBeNull()
    expect(normalizeForDirty('')).toBeNull()
    expect(normalizeForDirty('   \t\n  ')).toBeNull()

    expect(isSameDirtyValue({ a: '', b: undefined, c: null }, { a: '   ' })).toBe(true)
    expect(isSameDirtyValue({ note: '  abc  ' }, { note: 'abc' })).toBe(true)
  })

  it('không nhạy với thứ tự key của plain object', () => {
    expect(isSameDirtyValue({ a: 1, b: 'x' }, { b: 'x', a: 1 })).toBe(true)
    expect(isSameDirtyValue({ a: 1, b: 'x' }, { b: 'y', a: 1 })).toBe(false)
  })

  it('xử lý số -0, NaN, Infinity an toàn', () => {
    expect(isSameDirtyValue({ n: -0 }, { n: 0 })).toBe(true)
    expect(normalizeForDirty(Number.NaN)).toBeNull()
    expect(normalizeForDirty(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('không nháy sáng khi baseline chưa tải xong (null/undefined)', () => {
    expect(isDirtyValue(null, { name: 'ABC' })).toBe(false)
    expect(isDirtyValue(undefined, { name: 'ABC' })).toBe(false)
  })

  it('sửa giá trị rồi sửa ngược về cũ sẽ tự tắt dirty', () => {
    const baseline = { chatId: '-100123', threshold: 15, enabled: true }
    const edited = { chatId: '-100999', threshold: 15, enabled: true }
    const reverted = { chatId: '  -100123  ', threshold: 15, enabled: true }

    expect(isDirtyValue(baseline, edited)).toBe(true)
    expect(isDirtyValue(baseline, reverted)).toBe(false)
  })

  it('hỗ trợ hàm normalize tùy chỉnh cho schema phức tạp', () => {
    type Draft = { version: string; sha256: string; codes: string }
    const norm = (d: Draft) => ({
      version: d.version.trim().replace(/^v/i, ''),
      sha256: d.sha256.trim().toLowerCase(),
      codes: normDirtyCodeList(d.codes, { lowerCase: true, sort: true }),
    })

    const base: Draft = { version: '2.4.0', sha256: 'abcdef', codes: '99999, 36288' }
    const sameWithWhitespace: Draft = { version: ' v2.4.0 ', sha256: ' ABCDEF ', codes: '36288; 99999, 99999' }
    const changed: Draft = { version: '2.4.1', sha256: 'abcdef', codes: '99999, 36288' }

    expect(isDirtyValue(base, sameWithWhitespace, norm)).toBe(false)
    expect(isDirtyValue(base, changed, norm)).toBe(true)
  })
})

describe('dirty-state — chống ghi đè khi Realtime / refresh về', () => {
  it('luôn nhận dữ liệu ở lần tải đầu tiên (chưa có baseline)', () => {
    expect(shouldAcceptServerSync({ hasBaseline: false, isDirty: false })).toBe(true)
    expect(shouldAcceptServerSync({ hasBaseline: false, isDirty: true })).toBe(true)
  })

  it('từ chối ghi đè khi người dùng đang sửa dở (isDirty = true)', () => {
    expect(shouldAcceptServerSync({ hasBaseline: true, isDirty: true })).toBe(false)
  })

  it('cho phép ghi đè nếu không dirty hoặc có cờ force', () => {
    expect(shouldAcceptServerSync({ hasBaseline: true, isDirty: false })).toBe(true)
    expect(shouldAcceptServerSync({ hasBaseline: true, isDirty: true, force: true })).toBe(true)
  })
})

describe('dirty-state — 4 trạng thái nút Lưu', () => {
  it('trả đúng clean / dirty / saving / saved theo độ ưu tiên', () => {
    expect(getSaveButtonState({ isDirty: false, saving: false, justSaved: false })).toBe('clean')
    expect(getSaveButtonState({ isDirty: true, saving: false, justSaved: false })).toBe('dirty')
    expect(getSaveButtonState({ isDirty: true, saving: true, justSaved: false })).toBe('saving')
    expect(getSaveButtonState({ isDirty: false, saving: false, justSaved: true })).toBe('saved')
    // Nếu vừa lưu xong (justSaved = true) nhưng user sửa tiếp ngay lập tức -> ưu tiên dirty
    expect(getSaveButtonState({ isDirty: true, saving: false, justSaved: true })).toBe('dirty')
    // Nếu lưu lỗi (saving quay về false, baseline giữ nguyên nên isDirty vẫn true) -> nút giữ sáng
    expect(getSaveButtonState({ isDirty: true, saving: false, justSaved: false })).toBe('dirty')
  })
})

describe('dirty-state — helper chuẩn hóa text / number / codeList', () => {
  it('normDirtyText & normDirtyNumber chuẩn hóa an toàn', () => {
    expect(normDirtyText('  hello  ')).toBe('hello')
    expect(normDirtyText(null)).toBe('')

    expect(normDirtyNumber(' 30 ', 15)).toBe(30)
    expect(normDirtyNumber('', 15)).toBe(15)
    expect(normDirtyNumber('abc', 15)).toBe(15)
    expect(normDirtyNumber(999, 15, { min: 5, max: 50, integer: true })).toBe(50)
    expect(normDirtyNumber(2.9, 15, { min: 5, max: 50, integer: true })).toBe(5)
    expect(normDirtyNumber(12.9, 15, { integer: true })).toBe(12)
  })

  it('normDirtyCodeList tách, trim, bỏ trùng và sort tùy chọn', () => {
    expect(normDirtyCodeList(' 99999, 36288; 99999 \n 10001 ')).toEqual(['99999', '36288', '10001'])
    expect(normDirtyCodeList(['B1', ' a1 ', 'b1'], { lowerCase: true, sort: true })).toEqual(['a1', 'b1'])
    expect(normDirtyCodeList(null)).toEqual([])
  })
})
