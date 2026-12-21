import { describe, it, expect } from 'vitest'
import {
  isValidNhom,
  nhomLabel,
  isSystemDanhMucValue,
  validateGiaTri,
  validateReorderIds,
} from './danh-muc-validate'

describe('danh-muc-validate', () => {
  it('validates nhom against whitelist and resolves Vietnamese labels', () => {
    expect(isValidNhom('loai_cong_viec')).toBe(true)
    expect(isValidNhom('loai_hd')).toBe(true)
    expect(isValidNhom('kho_may')).toBe(true)
    expect(isValidNhom('unknown_group')).toBe(false)
    expect(isValidNhom('')).toBe(false)
    expect(nhomLabel('loai_hd')).toBe('Loại hợp đồng')
  })

  it('detects protected system values case-insensitively', () => {
    expect(isSystemDanhMucValue('loai_hd', 'HĐBT')).toBe(true)
    expect(isSystemDanhMucValue('loai_hd', ' máy thuê ')).toBe(true)
    expect(isSystemDanhMucValue('loai_hd', 'Máy CPC')).toBe(true)
    expect(isSystemDanhMucValue('loai_hd', 'MF')).toBe(true)
    expect(isSystemDanhMucValue('loai_hd', 'Khách lẻ')).toBe(false)
    expect(isSystemDanhMucValue('loai_cong_viec', 'Hỗ trợ online')).toBe(true)
    expect(isSystemDanhMucValue('loai_cong_viec', 'Sửa máy')).toBe(false)
    expect(isSystemDanhMucValue('hang', 'HĐBT')).toBe(false)
  })

  it('validates gia_tri trimming, empty rejection, and max length', () => {
    expect(validateGiaTri('  Konica  ')).toEqual({ ok: true, value: 'Konica' })
    expect(validateGiaTri('   ').ok).toBe(false)
    expect(validateGiaTri('').ok).toBe(false)
    expect(validateGiaTri('x'.repeat(121)).ok).toBe(false)
  })

  it('validates reorder ids as non-empty unique UUIDs', () => {
    const a = '550e8400-e29b-41d4-a716-446655440000'
    const b = '550e8400-e29b-41d4-a716-446655440001'
    expect(validateReorderIds([a, b])).toEqual({ ok: true, value: [a, b] })
    expect(validateReorderIds([]).ok).toBe(false)
    expect(validateReorderIds([a, a]).ok).toBe(false)
    expect(validateReorderIds(['bad-id']).ok).toBe(false)
  })
})
