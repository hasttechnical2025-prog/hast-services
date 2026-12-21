import { describe, it, expect } from 'vitest'
import {
  INT_CFG_RULES,
  validateIntField,
  validateCoordField,
  validatePhuongTienList,
  diffCauHinh,
  formatCauHinhAudit,
  isValidIsoDate,
} from './cau-hinh-validate'

describe('cau-hinh-validate', () => {
  it('validateIntField giữ nguyên số 0 khi min=0, chặn số âm và ngoài biên', () => {
    expect(validateIntField('0', INT_CFG_RULES.repeat_ngay)).toEqual({ value: '0' })
    expect(validateIntField('', INT_CFG_RULES.repeat_ngay)).toEqual({ value: '30' })
    expect(validateIntField('-5', INT_CFG_RULES.repeat_ngay).error).toBeTruthy()
    expect(validateIntField('0', INT_CFG_RULES.phien_van_phong_ngay).error).toBeTruthy()
    expect(validateIntField('32', INT_CFG_RULES.counter_chuyen_ky_ngay).error).toBeTruthy()
    expect(validateIntField('12.5', INT_CFG_RULES.repeat_ngay).error).toBeTruthy()
  })

  it('validateCoordField chấp nhận dấu phẩy thập phân và chặn ngoài biên', () => {
    expect(validateCoordField('', 'lat')).toEqual({ value: '' })
    expect(validateCoordField('21,0285', 'lat')).toEqual({ value: '21.0285' })
    expect(validateCoordField('105.8542', 'lng')).toEqual({ value: '105.8542' })
    expect(validateCoordField('95', 'lat').error).toBeTruthy()
    expect(validateCoordField('200', 'lng').error).toBeTruthy()
    expect(validateCoordField('abc', 'lat').error).toBeTruthy()
  })

  it('validatePhuongTienList lọc ký tự ngoặc vuông, chặn trùng và đảm bảo có 1 mặc định', () => {
    expect(validatePhuongTienList([])).toHaveProperty('error')
    expect(validatePhuongTienList([{ ten: 'Xe máy', km0: false }, { ten: 'xe máy', km0: true }])).toHaveProperty('error')
    const ok = validatePhuongTienList([{ ten: ' [Xe công ty] ', km0: true, mac_dinh: false }])
    expect(ok.clean).toEqual([{ ten: 'Xe công ty', km0: true, mac_dinh: true }])
  })

  it('diffCauHinh chỉ lấy các khóa thực sự thay đổi', () => {
    expect(diffCauHinh({ a: '1', b: '2' }, { a: '1', b: '3', c: '4' })).toEqual({ b: '3', c: '4' })
    expect(diffCauHinh({ a: '1' }, { a: '1' })).toEqual({})
  })

  it('formatCauHinhAudit che bao_tri_key và tóm gọn JSON lớn', () => {
    const out = formatCauHinhAudit({
      bao_tri: '1',
      bao_tri_key: 'matkhau-bi-mat',
      tab_visibility: '{"staff":{"kho_hang":true}}',
    })
    expect(out).not.toContain('matkhau-bi-mat')
    expect(out).toContain('bao_tri=1')
    expect(out).toContain('bao_tri_key=(đã ẩn)')
    expect(out).toContain('tab_visibility=(cập nhật)')
  })

  it('isValidIsoDate kiểm tra ngày lịch thực', () => {
    expect(isValidIsoDate('2026-04-30')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('30/04/2026')).toBe(false)
  })
})
